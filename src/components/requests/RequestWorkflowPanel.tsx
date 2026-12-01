"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useSessionDraft, useSessionFiles, useUnsavedChanges } from "@/hooks/useSessionDraft";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface WorkflowPerson {
  id: string;
  email: string | null;
  username?: string | null;
  role?: string | null;
}

interface WorkflowAttachment {
  name: string;
  type: string;
  size: number;
  signedUrl?: string;
}

export interface RequestWorkflowEvent {
  id: string;
  from_stage: string | null;
  to_stage: string;
  actor_id: string;
  action: string;
  actor_role: string;
  actor?: WorkflowPerson | null;
  comments: string | null;
  created_at: string;
  payload: Record<string, unknown> & {
    attachments?: WorkflowAttachment[];
    assigned_handlers?: WorkflowPerson[];
  };
}

export interface RequestWorkflowData {
  id: string;
  title: string;
  status: "pending" | "approved" | "rejected" | "escalated" | "in_operation" | "completed";
  lifecycle_stage: string;
  lifecycle_cycle?: number;
  completion_cycle?: number;
  active_handlers: WorkflowPerson[];
  available_handlers: WorkflowPerson[];
  workflow_events: RequestWorkflowEvent[];
}

type WorkflowAction =
  | "forward_to_assistant_director"
  | "assign_request_handlers"
  | "submit_handler_findings"
  | "forward_handler_feedback"
  | "forward_to_agency_admin"
  | "approve_recommendation"
  | "return_for_clarification"
  | "authorize_implementation"
  | "assign_implementation_handlers"
  | "submit_completion_evidence"
  | "forward_completion_feedback"
  | "forward_completion_to_agency_admin"
  | "confirm_completion"
  | "return_to_implementation";

interface WorkflowFormDraft {
  handlerIds: string[];
  findings: string;
  recommendations: string;
  completionSummary: string;
  comments: string;
  pendingAction: WorkflowAction | null;
}

const INITIAL_WORKFLOW_DRAFT: WorkflowFormDraft = {
  handlerIds: [],
  findings: "",
  recommendations: "",
  completionSummary: "",
  comments: "",
  pendingAction: null,
};

interface RequestWorkflowPanelProps {
  request: RequestWorkflowData;
  viewerRole: string | null;
  viewerId: string | null;
  onUpdated: (request: RequestWorkflowData) => void;
}

const ACTION_LABELS: Record<WorkflowAction, string> = {
  forward_to_assistant_director: "Forward to Assistant Director",
  assign_request_handlers: "Assign selected handlers",
  submit_handler_findings: "Submit findings and recommendations",
  forward_handler_feedback: "Forward findings to Director of Operations",
  forward_to_agency_admin: "Forward report to Agency Administrator",
  approve_recommendation: "Approve recommended work",
  return_for_clarification: "Return for clarification",
  authorize_implementation: "Authorize work and forward to Assistant Director",
  assign_implementation_handlers: "Assign handlers for implementation",
  submit_completion_evidence: "Submit completion evidence",
  forward_completion_feedback: "Forward completion evidence to Assistant Director",
  forward_completion_to_agency_admin: "Forward verified completion to Agency Administrator",
  confirm_completion: "Confirm satisfactory completion",
  return_to_implementation: "Return for further work",
};

const ROLE_LABELS: Record<string, string> = {
  agency_admin: "Agency Administrator",
  assistant_director_operations: "Assistant Director of Operations",
  director_operations: "Director of Operations",
  mechanical_request_handler: "Request Handler",
  electrical_mechanical_handler: "Request Handler",
};

function displayName(person?: WorkflowPerson | null) {
  return person?.username || person?.email || "Unknown user";
}

export function RequestWorkflowPanel({
  request,
  viewerRole,
  viewerId,
  onUpdated,
}: RequestWorkflowPanelProps) {
  const currentCycle = request.lifecycle_cycle ?? 1;
  const completionCycle = request.completion_cycle ?? 1;
  const draftKey = `kadsamis:request-workflow:${viewerId ?? "guest"}:${request.id}:${request.lifecycle_stage}:${currentCycle}:${completionCycle}`;
  const [draft, setDraft, clearDraft] = useSessionDraft(draftKey, INITIAL_WORKFLOW_DRAFT);
  const [attachments, setAttachments, clearAttachments, filesReady] = useSessionFiles(draftKey);
  const [saving, setSaving] = useState(false);
  const { handlerIds, findings, recommendations, completionSummary, comments, pendingAction } = draft;

  const updateDraft = <K extends keyof WorkflowFormDraft>(key: K, value: WorkflowFormDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
  };
  useUnsavedChanges(
    handlerIds.length > 0 ||
      Boolean(findings.trim() || recommendations.trim() || completionSummary.trim() || comments.trim()) ||
      pendingAction !== null ||
      attachments.length > 0
  );

  const hasSubmittedFindings = request.workflow_events.some((event) =>
    event.action === "submit_handler_findings" &&
    event.actor_id === viewerId &&
    Number(event.payload.cycle) === currentCycle
  );
  const hasSubmittedCompletion = request.workflow_events.some((event) =>
    event.action === "submit_completion_evidence" &&
    event.actor_id === viewerId &&
    Number(event.payload.cycle) === completionCycle
  );
  const isAssignedHandler = request.active_handlers.some((handler) => handler.id === viewerId);
  const handlerProgress = useMemo(() => {
    const submitted = new Set(
      request.workflow_events
        .filter((event) =>
          event.action === "submit_handler_findings" &&
          Number(event.payload.cycle) === currentCycle
        )
        .map((event) => event.actor_id)
    );
    return `${submitted.size} of ${request.active_handlers.length} handler reports submitted`;
  }, [currentCycle, request.active_handlers.length, request.workflow_events]);
  const completionProgress = useMemo(() => {
    const submitted = new Set(
      request.workflow_events
        .filter((event) =>
          event.action === "submit_completion_evidence" &&
          Number(event.payload.cycle) === completionCycle
        )
        .map((event) => event.actor_id)
    );
    return `${submitted.size} of ${request.active_handlers.length} completion reports submitted`;
  }, [completionCycle, request.active_handlers.length, request.workflow_events]);

  const submitAction = async () => {
    if (!pendingAction) return;
    if (!filesReady) return;
    if (
      [
        "forward_to_assistant_director",
        "forward_handler_feedback",
        "forward_to_agency_admin",
        "return_for_clarification",
        "authorize_implementation",
        "forward_completion_feedback",
        "forward_completion_to_agency_admin",
        "return_to_implementation",
      ].includes(pendingAction) &&
      !comments.trim()
    ) {
      toast.error("Add a comment before continuing.");
      return;
    }

    setSaving(true);
    try {
      const supabase = createClient();
      if (!supabase) throw new Error("Supabase client not initialized");
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token) throw new Error("Please sign in again to continue.");

      const payload: Record<string, unknown> = {};
      if (pendingAction === "assign_request_handlers" || pendingAction === "assign_implementation_handlers") {
        payload.handler_ids = handlerIds;
      }
      if (pendingAction === "submit_handler_findings") {
        payload.findings = findings.trim();
        payload.recommendations = recommendations.trim();
      }
      if (pendingAction === "submit_completion_evidence") {
        payload.completion_summary = completionSummary.trim();
      }

      const body = new FormData();
      body.set("action", pendingAction);
      body.set("comments", comments.trim());
      body.set("payload", JSON.stringify(payload));
      attachments.forEach((file) => body.append("attachments", file));

      const response = await fetch(`/api/admin/requests/${request.id}/workflow`, {
        method: "PATCH",
        credentials: "include",
        headers: { Authorization: `Bearer ${session.access_token}` },
        body,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Workflow action failed.");

      const detailResponse = await fetch(`/api/admin/requests/${request.id}`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      const detail = await detailResponse.json();
      const detailsRefreshed = detailResponse.ok;
      if (detailsRefreshed) onUpdated(detail.request as RequestWorkflowData);

      const warnings = [
        result.notificationsSent === false ? "One or more recipients could not be notified." : "",
        !detailsRefreshed || result.warning ? (result.warning || "Request details could not be refreshed.") : "",
      ].filter(Boolean);
      if (warnings.length) {
        toast.warning(`Workflow action saved. ${warnings.join(" ")}`);
      } else {
        toast.success("Request workflow updated");
      }
      clearDraft();
      clearAttachments();
    } catch (error) {
      toast.error("Unable to update request", {
        description: error instanceof Error ? error.message : "Try again later.",
      });
    } finally {
      setSaving(false);
    }
  };

  const actions: { action: WorkflowAction; label: string; tone?: "danger" | "outline" }[] = [];
  if (viewerRole === "director_operations" && request.lifecycle_stage === "director_operations_review") {
    actions.push({ action: "forward_to_assistant_director", label: ACTION_LABELS.forward_to_assistant_director });
  }
  if (viewerRole === "assistant_director_operations" && request.lifecycle_stage === "assistant_director_assignment") {
    actions.push({ action: "assign_request_handlers", label: ACTION_LABELS.assign_request_handlers });
  }
  if (
    ["mechanical_request_handler", "electrical_mechanical_handler"].includes(viewerRole ?? "") &&
    request.lifecycle_stage === "handler_investigation" &&
    isAssignedHandler &&
    !hasSubmittedFindings
  ) {
    actions.push({ action: "submit_handler_findings", label: ACTION_LABELS.submit_handler_findings });
  }
  if (viewerRole === "assistant_director_operations" && request.lifecycle_stage === "assistant_director_feedback_review") {
    actions.push({ action: "forward_handler_feedback", label: ACTION_LABELS.forward_handler_feedback });
  }
  if (viewerRole === "director_operations" && request.lifecycle_stage === "director_feedback_review") {
    actions.push({ action: "forward_to_agency_admin", label: ACTION_LABELS.forward_to_agency_admin });
  }
  if (viewerRole === "agency_admin" && request.lifecycle_stage === "agency_admin_final_review") {
    actions.push({ action: "approve_recommendation", label: ACTION_LABELS.approve_recommendation });
    actions.push({ action: "return_for_clarification", label: ACTION_LABELS.return_for_clarification, tone: "outline" });
  }
  if (
    viewerRole === "director_operations" &&
    request.lifecycle_stage === "director_operations_implementation_authorization"
  ) {
    actions.push({ action: "authorize_implementation", label: ACTION_LABELS.authorize_implementation });
  }
  if (
    viewerRole === "assistant_director_operations" &&
    request.lifecycle_stage === "assistant_director_implementation_coordination"
  ) {
    actions.push({ action: "assign_implementation_handlers", label: ACTION_LABELS.assign_implementation_handlers });
  }
  if (
    ["mechanical_request_handler", "electrical_mechanical_handler"].includes(viewerRole ?? "") &&
    ["implementation", "handler_completion_evidence"].includes(request.lifecycle_stage) &&
    isAssignedHandler &&
    !hasSubmittedCompletion
  ) {
    actions.push({ action: "submit_completion_evidence", label: ACTION_LABELS.submit_completion_evidence });
  }
  if (
    viewerRole === "director_operations" &&
    request.lifecycle_stage === "director_operations_completion_review"
  ) {
    actions.push({ action: "forward_completion_feedback", label: ACTION_LABELS.forward_completion_feedback });
  }
  if (
    viewerRole === "assistant_director_operations" &&
    request.lifecycle_stage === "assistant_director_completion_review"
  ) {
    actions.push({ action: "forward_completion_to_agency_admin", label: ACTION_LABELS.forward_completion_to_agency_admin });
  }
  if (viewerRole === "agency_admin" && request.lifecycle_stage === "agency_admin_completion_confirmation") {
    actions.push({ action: "confirm_completion", label: ACTION_LABELS.confirm_completion });
    actions.push({ action: "return_to_implementation", label: ACTION_LABELS.return_to_implementation, tone: "outline" });
  }

  const stageResponsible = request.lifecycle_stage === "handler_investigation" ||
    request.lifecycle_stage === "implementation" ||
    request.lifecycle_stage === "handler_completion_evidence"
    ? request.active_handlers.map(displayName).join(", ") || "Assigned request handler"
    : request.lifecycle_stage.startsWith("director_")
      ? "Director of Operations"
      : request.lifecycle_stage.startsWith("assistant_director_")
        ? "Assistant Director of Operations"
        : request.lifecycle_stage.startsWith("agency_admin_")
          ? "Agency Administrator"
          : request.lifecycle_stage === "completed" ? "No action pending" : "Director of Operations";

  return (
    <Card className="space-y-6 p-4 sm:p-6">
      <div>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Request workflow</h2>
            <p className="mt-1 text-sm text-muted-foreground">Current responsibility: {stageResponsible}</p>
          </div>
          {request.lifecycle_stage === "handler_investigation" && request.active_handlers.length > 1 && (
            <p className="text-sm text-muted-foreground">{handlerProgress}</p>
          )}
        {["implementation", "handler_completion_evidence"].includes(request.lifecycle_stage) &&
            request.active_handlers.length > 1 && (
            <p className="text-sm text-muted-foreground">{completionProgress}</p>
        )}
        </div>
      </div>

        {["assistant_director_assignment", "assistant_director_implementation_coordination"].includes(request.lifecycle_stage) &&
            viewerRole === "assistant_director_operations" && (
        <div className="space-y-2">
              <Label>
                {request.lifecycle_stage === "assistant_director_assignment"
                  ? "Assign one or more request handlers for inspection"
                  : "Assign one or more request handlers for implementation"}
              </Label>
          {request.available_handlers.length ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {request.available_handlers.map((handler) => (
                <label key={handler.id} className="flex items-center gap-2 rounded-lg border p-3 text-sm">
                  <input
                    type="checkbox"
                    checked={handlerIds.includes(handler.id)}
                    onChange={(event) => updateDraft("handlerIds", event.target.checked
                      ? [...handlerIds, handler.id]
                      : handlerIds.filter((id) => id !== handler.id))}
                  />
                  <span>{displayName(handler)}</span>
                  {handler.role && <span className="text-xs text-muted-foreground">{ROLE_LABELS[handler.role] ?? handler.role}</span>}
                </label>
              ))}
            </div>
          ) : (
            <p className="text-sm text-amber-700">No eligible request handlers are assigned to this agency.</p>
          )}
        </div>
      )}

      {request.lifecycle_stage === "handler_investigation" && isAssignedHandler && !hasSubmittedFindings && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="handler-findings">Inspection / investigation findings</Label>
            <Textarea id="handler-findings" value={findings} onChange={(event) => updateDraft("findings", event.target.value)} rows={4} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="handler-recommendations">Recommendations</Label>
            <Textarea id="handler-recommendations" value={recommendations} onChange={(event) => updateDraft("recommendations", event.target.value)} rows={4} />
          </div>
        </div>
      )}

      {["implementation", "handler_completion_evidence"].includes(request.lifecycle_stage) &&
        isAssignedHandler && !hasSubmittedCompletion && (
          <div className="space-y-2">
            <Label htmlFor="completion-summary">Completion work and evidence summary</Label>
            <Textarea
              id="completion-summary"
              value={completionSummary}
              onChange={(event) => updateDraft("completionSummary", event.target.value)}
              rows={4}
            />
          </div>
        )}

      {actions.some((item) => item.action === "submit_handler_findings" || item.action === "submit_completion_evidence") && (
        <div className="space-y-2">
          <Label htmlFor="workflow-attachments">Photographs and supporting evidence</Label>
          <Input
            id="workflow-attachments"
            type="file"
            multiple
            accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx"
            onChange={(event) => {
              const selectedFiles = Array.from(event.target.files ?? []);
              setAttachments((current) => [...current, ...selectedFiles]);
              event.target.value = "";
            }}
          />
          <p className="text-xs text-muted-foreground">Draft attachments are saved in this browser.</p>
          {attachments.map((file) => <p key={`${file.name}-${file.size}`} className="text-xs text-muted-foreground">{file.name}</p>)}
        </div>
      )}

      {actions.length > 0 && (
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {actions.map(({ action, label, tone }) => (
            <Button
              key={action}
              type="button"
              variant={tone === "outline" ? "outline" : "default"}
              className={action === "approve_recommendation" || action === "confirm_completion" ? "bg-emerald-600 hover:bg-emerald-700" : ""}
              disabled={
                !filesReady ||
                (["assign_request_handlers", "assign_implementation_handlers"].includes(action) && !handlerIds.length) ||
                (action === "submit_handler_findings" && (!findings.trim() || !recommendations.trim())) ||
                (action === "submit_completion_evidence" && !completionSummary.trim())
              }
              onClick={() => updateDraft("pendingAction", action)}
            >
              {label}
            </Button>
          ))}
        </div>
      )}

      {actions.length === 0 && request.lifecycle_stage !== "completed" && (
        <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
          Awaiting action from {stageResponsible}.
        </p>
      )}

      <Dialog
        open={Boolean(pendingAction)}
        onOpenChange={(open) => {
          if (!open && !saving) updateDraft("pendingAction", null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{pendingAction ? ACTION_LABELS[pendingAction] : "Confirm workflow action"}</DialogTitle>
            <DialogDescription>
              This action advances or returns the request and is permanently recorded in its workflow history.
            </DialogDescription>
          </DialogHeader>
          {pendingAction && [
            "forward_to_assistant_director",
            "forward_handler_feedback",
            "forward_to_agency_admin",
            "return_for_clarification",
            "authorize_implementation",
            "assign_implementation_handlers",
            "forward_completion_feedback",
            "forward_completion_to_agency_admin",
            "return_to_implementation",
          ].includes(pendingAction) && (
            <div className="space-y-2">
              <Label htmlFor="workflow-action-comments">Comment</Label>
              <Textarea
                id="workflow-action-comments"
                value={comments}
                onChange={(event) => updateDraft("comments", event.target.value)}
                rows={3}
                required
              />
            </div>
          )}
          {(pendingAction === "assign_request_handlers" || pendingAction === "assign_implementation_handlers") && (
            <div className="space-y-2">
              <Label htmlFor="assignment-note">
                Assignment note {pendingAction === "assign_implementation_handlers" ? "(required)" : "(optional)"}
              </Label>
              <Textarea
                id="assignment-note"
                value={comments}
                onChange={(event) => updateDraft("comments", event.target.value)}
                rows={3}
                required={pendingAction === "assign_implementation_handlers"}
              />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => updateDraft("pendingAction", null)} disabled={saving}>Cancel</Button>
            <Button
              type="button"
              onClick={() => void submitAction()}
              disabled={!filesReady || saving || (
                Boolean(pendingAction) &&
                [
                  "forward_to_assistant_director",
                  "forward_handler_feedback",
                  "forward_to_agency_admin",
                  "return_for_clarification",
                  "authorize_implementation",
                  "assign_implementation_handlers",
                  "forward_completion_feedback",
                  "forward_completion_to_agency_admin",
                  "return_to_implementation",
                ].includes(pendingAction!) &&
                !comments.trim()
              )}
              isLoading={saving}
              loadingText="Saving action"
            >
              Confirm action
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
