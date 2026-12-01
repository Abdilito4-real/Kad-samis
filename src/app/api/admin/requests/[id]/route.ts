import { NextResponse } from 'next/server';
import { createServerSideClient } from '@/lib/supabase/server';
import { getProfile, getSupabaseFromRequest, isValidUuid } from '@/lib/supabase/serverHelpers';
import { signRequestEvidence, type RequestEvidence } from '@/lib/requests/evidence';
import { getRequestWorkflowServiceClient } from '@/lib/requests/workflowServiceClient';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: 'Invalid request ID' }, { status: 400 });
    }

    let supabase = getSupabaseFromRequest(req);
    if (!supabase) {
      supabase = await createServerSideClient();
    }

    if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
      return NextResponse.json({ error: 'Supabase is not configured' }, { status: 500 });
    }

    const ctx = await getProfile(supabase, req);

    if (!ctx?.profile || ctx.profile.role === 'custodian') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    // Get request details, including the operations timeline and assigned operator
    const { data: request, error: fetchError } = await supabase
      .from('requests')
      .select(
        '*, organizations(name), assigned_operator:profiles!assigned_operator_id(id,email,username), workflow_owner:profiles!requests_workflow_owner_id_fkey(id,email,username), request_operations(id,stage,note,created_at,actor:profiles!actor_id(email,username))'
      )
      .eq('id', id)
      .order('created_at', { referencedTable: 'request_operations', ascending: true })
      .single();

    if (fetchError || !request) {
      return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    }

    const isWorkflowHandler = ['mechanical_request_handler', 'electrical_mechanical_handler'].includes(ctx.profile.role);
    const isAssignedOperator = ctx.profile.role === 'operational_manager' && request.assigned_operator_id === ctx.user?.id;
    if (request.lifecycle_stage) {
      let isAssignedWorkflowHandler = false;
      if (isWorkflowHandler && (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
        const serviceClient = getRequestWorkflowServiceClient(supabase);
        const { data: assignment, error: assignmentError } = await serviceClient
          .from('request_handler_assignments')
          .select('id')
          .eq('request_id', id)
          .eq('handler_id', ctx.user.id)
          .limit(1)
          .maybeSingle();
        if (assignmentError) {
          console.error('Request handler access lookup failed', assignmentError);
          return NextResponse.json({ error: 'Unable to verify request access' }, { status: 500 });
        }
        isAssignedWorkflowHandler = Boolean(assignment);
      }

      const isWorkflowOrganizationUser =
        request.organization_id === ctx.profile.organization_id &&
        ['agency_admin', 'assistant_director_operations', 'director_operations'].includes(ctx.profile.role);
      if (
        ctx.profile.role !== 'super_admin' &&
        !isWorkflowOrganizationUser &&
        !isAssignedWorkflowHandler
      ) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
      }

      if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
        return NextResponse.json({ error: 'Request workflow history requires SUPABASE_SERVICE_ROLE_KEY' }, { status: 503 });
      }

      const serviceClient = getRequestWorkflowServiceClient(supabase);
      const [eventsResult, assignmentsResult, adminResult] = await Promise.all([
        serviceClient
          .from('request_workflow_events')
          .select('id,from_stage,to_stage,action,actor_id,actor_role,comments,payload,created_at')
          .eq('request_id', id)
          .order('created_at', { ascending: true }),
        serviceClient
          .from('request_handler_assignments')
          .select('id,handler_id,assigned_by,assigned_at,unassigned_at,is_active')
          .eq('request_id', id)
          .order('assigned_at', { ascending: true }),
        serviceClient
          .from('profiles')
          .select('id,email,username')
          .eq('id', request.registered_by),
      ]);
      if (eventsResult.error || assignmentsResult.error || adminResult.error) {
        console.error('Request workflow detail lookup failed', eventsResult.error || assignmentsResult.error || adminResult.error);
        return NextResponse.json({ error: 'Unable to load request workflow history' }, { status: 500 });
      }

      const userIds = Array.from(new Set([
        ...(eventsResult.data ?? []).map((event) => event.actor_id),
        ...(assignmentsResult.data ?? []).flatMap((assignment) => [assignment.handler_id, assignment.assigned_by]),
      ]));
      const profilesResult = userIds.length
        ? await serviceClient.from('profiles').select('id,email,username,role').in('id', userIds)
        : { data: [], error: null };
      if (profilesResult.error) {
        console.error('Request workflow profile lookup failed', profilesResult.error);
        return NextResponse.json({ error: 'Unable to load request participants' }, { status: 500 });
      }

      const profiles = new Map((profilesResult.data ?? []).map((profile) => [profile.id, profile]));
      const workflowEvents = await Promise.all((eventsResult.data ?? []).map(async (event) => {
        const eventPayload = event.payload as Record<string, unknown> & { attachments?: RequestEvidence[]; handler_ids?: string[] };
        const rawAttachments = Array.isArray(eventPayload?.attachments)
          ? eventPayload.attachments
          : [];
        return {
          ...event,
          actor: profiles.get(event.actor_id) ?? null,
          payload: {
            ...eventPayload,
            attachments: await signRequestEvidence(serviceClient, rawAttachments),
            assigned_handlers: (eventPayload.handler_ids ?? [])
              .map((handlerId) => profiles.get(handlerId))
              .filter(Boolean),
          },
        };
      }));
      const handlerAssignments = (assignmentsResult.data ?? []).map((assignment) => ({
        ...assignment,
        handler: profiles.get(assignment.handler_id) ?? null,
        assigned_by_profile: profiles.get(assignment.assigned_by) ?? null,
      }));

      let availableHandlers: { id: string; email: string | null; username: string | null; role: string | null }[] = [];
      if (
        ctx.profile.role === 'assistant_director_operations' &&
        ['assistant_director_assignment', 'assistant_director_implementation_coordination'].includes(request.lifecycle_stage)
      ) {
        const { data, error } = await serviceClient
          .from('profiles')
          .select('id,email,username,role')
          .eq('organization_id', request.organization_id)
          .in('role', ['mechanical_request_handler', 'electrical_mechanical_handler'])
          .order('username', { ascending: true });
        if (error) {
          console.error('Request handler directory lookup failed', error);
          return NextResponse.json({ error: 'Unable to load request handlers' }, { status: 500 });
        }
        availableHandlers = data ?? [];
      }

      return NextResponse.json({
        request: {
          ...request,
          registered_admin: adminResult.data?.[0] ?? null,
          workflow_events: workflowEvents,
          handler_assignments: handlerAssignments,
          active_handlers: handlerAssignments.filter((assignment) => assignment.is_active).map((assignment) => assignment.handler),
          available_handlers: availableHandlers,
        },
      }, { status: 200 });
    }

    if (isWorkflowHandler &&
      request.workflow_stage !== 'mechanical' &&
      request.workflow_stage !== 'electrical_mechanical' &&
      request.workflow_owner_id !== ctx.user.id) {
      return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    }
    if (isWorkflowHandler && request.workflow_owner_id && request.workflow_owner_id !== ctx.user.id) {
      return NextResponse.json({ error: 'Request not found' }, { status: 404 });
    }

    if (ctx.profile.role !== 'super_admin' && request.organization_id !== ctx.profile.organization_id && !isAssignedOperator) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 403 });
    }

    return NextResponse.json({ request }, { status: 200 });
  } catch (err) {
    console.error('Request fetch error', err);
    return NextResponse.json({ error: 'Unable to fetch request' }, { status: 500 });
  }
}
