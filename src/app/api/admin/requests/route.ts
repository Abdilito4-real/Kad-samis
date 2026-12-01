import { NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { createServerSideClient } from '@/lib/supabase/server';
import { getProfile, getSupabaseFromRequest, writeAudit, writeNotifications } from '@/lib/supabase/serverHelpers';
import { removeRequestEvidence, uploadRequestEvidence, type RequestEvidence } from '@/lib/requests/evidence';
import { getRequestWorkflowServiceClient } from '@/lib/requests/workflowServiceClient';

export async function POST(req: Request) {
  let supabase;
  let serviceClient: ReturnType<typeof getRequestWorkflowServiceClient> | null = null;
  let uploaded: RequestEvidence[] = [];
  try {
    supabase = getSupabaseFromRequest(req);
    if (!supabase) {
      supabase = await createServerSideClient();
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
      return NextResponse.json({ error: 'Supabase is not configured' }, { status: 500 });
    }

    const ctx = await getProfile(supabase, req);

    if (ctx?.profile?.role !== 'agency_admin' || !ctx.profile.organization_id || !ctx.user?.id) {
      return NextResponse.json({ error: 'Only Agency Administrators can register requests' }, { status: 403 });
    }

    if (!req.headers.get('content-type')?.includes('multipart/form-data')) {
      return NextResponse.json({ error: 'Submit requests using the Agency Administrator request form' }, { status: 400 });
    }

    const formData = await req.formData();
    const title = String(formData.get('title') ?? '').trim();
    const description = String(formData.get('description') ?? '').trim();
    const requestingAgency = String(formData.get('requestingAgency') ?? '').trim();
    const category = String(formData.get('category') ?? '').trim();
    const priority = String(formData.get('priority') ?? 'medium').trim();
    const validTypes = ['maintenance_approval'];
    const validPriorities = ['low', 'medium', 'high', 'urgent'];

    if (!title || title.length > 200 || !description || !requestingAgency || requestingAgency.length > 200) {
      return NextResponse.json({ error: 'Requesting agency, title and description are required' }, { status: 400 });
    }
    if (!validTypes.includes(category)) {
      return NextResponse.json({ error: 'Select a valid request category' }, { status: 400 });
    }
    if (!validPriorities.includes(priority)) {
      return NextResponse.json({ error: 'Select a valid priority' }, { status: 400 });
    }

    if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
      return NextResponse.json({ error: 'Request registration requires SUPABASE_SERVICE_ROLE_KEY' }, { status: 503 });
    }

    const requestWorkflowClient = getRequestWorkflowServiceClient(supabase);
    serviceClient = requestWorkflowClient;
    const { data: reviewers, error: reviewersError } = await requestWorkflowClient
      .from('profiles')
      .select('id')
      .eq('organization_id', ctx.profile.organization_id)
      .eq('role', 'director_operations');
    if (reviewersError) {
      console.error('Initial request reviewer lookup failed', reviewersError);
      return NextResponse.json({ error: 'Unable to find Director of Operations' }, { status: 500 });
    }
    if (!reviewers?.length) {
      return NextResponse.json({ error: 'No Director of Operations is assigned to this organization' }, { status: 409 });
    }

    const files = formData.getAll('attachments').filter((file): file is File => file instanceof File && file.size > 0);
    const requestId = randomUUID();
    uploaded = await uploadRequestEvidence(serviceClient, requestId, files);
    const { data: request, error: creationError } = await requestWorkflowClient.rpc('create_agency_workflow_request', {
      p_request_id: requestId,
      p_actor_id: ctx.user.id,
      p_requesting_agency: requestingAgency,
      p_title: title,
      p_description: description,
      p_category: category,
      p_priority: priority,
      p_attachments: uploaded.map(({ path, name, type, size }) => ({ path, name, type, size })),
    });

    if (creationError || !request) {
      await removeRequestEvidence(serviceClient, uploaded);
      console.error('Agency request registration failed', creationError);
      return NextResponse.json({ error: creationError?.message || 'Unable to register request' }, { status: 500 });
    }

    let notificationsSent = true;
    try {
      notificationsSent = await writeNotifications(
        serviceClient,
        reviewers.map((reviewer: { id: string }) => ({
            user_id: reviewer.id,
            type: 'request',
            title: 'New request for review',
            message: `The request "${title}" was registered by the Agency Administrator and is awaiting Director of Operations review.`,
            related_request_id: requestId,
          }))
      );
    } catch (notificationError) {
      notificationsSent = false;
      console.warn('Request notification creation failed', notificationError);
    }

    try {
      await writeAudit(serviceClient, req, {
        action: 'agency_request_registered',
        table_name: 'requests',
        record_id: requestId,
        old_values: {},
        new_values: request,
        user_id: ctx.user.id,
      });
    } catch (err) {
      console.warn('Failed to write audit for request creation:', err);
    }

    return NextResponse.json({
      request: { ...request, organizations: { name: requestingAgency } },
      notificationsSent,
    }, { status: 201 });
  } catch (err) {
    console.error('Request creation error', err);
    if (serviceClient && uploaded.length) {
      await removeRequestEvidence(serviceClient, uploaded);
    }
    return NextResponse.json({ error: 'Unable to create request' }, { status: 500 });
  }
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const orgId = url.searchParams.get('orgId');
    const status = url.searchParams.get('status');
    const type = url.searchParams.get('type');
    const queue = url.searchParams.get('queue');
    const handoffView = url.searchParams.get('view');

    // Try to get authenticated client from bearer token first, then fall back to cookies
    let supabase = getSupabaseFromRequest(req);
    if (!supabase) {
      supabase = await createServerSideClient();
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
      return NextResponse.json({ error: 'Supabase is not configured' }, { status: 500 });
    }

    const ctx = await getProfile(supabase, req);

    if (!ctx?.profile) {
      console.warn('GET /api/admin/requests - No profile found');
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }
    if (ctx.profile.role === 'custodian') {
      return NextResponse.json({ error: 'Custodians do not have access to requests' }, { status: 403 });
    }
    if (queue && (queue !== 'agency_admin' || ctx.profile.role !== 'agency_admin')) {
      return NextResponse.json({ error: 'Only Agency Admins can access the receiving queue' }, { status: 403 });
    }

    let query = supabase
      .from('requests')
      .select('*, organizations(name), workflow_owner:profiles!requests_workflow_owner_id_fkey(id,email,username), assigned_operator:profiles!requests_assigned_operator_id_fkey(id,email,username)')
      .order('created_at', { ascending: false });

    // Super admin sees all requests
    if (ctx.profile.role === 'super_admin') {
      if (orgId) {
        query = query.eq('organization_id', orgId);
      }
    } else {
      // Regular users see only their org's requests
      if (!ctx.profile.organization_id) {
        console.warn('GET /api/admin/requests - User has no organization_id in profile');
        return NextResponse.json({ requests: [] });
      }
      query = query.eq('organization_id', ctx.profile.organization_id);
    }

    if (['mechanical_request_handler', 'electrical_mechanical_handler'].includes(ctx.profile.role)) {
      query = query.or(
        'lifecycle_stage.not.is.null,workflow_stage.in.(mechanical,electrical_mechanical,assistant_director_operations,director_operations,agency_admin)'
      );
    } else if (ctx.profile.role === 'assistant_director_operations') {
      query = query.or(
        'lifecycle_stage.not.is.null,workflow_stage.in.(assistant_director_operations,director_operations,agency_admin)'
      );
    } else if (ctx.profile.role === 'director_operations') {
      query = query.or('lifecycle_stage.not.is.null,workflow_stage.in.(director_operations,agency_admin)');
    } else if (queue === 'agency_admin') {
      query = query.or('lifecycle_stage.not.is.null,workflow_stage.eq.agency_admin');
    }

    // Apply filters
    if (status) {
      query = query.eq('status', status);
    }
    if (type) {
      query = query.eq('type', type);
    }

    const { data, error } = await query;

    if (error) {
      console.error('Request list query error:', error);
      return NextResponse.json({ error: 'Unable to load requests' }, { status: 500 });
    }

    let requests = data ?? [];
    if (requests.some((request) => request.lifecycle_stage)) {
      if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
        return NextResponse.json({ error: 'Request workflow visibility requires SUPABASE_SERVICE_ROLE_KEY' }, { status: 503 });
      }

      const serviceClient = getRequestWorkflowServiceClient(supabase);
      const requestIds = requests
        .filter((request) => request.lifecycle_stage)
        .map((request) => request.id);
      const [assignmentsResult, eventsResult] = await Promise.all([
        serviceClient
          .from('request_handler_assignments')
          .select('request_id,handler_id')
          .in('request_id', requestIds)
          .eq('is_active', true),
        serviceClient
          .from('request_workflow_events')
          .select('request_id, action, created_at')
          .in('request_id', requestIds)
          .order('created_at', { ascending: false }),
      ]);
      if (assignmentsResult.error || eventsResult.error) {
        console.error('Request workflow summary lookup failed', assignmentsResult.error || eventsResult.error);
        return NextResponse.json({ error: 'Unable to load request workflow summaries' }, { status: 500 });
      }

      const handlerIds = Array.from(new Set((assignmentsResult.data ?? []).map((assignment) => assignment.handler_id)));
      const profilesResult = handlerIds.length
        ? await serviceClient.from('profiles').select('id,email,username').in('id', handlerIds)
        : { data: [], error: null };
      if (profilesResult.error) {
        console.error('Request handler summary lookup failed', profilesResult.error);
        return NextResponse.json({ error: 'Unable to load request handlers' }, { status: 500 });
      }

      const profilesById = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile]));
      const handlersByRequest = new Map<string, { id: string; email: string | null; username: string | null }[]>();
      for (const assignment of assignmentsResult.data ?? []) {
        const handler = profilesById.get(assignment.handler_id);
        if (!handler) continue;
        const handlers = handlersByRequest.get(assignment.request_id) ?? [];
        handlers.push(handler);
        handlersByRequest.set(assignment.request_id, handlers);
      }
      const latestActionByRequest = new Map<string, string>();
      for (const event of eventsResult.data ?? []) {
        if (!latestActionByRequest.has(event.request_id)) {
          latestActionByRequest.set(event.request_id, event.action);
        }
      }
      requests = requests.map((request) => request.lifecycle_stage
        ? {
            ...request,
            active_handlers: handlersByRequest.get(request.id) ?? [],
            last_workflow_action: latestActionByRequest.get(request.id) ?? null,
          }
        : request
      );
    }

    const workflowReaderRoles = [
      'super_admin',
      'agency_admin',
      'assistant_director_operations',
      'director_operations',
      'mechanical_request_handler',
      'electrical_mechanical_handler',
    ];
    if (!workflowReaderRoles.includes(ctx.profile.role)) {
      requests = requests.filter((request) => !request.lifecycle_stage);
    }

    if (['mechanical_request_handler', 'electrical_mechanical_handler'].includes(ctx.profile.role)) {
      const downstreamStages = ['assistant_director_operations', 'director_operations', 'agency_admin'];
      const visibleRequests = handoffView === 'sent'
        ? requests.filter((request) =>
            !request.lifecycle_stage &&
            request.workflow_owner_id === ctx.user.id &&
            downstreamStages.includes(request.workflow_stage)
          )
        : handoffView === 'received'
          ? requests.filter((request) =>
              request.lifecycle_stage
                ? (request.active_handlers ?? []).some((handler: { id: string }) => handler.id === ctx.user.id)
                : ['mechanical', 'electrical_mechanical'].includes(request.workflow_stage) &&
                  request.status === 'pending' &&
                  (!request.workflow_owner_id || request.workflow_owner_id === ctx.user.id)
            )
          : requests;
      return NextResponse.json({ requests: visibleRequests });
    }

    return NextResponse.json({ requests });
  } catch (err) {
    console.error('Request list error', err);
    return NextResponse.json({ error: 'Unable to load requests' }, { status: 500 });
  }
}
