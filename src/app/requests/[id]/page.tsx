'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { createClient } from '@/lib/supabase/client';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, ArrowLeft, CheckCircle, XCircle, AlertCircle, Send, ArrowDownLeft } from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { OperationStagePanel } from '@/components/requests/OperationStagePanel';
import { StageProgressBar } from '@/components/requests/StageProgressBar';
import { RequestWorkflowPanel, type RequestWorkflowData } from '@/components/requests/RequestWorkflowPanel';
import { RequestWorkflowHistory } from '@/components/requests/RequestWorkflowHistory';
import { RequestWorkflowPhases } from '@/components/requests/RequestWorkflowPhases';
import { useAuth } from '@/components/auth-provider';
import { confirmUnsavedChanges, useSessionDraft, useUnsavedChanges } from '@/hooks/useSessionDraft';

const OPERATIONS_ELIGIBLE_TYPE = 'maintenance_approval';

interface Request {
  id: string;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: 'pending' | 'approved' | 'rejected' | 'escalated' | 'in_operation' | 'completed';
  workflow_stage?: 'mechanical' | 'electrical_mechanical' | 'assistant_director_operations' | 'director_operations' | 'agency_admin' | 'general_admin' | null;
  lifecycle_stage?: string | null;
  lifecycle_cycle?: number;
  completion_cycle?: number;
  workflow_owner_id?: string | null;
  notes?: string;
  created_at: string;
  updated_at: string;
  organizations?: { name: string } | null;
  created_by?: string;
  escalated_at?: string;
  escalation_reason?: string;
  organization_id: string;
  source_mda?: string | null;
  current_stage?: 'assigned' | 'monitoring' | 'in_progress' | 'completed' | null;
  assigned_operator?: { id: string; email: string; username?: string | null } | null;
  workflow_owner?: { id: string; email: string; username?: string | null } | null;
  request_operations?: {
    id: string;
    stage: 'assigned' | 'monitoring' | 'in_progress' | 'completed';
    note: string | null;
    created_at: string;
    actor?: { email: string; username?: string | null } | null;
  }[];
  registered_by?: string | null;
  registered_at?: string | null;
  registered_admin?: { id: string; email: string; username?: string | null } | null;
  workflow_events?: RequestWorkflowData['workflow_events'];
  active_handlers?: RequestWorkflowData['active_handlers'];
  available_handlers?: RequestWorkflowData['available_handlers'];
  handler_assignments?: {
    id: string;
    handler_id: string;
    assigned_by: string;
    assigned_at: string;
    unassigned_at: string | null;
    is_active: boolean;
    handler?: { id: string; email: string | null; username?: string | null } | null;
    assigned_by_profile?: { id: string; email: string | null; username?: string | null } | null;
  }[];
}

const typeLabels: Record<string, string> = {
  asset_approval: 'Asset Approval',
  transfer_approval: 'Transfer Approval',
  maintenance_approval: 'Maintenance Approval',
  budget_request: 'Budget Request',
  general: 'General Request',
};

const statusColors: Record<string, string> = {
  pending: 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300',
  approved: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
  rejected: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
  escalated: 'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  in_operation: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  completed: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300',
};

const statusLabels: Record<string, string> = {
  in_operation: 'In Operation',
};

const priorityColors: Record<string, string> = {
  low: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  medium: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  high: 'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300',
  urgent: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
};

const priorityLabels: Record<string, string> = {
  low: 'Low',
  medium: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

interface CurrentStageInfo {
  responsible: string;
  action: string;
  next: string;
}

const LIFECYCLE_STAGE_INFO: Record<string, CurrentStageInfo> = {
  director_operations_review: {
    responsible: 'Director of Operations',
    action: 'Review the registered request and forward it to the Assistant Director.',
    next: 'Assistant Director of Operations',
  },
  assistant_director_assignment: {
    responsible: 'Assistant Director of Operations',
    action: 'Review the request and assign inspection handler(s).',
    next: 'Assigned Request Handler(s)',
  },
  handler_investigation: {
    responsible: 'Assigned Request Handler(s)',
    action: 'Inspect the request and submit findings, photos, and recommendations.',
    next: 'Assistant Director of Operations',
  },
  assistant_director_feedback_review: {
    responsible: 'Assistant Director of Operations',
    action: 'Review handler findings and forward the feedback.',
    next: 'Director of Operations',
  },
  director_feedback_review: {
    responsible: 'Director of Operations',
    action: 'Review the findings and forward them to the Agency Administrator.',
    next: 'Agency Administrator',
  },
  agency_admin_final_review: {
    responsible: 'Agency Administrator',
    action: 'Approve the recommended work or return it for clarification.',
    next: 'Director of Operations',
  },
  director_operations_implementation_authorization: {
    responsible: 'Director of Operations',
    action: 'Authorize and coordinate the approved implementation.',
    next: 'Assistant Director of Operations',
  },
  assistant_director_implementation_coordination: {
    responsible: 'Assistant Director of Operations',
    action: 'Assign handler(s) to carry out the approved work.',
    next: 'Assigned Request Handler(s)',
  },
  implementation: {
    responsible: 'Assigned Request Handler(s)',
    action: 'Complete the approved work and submit completion evidence.',
    next: 'Director of Operations',
  },
  handler_completion_evidence: {
    responsible: 'Assigned Request Handler(s)',
    action: 'Complete the approved work and submit completion evidence.',
    next: 'Director of Operations',
  },
  director_operations_completion_review: {
    responsible: 'Director of Operations',
    action: 'Review completion evidence and forward it for verification.',
    next: 'Assistant Director of Operations',
  },
  assistant_director_completion_review: {
    responsible: 'Assistant Director of Operations',
    action: 'Verify the work and forward the completion report.',
    next: 'Agency Administrator',
  },
  agency_admin_completion_confirmation: {
    responsible: 'Agency Administrator',
    action: 'Confirm satisfactory completion or return the work for correction.',
    next: 'Completed',
  },
  completed: {
    responsible: 'No action pending',
    action: 'This request is complete.',
    next: 'No further stage',
  },
};

const LIFECYCLE_STATUS_LABELS: Record<string, string> = {
  director_operations_review: 'Awaiting Director Operations review',
  assistant_director_assignment: 'Awaiting handler assignment',
  handler_investigation: 'Inspection in progress',
  handler_completion_evidence: 'Completion evidence in progress',
  assistant_director_feedback_review: 'Inspected - Assistant Director review',
  director_feedback_review: 'Findings - Director Operations review',
  agency_admin_final_review: 'Awaiting Agency Administrator approval',
  director_operations_implementation_authorization: 'Approved - Operations authorization',
  assistant_director_implementation_coordination: 'Approved - implementation assignment',
  implementation: 'Approved work in progress',
  director_operations_completion_review: 'Completion evidence - Director review',
  assistant_director_completion_review: 'Completion verification - Assistant Director review',
  agency_admin_completion_confirmation: 'Awaiting Agency Administrator confirmation',
  completed: 'Completed',
};

function getCurrentStageInfo(request: Request): CurrentStageInfo {
  if (request.lifecycle_stage) {
    const info = LIFECYCLE_STAGE_INFO[request.lifecycle_stage];
    if (info) {
      if (['handler_investigation', 'implementation', 'handler_completion_evidence'].includes(request.lifecycle_stage)) {
        const handlers = (request.active_handlers ?? [])
          .map((handler) => handler.username || handler.email)
          .filter(Boolean);
        return {
          ...info,
          responsible: handlers.length ? handlers.join(', ') : info.responsible,
        };
      }
      return info;
    }
  }

  if (request.workflow_stage === 'assistant_director_operations') {
    return {
      responsible: 'Assistant Director of Operations',
      action: 'Review and forward the request to the next stage.',
      next: 'Director of Operations',
    };
  }
  if (request.workflow_stage === 'director_operations') {
    return {
      responsible: 'Director of Operations',
      action: 'Review and forward the request to the Agency Administrator.',
      next: 'Agency Administrator',
    };
  }
  if (request.workflow_stage === 'agency_admin') {
    return {
      responsible: 'Agency Administrator',
      action: 'Review the request and record a decision.',
      next: request.status === 'approved' ? 'Operations' : 'Completed or returned',
    };
  }
  if (request.assigned_operator) {
    return {
      responsible: request.assigned_operator.username || request.assigned_operator.email,
      action: 'Review the assigned request and take the next permitted action.',
      next: 'Assistant Director of Operations',
    };
  }
  return {
    responsible: request.workflow_owner?.username || request.workflow_owner?.email || 'Operations team',
    action: 'Review the request and take the next permitted action.',
    next: 'Operations',
  };
}

function formatElapsed(isoDate: string) {
  const elapsedMs = Math.max(0, Date.now() - new Date(isoDate).getTime());
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

export default function RequestDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { user: authUser } = useAuth();
  const requestId = params.id as string;
  const detailDraftKey = `kadsamis:request-detail:${authUser?.id ?? "guest"}:${requestId}`;

  const [request, setRequest] = useState<Request | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [viewerRole, setViewerRole] = useState<string | null>(null);
  const [viewerId, setViewerId] = useState<string | null>(null);
  const [actionDialogOpen, setActionDialogOpen] = useSessionDraft(`${detailDraftKey}:dialog`, false);
  const [actionType, setActionType] = useSessionDraft<'approve' | 'reject' | 'forward' | 'return'>(
    `${detailDraftKey}:action`,
    'approve'
  );
  const [notes, setNotes, clearNotes] = useSessionDraft(`${detailDraftKey}:notes`, '');
  const [isProcessing, setIsProcessing] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  useUnsavedChanges(Boolean(notes.trim()));

  useEffect(() => {
    const loadRequest = async () => {
      try {
        const supabase = createClient();
        if (!supabase) throw new Error('Supabase client not initialized');

        const { data: { session } } = await supabase.auth.getSession();
        if (!session) throw new Error('No authenticated session');

        // Get current user profile to check if super admin
        const { data: profile, error: profileError } = await supabase
          .from('profiles')
          .select('role')
          .eq('id', session.user.id)
          .maybeSingle();

        setViewerId(session.user.id);

        if (!profileError && profile) {
          const profileWithRole = profile as { role?: string | null } | null;
          setIsSuperAdmin(profileWithRole?.role === 'super_admin');
          setViewerRole(profileWithRole?.role ?? null);
        } else {
          setIsSuperAdmin(false);
        }

        // Fetch request details
        const response = await fetch(`/api/admin/requests/${requestId}`, {
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${session.access_token}`,
          },
        });

        if (!response.ok) {
          throw new Error('Failed to load request');
        }

        const data = await response.json();
        setRequest(data.request);
      } catch (err: any) {
        console.error('Load request error:', err);
        toast.error('Failed to load request', { description: err.message });
      } finally {
        setLoading(false);
      }
    };

    loadRequest();
  }, [requestId]);

  const handleAction = async () => {
    if (!request) return;
    const canReviewRequest =
      ((viewerRole === 'agency_admin' || viewerRole === 'ministry_admin' || viewerRole === 'department_head') &&
        request.workflow_stage === 'agency_admin' &&
        request.status === 'escalated') ||
      (isSuperAdmin &&
        ((request.workflow_stage === 'general_admin' && request.status === 'escalated') ||
          (!request.workflow_stage && ['pending', 'escalated'].includes(request.status))));
    if (actionType !== 'forward' && actionType !== 'return' && !canReviewRequest) return;
    if ((actionType === 'forward' || actionType === 'return') && !notes.trim()) {
      toast.error('A handoff note is required');
      return;
    }

    setIsProcessing(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error('Supabase client not initialized');

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('No authenticated session');

      const isHandoff = actionType === 'forward' || actionType === 'return';
      const response = await fetch(isHandoff
        ? `/api/admin/requests/${request.id}/escalate`
        : `/api/admin/requests/${request.id}/${actionType}`, {
        method: 'PATCH',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify(isHandoff
          ? {
              escalationReason: notes.trim(),
              priority: request.priority,
              ...(actionType === 'return' ? { direction: 'return' } : {}),
            }
          : { notes: notes.trim() || null }),
      });

      if (!response.ok) {
        let msg = `Failed to ${actionType} request`;
        try {
          const errorData = await response.json();
          msg = errorData.error || errorData.message || msg;
        } catch (e) {
          // ignore JSON parse errors and keep default message
        }
        toast.error(msg);
        return;
      }

      const data = await response.json();
      setRequest(data.request);
      setActionDialogOpen(false);
      clearNotes();
      if (data.notificationsSent === false) {
        toast.warning('Action completed, but a notification could not be delivered.');
      } else {
        toast.success(
          actionType === 'forward'
            ? 'Request forwarded successfully'
            : actionType === 'return'
              ? 'Request returned successfully'
              : `Request ${actionType}d successfully`
        );
      }
    } catch (err: any) {
      console.error(`Request ${actionType} error:`, err);
      toast.error(`Failed to ${actionType === 'return' ? 'return' : actionType} request`, { description: err.message });
    } finally {
      setIsProcessing(false);
    }
  };

  const handleReminder = async () => {
    if (!request) return;
    setIsProcessing(true);
    try {
      const supabase = createClient();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error('No authenticated session');
      const response = await fetch(`/api/admin/requests/${request.id}/remind`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer ' + session.access_token,
        },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to send reminder');
      if (data.notificationsSent === false) {
        toast.warning('Reminder could not be delivered.');
      } else {
        toast.success('Reminder sent');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to send reminder');
    } finally {
      setIsProcessing(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <Loader2 className="h-8 w-8 animate-spin text-emerald-600" />
      </div>
    );
  }

  if (!request) {
    return (
      <div className="min-h-screen p-6 flex flex-col items-center justify-center">
        <AlertCircle className="h-12 w-12 text-red-600 mb-4" />
        <h1 className="text-2xl font-bold mb-2">Request Not Found</h1>
        <Button         onClick={() => {
          if (confirmUnsavedChanges()) router.push('/requests');
        }} className="gap-2">
          <ArrowLeft className="h-4 w-4" />
          Back to Requests
        </Button>
      </div>
    );
  }

  const canForward =
    (!request.lifecycle_stage &&
      ['mechanical_request_handler', 'electrical_mechanical_handler'].includes(viewerRole ?? '') &&
      request.status === 'pending' &&
      (!request.workflow_stage || request.workflow_stage === 'mechanical' || request.workflow_stage === 'electrical_mechanical')) ||
    (!request.lifecycle_stage && viewerRole === 'assistant_director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'assistant_director_operations') ||
    (!request.lifecycle_stage && viewerRole === 'director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'director_operations');
  const canReturn =
    (!request.lifecycle_stage && viewerRole === 'assistant_director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'assistant_director_operations') ||
    (!request.lifecycle_stage && viewerRole === 'director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'director_operations');
  const canRemind =
    (!request.lifecycle_stage && ['mechanical_request_handler', 'electrical_mechanical_handler'].includes(viewerRole ?? '') &&
      request.status === 'escalated' &&
      request.workflow_stage === 'assistant_director_operations') ||
    (!request.lifecycle_stage && viewerRole === 'assistant_director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'director_operations') ||
    (!request.lifecycle_stage && viewerRole === 'director_operations' &&
      request.status === 'escalated' &&
      request.workflow_stage === 'agency_admin');
  const canAdminAct =
    (!request.lifecycle_stage && viewerRole === 'agency_admin' &&
      request.workflow_stage === 'agency_admin' &&
      request.status === 'escalated') ||
    (!request.lifecycle_stage && isSuperAdmin &&
      ((request.workflow_stage === 'general_admin' && request.status === 'escalated') ||
        (!request.workflow_stage && ['pending', 'escalated'].includes(request.status))));
  const workflowEvents = request.workflow_events ?? [];
  const lastWorkflowEvent = workflowEvents[workflowEvents.length - 1];
  const currentStageInfo = getCurrentStageInfo(request);
  const registeredAt = request.registered_at || request.created_at;
  const stageEnteredAt = [...workflowEvents]
    .reverse()
    .find((event) => event.to_stage === request.lifecycle_stage)?.created_at || registeredAt;
  const returnedForAction = lastWorkflowEvent?.action === 'return_for_clarification' ||
    lastWorkflowEvent?.action === 'return_to_implementation';
  const workflowStatus = request.status === 'rejected'
    ? 'Rejected'
    : returnedForAction
      ? 'Returned for action'
      : request.lifecycle_stage
        ? LIFECYCLE_STATUS_LABELS[request.lifecycle_stage] || request.lifecycle_stage.replace(/_/g, ' ')
        : statusLabels[request.status] || request.status.replace(/_/g, ' ');
  const agencyName = request.organizations?.name || request.source_mda || 'Agency unavailable';
  const registeredBy = request.registered_admin?.username ||
    request.registered_admin?.email ||
    (request.registered_by ? 'Agency Administrator' : 'Not recorded');
  const handlerAssignments = request.handler_assignments ?? [];
  const activeAssignments = handlerAssignments.filter((assignment) => assignment.is_active);

  return (
    <div className="min-h-screen bg-slate-50 p-4 dark:bg-slate-950 sm:p-6">
      <div className="mx-auto max-w-7xl">
        <Button
          onClick={() => {
            if (confirmUnsavedChanges()) {
              router.push(viewerRole === 'agency_admin' ? '/requests/received' : '/requests');
            }
          }}
          variant="ghost"
          className="mb-5 gap-2"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Requests
        </Button>

        <header className="mb-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-7">
          <div className="flex min-w-0 flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="break-all font-mono text-xs font-medium text-slate-500">Request ID · {request.id}</p>
              <h1 className="mt-2 break-words text-2xl font-bold leading-tight text-slate-900 dark:text-slate-50 sm:text-3xl">
                {request.title}
              </h1>
              <p className={`mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-slate-600 dark:text-slate-300 ${descriptionExpanded ? '' : 'line-clamp-3'}`}>
                {request.description || 'No description provided.'}
              </p>
              {request.description?.length > 180 && (
                <button
                  type="button"
                  className="mt-1 text-sm font-medium text-emerald-700 hover:text-emerald-800 dark:text-emerald-400"
                  onClick={() => setDescriptionExpanded((expanded) => !expanded)}
                >
                  {descriptionExpanded ? 'Show less' : 'Read more'}
                </button>
              )}
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 sm:max-w-xs sm:justify-end">
              <Badge className={request.status === 'rejected' ? statusColors.rejected : returnedForAction
                ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300'
                : statusColors[request.status]}>
                {workflowStatus}
              </Badge>
              <Badge className={priorityColors[request.priority] || priorityColors.medium}>
                {priorityLabels[request.priority] || request.priority}
              </Badge>
            </div>
          </div>
          <div className="mt-6 grid min-w-0 gap-4 border-t border-slate-100 pt-4 dark:border-slate-800 sm:grid-cols-2 xl:grid-cols-4">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Requesting agency</p>
              <p className="mt-1 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{agencyName}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Registered by</p>
              <p className="mt-1 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">{registeredBy}</p>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Current responsibility</p>
              <p className="mt-1 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">
                {currentStageInfo.responsible}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Date received</p>
              <p className="mt-1 break-words text-sm font-semibold text-slate-900 dark:text-slate-100">
                <time dateTime={registeredAt}>{new Date(registeredAt).toLocaleString()}</time>
              </p>
            </div>
          </div>
        </header>

        <Card className="mb-6 min-w-0 p-4 sm:p-6">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">Workflow Progress</h2>
              <p className="mt-1 text-sm text-muted-foreground">Five phases, with activities derived from the recorded workflow.</p>
            </div>
            <Badge variant="outline">{workflowStatus}</Badge>
          </div>
          <RequestWorkflowPhases
            events={workflowEvents}
            lifecycleStage={request.lifecycle_stage}
            workflowStage={request.workflow_stage}
            status={request.status}
            returned={returnedForAction}
          />
        </Card>

        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
          <div className="min-w-0 space-y-5">
            <Card className="min-w-0 p-4 sm:p-5">
              <details>
                <summary className="cursor-pointer list-none text-base font-semibold text-slate-900 dark:text-slate-100">
                  Request Overview
                </summary>
                <div className="mt-4 grid min-w-0 gap-4 border-t border-slate-100 pt-4 dark:border-slate-800 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Request category</p>
                    <p className="mt-1 break-words text-sm font-medium">{typeLabels[request.type] || request.type}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Requesting agency</p>
                    <p className="mt-1 break-words text-sm font-medium">{agencyName}</p>
                  </div>
                  {request.source_mda && (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Originating MDA</p>
                      <p className="mt-1 break-words text-sm font-medium">{request.source_mda}</p>
                    </div>
                  )}
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Last updated</p>
                    <p className="mt-1 text-sm font-medium"><time dateTime={request.updated_at}>{new Date(request.updated_at).toLocaleString()}</time></p>
                  </div>
                  {request.escalation_reason && request.status === 'escalated' && (
                    <div className="sm:col-span-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Escalation reason</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{request.escalation_reason}</p>
                    </div>
                  )}
                  {request.notes && (
                    <div className="sm:col-span-2">
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Admin notes</p>
                      <p className="mt-1 whitespace-pre-wrap break-words text-sm">{request.notes}</p>
                    </div>
                  )}
                </div>
              </details>
            </Card>

            <Card className="min-w-0 p-4 sm:p-5">
              <details>
                <summary className="cursor-pointer list-none text-base font-semibold text-slate-900 dark:text-slate-100">
                  Assignment and Handler Information
                </summary>
                <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                  {request.assigned_operator && (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Assigned operations officer</p>
                      <p className="mt-1 break-words text-sm font-medium">
                        {request.assigned_operator.username || request.assigned_operator.email}
                      </p>
                    </div>
                  )}
                  {request.workflow_owner && (
                    <div>
                      <p className="text-xs font-medium uppercase tracking-wide text-slate-500">Workflow owner</p>
                      <p className="mt-1 break-words text-sm font-medium">
                        {request.workflow_owner.username || request.workflow_owner.email}
                      </p>
                    </div>
                  )}
                  {activeAssignments.length ? (
                    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                      {activeAssignments.map((assignment) => (
                        <li key={assignment.id} className="py-3 first:pt-0 last:pb-0">
                          <p className="break-words text-sm font-semibold">
                            {assignment.handler?.username || assignment.handler?.email || 'Assigned handler'}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            Assigned <time dateTime={assignment.assigned_at}>{new Date(assignment.assigned_at).toLocaleString()}</time>
                            {assignment.assigned_by_profile && ` by ${assignment.assigned_by_profile.username || assignment.assigned_by_profile.email}`}
                          </p>
                        </li>
                      ))}
                    </ul>
                  ) : request.active_handlers?.length ? (
                    <ul className="space-y-2">
                      {request.active_handlers.map((handler) => (
                        <li key={handler.id} className="break-words text-sm font-medium">
                          {handler.username || handler.email || 'Assigned handler'}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-sm text-muted-foreground">No handler is currently assigned.</p>
                  )}
                  {request.current_stage && request.type === OPERATIONS_ELIGIBLE_TYPE && (
                    <div className="border-t border-slate-100 pt-4 dark:border-slate-800">
                      <p className="mb-3 text-xs font-medium uppercase tracking-wide text-slate-500">Operations stage</p>
                      <StageProgressBar currentStage={request.current_stage} />
                    </div>
                  )}
                </div>
              </details>
            </Card>

            <Card className="min-w-0 p-4 sm:p-5">
              <details>
                <summary className="cursor-pointer list-none text-base font-semibold text-slate-900 dark:text-slate-100">
                  Reports and Supporting Evidence
                </summary>
                <div className="mt-4 space-y-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                  {workflowEvents.filter((event) =>
                    typeof event.payload.findings === 'string' ||
                    typeof event.payload.recommendations === 'string' ||
                    typeof event.payload.completion_summary === 'string' ||
                    Boolean(event.payload.attachments?.length)
                  ).length ? workflowEvents.filter((event) =>
                    typeof event.payload.findings === 'string' ||
                    typeof event.payload.recommendations === 'string' ||
                    typeof event.payload.completion_summary === 'string' ||
                    Boolean(event.payload.attachments?.length)
                  ).map((event) => (
                    <article key={event.id} className="min-w-0 rounded-xl border border-slate-200 p-3 sm:p-4">
                      <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-start sm:justify-between">
                        <p className="break-words text-sm font-semibold">
                          {event.action.replace(/_/g, ' ')}
                        </p>
                        <time className="shrink-0 text-xs text-muted-foreground" dateTime={event.created_at}>
                          {new Date(event.created_at).toLocaleString()}
                        </time>
                      </div>
                      <p className="mt-1 break-words text-xs text-muted-foreground">
                        {event.actor?.username || event.actor?.email || 'Unknown user'} · {event.actor_role.replace(/_/g, ' ')}
                      </p>
                      {typeof event.payload.findings === 'string' && (
                        <div className="mt-3">
                          <p className="text-xs font-medium text-slate-500">Findings</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.payload.findings}</p>
                        </div>
                      )}
                      {typeof event.payload.recommendations === 'string' && (
                        <div className="mt-3">
                          <p className="text-xs font-medium text-slate-500">Recommendations</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.payload.recommendations}</p>
                        </div>
                      )}
                      {typeof event.payload.completion_summary === 'string' && (
                        <div className="mt-3">
                          <p className="text-xs font-medium text-slate-500">Completion evidence</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-sm">{event.payload.completion_summary}</p>
                        </div>
                      )}
                      {event.payload.attachments?.length ? (
                        <ul className="mt-3 space-y-1 text-sm">
                          {event.payload.attachments.map((file) => (
                            <li key={file.signedUrl || file.name} className="break-all">
                              {file.signedUrl ? (
                                <a className="text-emerald-700 underline underline-offset-2" href={file.signedUrl} target="_blank" rel="noreferrer">
                                  {file.name}
                                </a>
                              ) : file.name}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </article>
                  )) : (
                    <p className="text-sm text-muted-foreground">No handler reports or supporting evidence recorded yet.</p>
                  )}
                </div>
              </details>
            </Card>

            <Card className="min-w-0 p-4 sm:p-5">
              <details>
                <summary className="cursor-pointer list-none text-base font-semibold text-slate-900 dark:text-slate-100">
                  Approval and Completion
                </summary>
                <div className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
                  {workflowEvents.filter((event) =>
                    ['approve_recommendation', 'return_for_clarification', 'authorize_implementation', 'confirm_completion', 'return_to_implementation'].includes(event.action)
                  ).length ? workflowEvents.filter((event) =>
                    ['approve_recommendation', 'return_for_clarification', 'authorize_implementation', 'confirm_completion', 'return_to_implementation'].includes(event.action)
                  ).map((event) => (
                    <div key={event.id} className="flex min-w-0 gap-3 rounded-lg bg-slate-50 p-3 dark:bg-slate-800/60">
                      <span className={`mt-0.5 h-2.5 w-2.5 shrink-0 rounded-full ${event.action.includes('return') ? 'bg-amber-500' : 'bg-emerald-600'}`} />
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-semibold">{event.action.replace(/_/g, ' ')}</p>
                        <p className="mt-1 break-words text-xs text-muted-foreground">
                          {event.actor?.username || event.actor?.email || 'Unknown user'} · {event.actor_role.replace(/_/g, ' ')}
                        </p>
                        {event.comments && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{event.comments}</p>}
                        <time className="mt-2 block text-xs text-muted-foreground" dateTime={event.created_at}>
                          {new Date(event.created_at).toLocaleString()}
                        </time>
                      </div>
                    </div>
                  )) : (
                    <p className="text-sm text-muted-foreground">No approval or completion decisions have been recorded.</p>
                  )}
                </div>
              </details>
            </Card>

            <Card className="min-w-0 p-4 sm:p-5">
              <details>
                <summary className="cursor-pointer list-none text-base font-semibold text-slate-900 dark:text-slate-100">
                  Complete Workflow History ({workflowEvents.length})
                </summary>
                <div className="mt-4 border-t border-slate-100 pt-4 dark:border-slate-800">
                  <RequestWorkflowHistory events={workflowEvents} />
                </div>
              </details>
            </Card>
          </div>

          <aside className="min-w-0 space-y-5 lg:sticky lg:top-5">
            <Card className="min-w-0 border-emerald-200 p-4 shadow-sm dark:border-emerald-900 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                Current Action Required
              </p>
              <h2 className="mt-2 break-words text-lg font-bold text-slate-900 dark:text-slate-100">{workflowStatus}</h2>
              <div className="mt-4 space-y-4">
                <div>
                  <p className="text-xs font-medium text-slate-500">Responsible officer / department</p>
                  <p className="mt-1 break-words text-sm font-semibold">{currentStageInfo.responsible}</p>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Expected action</p>
                  <p className="mt-1 break-words text-sm leading-5">{currentStageInfo.action}</p>
                </div>
                <div className="grid gap-3 border-t border-slate-100 pt-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Received at stage</p>
                    <time className="mt-1 block text-sm" dateTime={stageEnteredAt}>
                      {new Date(stageEnteredAt).toLocaleString()}
                    </time>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500">Time at stage</p>
                    <p className="mt-1 text-sm font-semibold">{formatElapsed(stageEnteredAt)}</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500">Next destination</p>
                  <p className="mt-1 break-words text-sm font-semibold">{currentStageInfo.next}</p>
                </div>
              </div>
            </Card>

            {request.lifecycle_stage ? (
              <RequestWorkflowPanel
                request={{
                  id: request.id,
                  title: request.title,
                  status: request.status,
                  lifecycle_stage: request.lifecycle_stage,
                  lifecycle_cycle: request.lifecycle_cycle,
                  completion_cycle: request.completion_cycle,
                  active_handlers: request.active_handlers ?? [],
                  available_handlers: request.available_handlers ?? [],
                  workflow_events: workflowEvents,
                }}
                viewerRole={viewerRole}
                viewerId={viewerId}
                onUpdated={(updated) => setRequest((current) => current ? { ...current, ...updated } : current)}
              />
            ) : (
              <>
                <Card className="space-y-3 p-4 sm:p-5">
                  {(canForward || canRemind || canReturn) && (
                    <div className="flex flex-wrap gap-2">
                      {canForward && (
                        <Button
                          onClick={() => {
                            setActionType('forward');
                            setNotes('');
                            setActionDialogOpen(true);
                          }}
                          className="gap-2"
                        >
                          <Send className="h-4 w-4" />
                          {viewerRole === 'mechanical_request_handler' || viewerRole === 'electrical_mechanical_handler'
                            ? 'Forward to Assistant Director Operations'
                            : viewerRole === 'assistant_director_operations'
                              ? 'Forward to Director Operations'
                              : 'Send to Director General'}
                        </Button>
                      )}
                      {canReturn && (
                        <Button
                          variant="outline"
                          onClick={() => {
                            setActionType('return');
                            setNotes('');
                            setActionDialogOpen(true);
                          }}
                          className="gap-2"
                        >
                          <ArrowDownLeft className="h-4 w-4" />
                          Return to {viewerRole === 'assistant_director_operations' ? 'Requests Operators' : 'Assistant Director Operations'}
                        </Button>
                      )}
                      {canRemind && (
                        <Button variant="outline" onClick={handleReminder} disabled={isProcessing} className="gap-2">
                          <AlertCircle className="h-4 w-4" />
                          Send reminder
                        </Button>
                      )}
                    </div>
                  )}
                  {canAdminAct && (
                    <div className="flex flex-wrap gap-2">
                      <Button
                        onClick={() => {
                          setActionType('approve');
                          setActionDialogOpen(true);
                        }}
                        className="gap-2 bg-emerald-600 hover:bg-emerald-700"
                      >
                        <CheckCircle className="h-4 w-4" />
                        Approve
                      </Button>
                      <Button
                        onClick={() => {
                          setActionType('reject');
                          setActionDialogOpen(true);
                        }}
                        className="gap-2 bg-red-600 hover:bg-red-700"
                      >
                        <XCircle className="h-4 w-4" />
                        Reject
                      </Button>
                    </div>
                  )}
                  {!canForward && !canRemind && !canReturn && !canAdminAct && (
                    <p className="text-sm text-muted-foreground">No action is available for your role at this stage.</p>
                  )}
                </Card>
                <OperationStagePanel
                  request={request}
                  viewerRole={viewerRole}
                  viewerId={viewerId}
                  onUpdate={(updated) => setRequest((prev) => (prev ? { ...prev, ...updated } : updated))}
                />
              </>
            )}
          </aside>
        </div>
      </div>

      {/* Action Dialog */}
      <Dialog open={actionDialogOpen} onOpenChange={setActionDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {actionType === 'forward'
                ? 'Forward Request'
                : actionType === 'return'
                  ? 'Return Request'
                  : actionType === 'reject' ? 'Reject Request' : 'Approve Request'}
            </DialogTitle>
            <DialogDescription>
              {actionType === 'return'
                ? viewerRole === 'assistant_director_operations'
                  ? 'Add a handoff note for the Requests Operators.'
                  : 'Add a handoff note for Assistant Director Operations.'
                : actionType === 'forward'
                ? viewerRole === 'mechanical_request_handler' || viewerRole === 'electrical_mechanical_handler'
                  ? 'Add a handoff note for Assistant Director Operations.'
                  : viewerRole === 'assistant_director_operations'
                    ? 'Add a handoff note for Director Operations.'
                    : 'Add a handoff note for the Director General.'
                : actionType === 'reject'
                ? 'Provide a reason so the organization knows why this request was rejected.'
                : 'Add notes (optional) and approve this request.'}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="notes">
                {actionType === 'forward' || actionType === 'return'
                  ? 'Handoff note'
                  : actionType === 'reject'
                    ? 'Rejection reason'
                    : 'Notes (optional)'}
              </Label>
              <Textarea
                id="notes"
                placeholder={actionType === 'forward' || actionType === 'return'
                  ? 'Add context for the next reviewer...'
                  : actionType === 'reject'
                    ? 'Explain why this request cannot be approved...'
                    : 'Add any notes for the requester...'}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                className="mt-2"
              />
            </div>
            <div className="flex gap-3 justify-end">
              <Button
                onClick={() => setActionDialogOpen(false)}
                variant="outline"
                disabled={isProcessing}
              >
                Cancel
              </Button>
              <Button
                onClick={handleAction}
                disabled={isProcessing || ((actionType === 'reject' || actionType === 'forward' || actionType === 'return') && !notes.trim())}
                className={actionType === 'reject' ? 'bg-red-600 hover:bg-red-700' : actionType === 'forward' ? '' : actionType === 'return' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'}
              >
                {isProcessing ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    Processing...
                  </>
                ) : (
                  actionType === 'forward' ? 'Forward' : actionType === 'return' ? 'Return' : actionType === 'reject' ? 'Reject' : 'Approve'
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
