"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { AlertCircle, ArrowUp, ArrowDownLeft, Send, ChevronRight, Bell, Search } from "lucide-react";
import { StageProgressBar } from "@/components/requests/StageProgressBar";
import { RequestWorkflowProgress } from "@/components/requests/RequestWorkflowProgress";
import { AgencyAdminCreateRequestDialog } from "@/components/requests/AgencyAdminCreateRequestDialog";
import { ResponsiveList, ResponsiveListRow } from "@/components/layout/ResponsiveList";
import { ResponsiveListSkeleton } from "@/components/ui/skeletons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/components/auth-provider";
import { Input } from "@/components/ui/input";
import { confirmUnsavedChanges, useSessionDraft } from "@/hooks/useSessionDraft";

interface Request {
  id: string;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: "pending" | "approved" | "rejected" | "escalated" | "in_operation" | "completed";
  notes: string | null;
  created_at: string;
  updated_at: string;
  organization_id: string;
  organizations?: { name: string } | null;
  created_by?: string;
  workflow_owner_id?: string | null;
  escalated_at?: string;
  escalation_reason?: string;
  current_stage?: "assigned" | "monitoring" | "in_progress" | "completed" | null;
  workflow_stage?: "mechanical" | "electrical_mechanical" | "assistant_director_operations" | "director_operations" | "agency_admin" | "general_admin" | null;
  lifecycle_stage?: string | null;
  source_mda?: string | null;
  workflow_owner?: { id: string; email: string; username?: string | null } | null;
  assigned_operator?: { id: string; email: string; username?: string | null } | null;
  active_handlers?: { id: string; email: string; username?: string | null }[];
  last_workflow_action?: string | null;
}

interface RequestHistoryProps {
  orgId?: string;
  queue?: "agency_admin";
}

type RequestFilter = "all" | "new" | "review" | "assignment" | "in_operation" | "completed" | "attention";

const statusColors: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
  approved: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
  rejected: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
  escalated: "bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300",
  in_operation: "bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300",
  completed: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300",
};

const statusLabels: Record<string, string> = {
  in_operation: "In Operation",
};

const priorityColors: Record<string, string> = {
  low: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
  medium: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
  high: "bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300",
  urgent: "bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300",
};

const priorityLabels: Record<string, string> = {
  low: "Low",
  medium: "Normal",
  high: "High",
  urgent: "Urgent",
};

const typeLabels: Record<string, string> = {
  asset_approval: "Asset Approval",
  transfer_approval: "Transfer Approval",
  maintenance_approval: "Maintenance Approval",
  budget_request: "Budget Request",
  general: "General Request",
};

export function RequestHistory({ orgId, queue }: RequestHistoryProps) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const isRequestHandler = user?.roleId === "mechanical_request_handler" || user?.roleId === "electrical_mechanical_handler";
  const isAssistantDirector = user?.roleId === "assistant_director_operations";
  const isDirectorOperations = user?.roleId === "director_operations";
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const draftScope = `${user?.id ?? "guest"}:${orgId ?? "current"}:${queue ?? "all"}`;
  const [filter, setFilter] = useSessionDraft<RequestFilter>(`kadsamis:request-list:${draftScope}:filter`, "all");
  const [search, setSearch] = useSessionDraft(`kadsamis:request-list:${draftScope}:search`, "");
  const [handoffView, setHandoffView] = useSessionDraft<"received" | "sent">(
    `kadsamis:request-list:${draftScope}:handoff`,
    "received"
  );
  const [handoffDirection, setHandoffDirection] = useState<"forward" | "return">("forward");
  const [escalateDialogOpen, setEscalateDialogOpen] = useState(false);
  const [selectedRequest, setSelectedRequest] = useState<Request | null>(null);
  const [escalationReason, setEscalationReason] = useState("");
  const [isEscalating, setIsEscalating] = useState(false);
  const [remindingRequestId, setRemindingRequestId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let requestInFlight = false;
    const controller = new AbortController();

    const loadRequests = async () => {
      if (requestInFlight || document.visibilityState === "hidden") return;
      requestInFlight = true;
      try {
        const supabase = createClient();
        if (!supabase) {
          throw new Error("Supabase client not initialized");
        }

        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (!session) {
          throw new Error("No authenticated session. Please log in.");
        }

        const params = new URLSearchParams();
        if (orgId) params.append("orgId", orgId);
        if (queue) params.append("queue", queue);
        if (isRequestHandler) params.append("view", handoffView);

        const response = await fetch(`/api/admin/requests?${params.toString()}`, {
          credentials: "include",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
        });

        if (!response.ok) {
          const errorData = await response.json();
          throw new Error(errorData.error || "Failed to load requests");
        }

        const data = await response.json();
        if (!cancelled) setRequests(data.requests || []);
      } catch (err: any) {
        if (cancelled || controller.signal.aborted) return;
        console.error("Load requests error:", err);
        toast.error("Failed to load requests", {
          description: err.message,
        });
      } finally {
        requestInFlight = false;
        if (!cancelled) setLoading(false);
      }
    };

    if (!authLoading && user) void loadRequests();
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !authLoading && user) void loadRequests();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      cancelled = true;
      controller.abort();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [authLoading, user, orgId, queue, handoffView, isRequestHandler]);

  const handleEscalateClick = (request: Request) => {
    setSelectedRequest(request);
    setHandoffDirection("forward");
    setEscalationReason("");
    setEscalateDialogOpen(true);
  };

  const handleReturnClick = (request: Request) => {
    setSelectedRequest(request);
    setHandoffDirection("return");
    setEscalationReason("");
    setEscalateDialogOpen(true);
  };

  const handleEscalateSubmit = async () => {
    if (!selectedRequest || !escalationReason.trim()) {
      toast.error("Escalation reason is required");
      return;
    }

    setIsEscalating(true);
    try {
      const supabase = createClient();
      if (!supabase) {
        throw new Error("Supabase client not initialized");
      }

      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        throw new Error("No authenticated session. Please log in.");
      }

      const response = await fetch(`/api/admin/requests/${selectedRequest.id}/escalate`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          escalationReason: escalationReason.trim(),
          priority: selectedRequest.priority,
          direction: handoffDirection,
        }),
      });

      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.error || "Failed to escalate request");
      }

      const handoffResult = await response.json();
      if (handoffResult.notificationsSent === false) {
        toast.warning(`Request ${handoffDirection === "return" ? "returned" : "forwarded"}, but the next reviewer could not be notified.`);
      } else {
        const target = handoffDirection === "return"
          ? isAssistantDirector ? "Requests Operators" : "Assistant Director Operations"
          : isRequestHandler
            ? "Assistant Director Operations"
            : isAssistantDirector
              ? "Director Operations"
              : "Director General (Agency Admin)";
        toast.success(handoffDirection === "return" ? "Request returned" : "Request forwarded", {
          description: `${target} has been notified.`,
        });
      }

      setEscalateDialogOpen(false);
      setSelectedRequest(null);
      setEscalationReason("");

      // Reload requests with bearer token
      const params = new URLSearchParams();
      if (orgId) params.append("orgId", orgId);
      if (queue) params.append("queue", queue);
      if (isRequestHandler) params.append("view", handoffView);

      const listResponse = await fetch(`/api/admin/requests?${params.toString()}`, {
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
      });

      if (listResponse.ok) {
        const data = await listResponse.json();
        setRequests(data.requests || []);
      }
    } catch (err: any) {
      console.error("Escalate error:", err);
      toast.error("Escalation failed", {
        description: err.message || "Unable to escalate request",
      });
    } finally {
      setIsEscalating(false);
    }
  };

  const handleReminder = async (request: Request) => {
    setRemindingRequestId(request.id);
    try {
      const supabase = createClient();
      const { data: { session } } = supabase
        ? await supabase.auth.getSession()
        : { data: { session: null } };
      if (!session) throw new Error("No authenticated session. Please log in.");

      const response = await fetch(`/api/admin/requests/${request.id}/remind`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
        },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Failed to send reminder");
      if (result.notificationsSent === false) {
        toast.warning("Reminder could not be delivered.");
      } else {
        toast.success(
          isRequestHandler
            ? "Assistant Director Operations reminded"
            : isAssistantDirector
              ? "Director Operations reminded"
              : "Agency Admin reminded"
        );
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Failed to send reminder");
    } finally {
      setRemindingRequestId(null);
    }
  };

  const canForward = (request: Request) =>
    (!request.lifecycle_stage && isRequestHandler && request.status === "pending" && (!request.workflow_stage || request.workflow_stage === "mechanical" || request.workflow_stage === "electrical_mechanical")) ||
    (!request.lifecycle_stage && isAssistantDirector && request.status === "escalated" && request.workflow_stage === "assistant_director_operations") ||
    (!request.lifecycle_stage && isDirectorOperations && request.status === "escalated" && request.workflow_stage === "director_operations");

  const canRemind = (request: Request) =>
    (!request.lifecycle_stage && isRequestHandler && request.status === "escalated" && request.workflow_stage === "assistant_director_operations") ||
    (!request.lifecycle_stage && isAssistantDirector && request.status === "escalated" && request.workflow_stage === "director_operations") ||
    (!request.lifecycle_stage && isDirectorOperations && request.status === "escalated" && request.workflow_stage === "agency_admin");

  const canReturn = (request: Request) =>
    (!request.lifecycle_stage && isAssistantDirector && request.status === "escalated" && request.workflow_stage === "assistant_director_operations") ||
    (!request.lifecycle_stage && isDirectorOperations && request.status === "escalated" && request.workflow_stage === "director_operations");

  const visibleRequests = requests.filter((request) => {
    const stage = request.workflow_stage;
    const matchesHandoff = request.lifecycle_stage
      ? (!isRequestHandler || (handoffView === "received" && request.active_handlers?.some((handler) => handler.id === user?.id)))
      : handoffView === "received"
      ? (isRequestHandler
        ? request.status === "pending" && (!stage || stage === "mechanical" || stage === "electrical_mechanical")
        : isAssistantDirector
          ? stage === "assistant_director_operations"
          : isDirectorOperations
            ? stage === "director_operations"
            : true)
      : (isRequestHandler
        ? handoffView === "sent"
          ? request.workflow_owner_id === user?.id &&
            Boolean(stage && !["mechanical", "electrical_mechanical"].includes(stage))
          : ["mechanical", "electrical_mechanical"].includes(stage ?? "") &&
            request.status === "pending" &&
            (!request.workflow_owner_id || request.workflow_owner_id === user?.id)
        : isAssistantDirector
          ? stage === "director_operations" || stage === "agency_admin"
          : isDirectorOperations
            ? stage === "agency_admin"
            : true);

    const matchesFilter = filter === "all" ||
      (filter === "new" && request.lifecycle_stage === "director_operations_review") ||
      (filter === "review" && [
        "assistant_director_assignment",
        "assistant_director_feedback_review",
        "director_feedback_review",
        "agency_admin_final_review",
        "director_operations_implementation_authorization",
        "assistant_director_implementation_coordination",
        "director_operations_completion_review",
        "assistant_director_completion_review",
        "agency_admin_completion_confirmation",
      ].includes(request.lifecycle_stage ?? "")) ||
      (filter === "assignment" && [
        "assistant_director_assignment",
        "assistant_director_implementation_coordination",
      ].includes(request.lifecycle_stage ?? "")) ||
      (filter === "in_operation" && [
        "handler_investigation",
        "director_operations_implementation_authorization",
        "assistant_director_implementation_coordination",
        "implementation",
        "handler_completion_evidence",
        "director_operations_completion_review",
        "assistant_director_completion_review",
      ].includes(request.lifecycle_stage ?? "")) ||
      (filter === "completed" && request.lifecycle_stage === "completed") ||
      (filter === "attention" && ["return_for_clarification", "return_to_implementation"].includes(request.last_workflow_action ?? "")) ||
      (filter === "new" && request.status === "pending" && (!stage || stage === "mechanical" || stage === "electrical_mechanical")) ||
      (filter === "review" && request.status === "escalated") ||
      (filter === "assignment" && request.status === "approved" && request.type === "maintenance_approval" && !request.assigned_operator) ||
      (filter === "in_operation" && request.status === "in_operation") ||
      (filter === "completed" && request.status === "completed") ||
      (filter === "attention" && request.status === "rejected");
    const query = search.trim().toLocaleLowerCase();
    const matchesSearch = !query || [
      request.id,
      request.title,
      request.organizations?.name,
      request.workflow_owner?.username,
      request.workflow_owner?.email,
      request.assigned_operator?.username,
      request.assigned_operator?.email,
    ].some((value) => value?.toLocaleLowerCase().includes(query));

    return matchesHandoff && matchesFilter && matchesSearch;
  });

  const getRequestStageLabel = (request: Request) => {
    const lifecycleLabels: Record<string, string> = {
      director_operations_review: "Director of Operations review",
      assistant_director_assignment: "Awaiting handler assignment",
      handler_investigation: "Inspection in progress",
      assistant_director_feedback_review: "Inspected - Assistant Director findings review",
      director_feedback_review: "Director of Operations findings review",
      agency_admin_final_review: "Awaiting Agency Administrator approval",
      director_operations_implementation_authorization: "Approved - Director Operations authorization",
      assistant_director_implementation_coordination: "Awaiting implementation assignment",
      implementation: "Approved work in progress",
      handler_completion_evidence: "Completion evidence",
      director_operations_completion_review: "Director Operations completion review",
      assistant_director_completion_review: "Work verified - Assistant Director review",
      agency_admin_completion_confirmation: "Awaiting completion confirmation",
      completed: "Completed",
    };
    if (request.lifecycle_stage) return lifecycleLabels[request.lifecycle_stage] ?? request.lifecycle_stage;
    if (request.workflow_stage === "agency_admin" && request.status === "approved") return "Approved by Director General";
    if (request.workflow_stage === "agency_admin" && request.status === "rejected") return "Rejected by Director General";
    if (request.status === "approved" && request.type === "maintenance_approval" && !request.assigned_operator) return "Awaiting Assignment";
    if (request.status === "approved" && request.assigned_operator) return "Assigned";
    if (request.workflow_stage === "mechanical" || request.workflow_stage === "electrical_mechanical") return "Requests Operator Review";
    if (request.workflow_stage === "assistant_director_operations") return "Assistant Director Operations Review";
    if (request.workflow_stage === "director_operations") return "Director Operations Review";
    if (request.workflow_stage === "agency_admin") return "Awaiting Director General";
    if (request.workflow_stage === "general_admin") return "Awaiting General Admin";
    return statusLabels[request.status] ?? request.status.charAt(0).toUpperCase() + request.status.slice(1);
  };

  const filterOptions: { key: RequestFilter; label: string }[] = [
    { key: "all", label: "All Requests" },
    { key: "new", label: "Newly Received" },
    { key: "review", label: "Pending Review" },
    { key: "assignment", label: "Awaiting Assignment" },
    { key: "in_operation", label: "In Operation" },
    { key: "completed", label: "Completed" },
    { key: "attention", label: "Rejected / Returned" },
  ];

  const getResponsibleLabel = (request: Request) => {
    if (request.lifecycle_stage === "handler_investigation" || request.lifecycle_stage === "implementation" || request.lifecycle_stage === "handler_completion_evidence") {
      return request.active_handlers?.map((handler) => handler.username || handler.email).join(", ") || "Assigned request handler";
    }
    if (request.lifecycle_stage === "director_operations_review" || request.lifecycle_stage === "director_feedback_review") return "Director of Operations";
    if (request.lifecycle_stage?.startsWith("assistant_director_")) return "Assistant Director of Operations";
    if (request.lifecycle_stage?.startsWith("agency_admin_")) return "Agency Administrator";
    if (request.lifecycle_stage === "assistant_director_assignment") return "Assistant Director of Operations";
    if (request.lifecycle_stage === "completed") return "Completed";
    if (request.status === "approved" || request.status === "in_operation") {
      return request.assigned_operator?.username || request.assigned_operator?.email || "Awaiting assignment";
    }
    if (request.workflow_stage === "assistant_director_operations") return "Assistant Director Operations";
    if (request.workflow_stage === "director_operations") return "Director Operations";
    if (request.workflow_stage === "agency_admin") return "Agency Admin";
    if (request.workflow_stage === "general_admin") return "General Admin";
    return request.workflow_owner?.username || request.workflow_owner?.email || "Requests Operator team";
  };

  const summaryCards = [
    { label: "Total requests", count: requests.length, color: "text-slate-900 dark:text-slate-50" },
    { label: "New", count: requests.filter((request) => request.status === "pending").length, color: "text-amber-700 dark:text-amber-400" },
    { label: "Pending review", count: requests.filter((request) => request.status === "escalated").length, color: "text-violet-700 dark:text-violet-400" },
    { label: "In operation", count: requests.filter((request) => request.status === "in_operation").length, color: "text-sky-700 dark:text-sky-400" },
    { label: "Completed", count: requests.filter((request) => request.status === "completed").length, color: "text-emerald-700 dark:text-emerald-400" },
  ];

  return (
    <div className="space-y-6">
      {(isRequestHandler || isAssistantDirector || isDirectorOperations) && (
        <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1 dark:border-slate-800 dark:bg-slate-900">
          {(["received", "sent"] as const).map((view) => (
            <Button
              key={view}
              type="button"
              variant={handoffView === view ? "default" : "ghost"}
              size="sm"
              onClick={() => setHandoffView(view)}
              className={handoffView === view ? "bg-emerald-600 capitalize hover:bg-emerald-700" : "capitalize"}
            >
              {view}
            </Button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {summaryCards.map((item) => (
          <Card key={item.label} className="p-3 sm:p-4">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className={`mt-1 text-xl font-semibold ${item.color}`}>{item.count}</p>
          </Card>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-[minmax(16rem,1fr)_auto] sm:items-center">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search requests"
            placeholder="Search ID, title, agency or officer"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="pl-9"
          />
        </div>
        <p className="text-sm text-muted-foreground">
          {visibleRequests.length} {visibleRequests.length === 1 ? "request" : "requests"}
        </p>
      </div>
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {filterOptions.map(({ key, label }) => (
          <Button
            key={key}
            variant={filter === key ? "default" : "outline"}
            size="sm"
            onClick={() => setFilter(key)}
            disabled={loading}
            className={filter === key ? "shrink-0 bg-emerald-600 hover:bg-emerald-700" : "shrink-0"}
          >
            {label}
          </Button>
        ))}
      </div>
      {user?.roleId === "agency_admin" && (
        <div className="flex justify-end">
          <AgencyAdminCreateRequestDialog
            onCreated={(request) => {
              setFilter("all");
              setHandoffView("received");
              setRequests((current) => [request, ...current]);
            }}
          />
        </div>
      )}
      {loading ? (
        <ResponsiveListSkeleton rows={4} detailCols={3} />
      ) : visibleRequests.length === 0 ? (
        <Card className="p-12 text-center">
          <AlertCircle className="mx-auto h-12 w-12 text-slate-400 mb-4" />
          <p className="text-slate-600 dark:text-slate-400">
            {isRequestHandler || isAssistantDirector || isDirectorOperations
              ? `No ${handoffView} requests match these filters`
              : filter === "all" ? "No requests yet" : "No requests match these filters"}
          </p>
        </Card>
      ) : (
        <ResponsiveList>
          {visibleRequests.map((request) => (
            <ResponsiveListRow
              key={request.id}
              onClick={() => {
                if (confirmUnsavedChanges()) router.push(`/requests/${request.id}`);
              }}
              className="p-3 sm:p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-mono text-xs font-medium text-muted-foreground">
                      #{request.id.slice(0, 8).toUpperCase()}
                    </span>
                    <Badge className={priorityColors[request.priority] || priorityColors.medium}>
                      {priorityLabels[request.priority] || request.priority}
                    </Badge>
                    <Badge className={statusColors[request.status] || "bg-slate-100 text-slate-700"}>
                      {getRequestStageLabel(request)}
                    </Badge>
                  </div>
                  <h4 className="mt-1 truncate font-semibold text-slate-900 dark:text-slate-50">
                    {request.title}
                  </h4>
                </div>
                <ChevronRight className="h-5 w-5 text-slate-400 flex-shrink-0 mt-1" />
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span>{request.source_mda || request.organizations?.name || "Organization unavailable"}</span>
                <span>{typeLabels[request.type] || request.type}</span>
                <span>Received {new Date(request.created_at).toLocaleDateString()}</span>
                <span>Responsible: {getResponsibleLabel(request)}</span>
                <span>Updated {new Date(request.updated_at).toLocaleDateString()}</span>
              </div>

              <RequestWorkflowProgress
                status={request.status}
                workflowStage={request.workflow_stage}
                lifecycleStage={request.lifecycle_stage}
                returned={request.last_workflow_action === "return_for_clarification" || request.last_workflow_action === "return_to_implementation"}
                compact
              />

              {request.current_stage && (
                <StageProgressBar currentStage={request.current_stage} size="compact" />
              )}

              {request.source_mda && (
                <p className="text-xs text-muted-foreground">Originating MDA: {request.source_mda}</p>
              )}

              {canForward(request) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    onClick={(e) => {
                      e.stopPropagation();
                      handleEscalateClick(request);
                    }}
                    variant="outline"
                    size="sm"
                    className="gap-2 hover:border-purple-400 hover:text-purple-600"
                  >
                    <ArrowUp className="h-4 w-4" />
                    {isRequestHandler
                      ? "Forward to Assistant Director Operations"
                      : isAssistantDirector
                        ? "Forward to Director Operations"
                        : "Send to Director General"}
                  </Button>
                </div>
              )}
              {canReturn(request) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    onClick={(event) => {
                      event.stopPropagation();
                      handleReturnClick(request);
                    }}
                    variant="outline"
                    size="sm"
                    className="gap-2 hover:border-amber-400 hover:text-amber-700"
                  >
                    <ArrowDownLeft className="h-4 w-4" />
                    Return to {isAssistantDirector ? "Requests Operators" : "Assistant Director Operations"}
                  </Button>
                </div>
              )}
              {canRemind(request) && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <Button
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleReminder(request);
                    }}
                    disabled={remindingRequestId === request.id}
                    variant="outline"
                    size="sm"
                    className="gap-2"
                  >
                    <Bell className="h-4 w-4" />
                    {remindingRequestId === request.id ? "Sending reminder..." : "Send reminder"}
                  </Button>
                </div>
              )}
            </ResponsiveListRow>
          ))}
        </ResponsiveList>
      )}

      <Dialog open={escalateDialogOpen} onOpenChange={setEscalateDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{handoffDirection === "return" ? "Return Request" : "Forward Request"}</DialogTitle>
            <DialogDescription>
              {handoffDirection === "return"
                ? `Add a handoff note for ${isAssistantDirector ? "the Requests Operators" : "Assistant Director Operations"}.`
                : isRequestHandler
                  ? "Add a handoff note for Assistant Director Operations."
                  : isAssistantDirector
                    ? "Add a handoff note for Director Operations."
                    : "Add a handoff note for the Director General (Agency Admin)."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <h4 className="font-medium text-sm mb-1">{selectedRequest?.title}</h4>
              <p className="text-xs text-muted-foreground">{selectedRequest?.description}</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="reason">Handoff note</Label>
              <Textarea
                id="reason"
                value={escalationReason}
                onChange={(e) => setEscalationReason(e.target.value)}
                placeholder="Add context for the next reviewer..."
                rows={4}
                className="resize-none"
              />
            </div>

            <div className="flex gap-2 pt-4">
              <Button
                variant="outline"
                onClick={() => setEscalateDialogOpen(false)}
                disabled={isEscalating}
              >
                Cancel
              </Button>
              <Button
                onClick={handleEscalateSubmit}
                disabled={!escalationReason.trim()}
                isLoading={isEscalating}
                loadingText={handoffDirection === "return" ? "Returning..." : "Forwarding..."}
                className="flex-1 bg-purple-600 hover:bg-purple-700"
              >
                {handoffDirection === "return" ? <ArrowDownLeft className="mr-2 h-4 w-4" /> : <Send className="mr-2 h-4 w-4" />}
                {handoffDirection === "return" ? "Return request" : "Forward request"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
