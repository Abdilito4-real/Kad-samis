"use client";

import { Check, Circle, RotateCcw, XCircle } from "lucide-react";
import type { RequestWorkflowData } from "@/components/requests/RequestWorkflowPanel";
import { cn } from "@/lib/utils";

type WorkflowEvent = RequestWorkflowData["workflow_events"][number];

interface WorkflowPhase {
  title: string;
  responsible: string;
  stages: readonly string[];
  activity: readonly string[];
}

const PHASES: WorkflowPhase[] = [
  {
    title: "Request Registration",
    responsible: "Agency Administrator",
    stages: [],
    activity: ["request_registered"],
  },
  {
    title: "Operations Review",
    responsible: "Director and Assistant Director",
    stages: ["director_operations_review"],
    activity: ["forward_to_assistant_director"],
  },
  {
    title: "Assignment and Inspection",
    responsible: "Assistant Director and Request Handlers",
    stages: ["assistant_director_assignment", "handler_investigation"],
    activity: ["assign_request_handlers", "submit_handler_findings"],
  },
  {
    title: "Feedback and Agency Approval",
    responsible: "Assistant Director, Director and Agency Administrator",
    stages: [
      "assistant_director_feedback_review",
      "director_feedback_review",
      "agency_admin_final_review",
    ],
    activity: [
      "forward_handler_feedback",
      "forward_to_agency_admin",
      "approve_recommendation",
      "return_for_clarification",
    ],
  },
  {
    title: "Implementation and Completion Confirmation",
    responsible: "Operations, Handler and Agency Administrator",
    stages: [
      "director_operations_implementation_authorization",
      "assistant_director_implementation_coordination",
      "implementation",
      "handler_completion_evidence",
      "director_operations_completion_review",
      "assistant_director_completion_review",
      "agency_admin_completion_confirmation",
      "completed",
    ],
    activity: [
      "authorize_implementation",
      "assign_implementation_handlers",
      "submit_completion_evidence",
      "forward_completion_feedback",
      "forward_completion_to_agency_admin",
      "confirm_completion",
      "return_to_implementation",
    ],
  },
] as const;

const STAGE_LABELS: Record<string, string> = {
  director_operations_review: "Director Operations review",
  assistant_director_assignment: "Assistant Director assigns handlers",
  handler_investigation: "Inspection and findings",
  assistant_director_feedback_review: "Assistant Director review",
  director_feedback_review: "Director Operations review",
  agency_admin_final_review: "Agency Administrator decision",
  director_operations_implementation_authorization: "Implementation authorization",
  assistant_director_implementation_coordination: "Implementation assignment",
  implementation: "Handler implementation",
  handler_completion_evidence: "Handler completion evidence",
  director_operations_completion_review: "Director Operations completion review",
  assistant_director_completion_review: "Assistant Director completion review",
  agency_admin_completion_confirmation: "Agency Administrator confirmation",
  completed: "Completed",
};

function phaseEvents(events: WorkflowEvent[], phaseIndex: number) {
  const phase = PHASES[phaseIndex];
  return events.filter((event) => {
    if (phaseIndex > 0 && event.action === "request_registered") return false;
    const actionHasPhase = PHASES.some((candidate) => candidate.activity.includes(event.action));
    if (actionHasPhase) return phase.activity.includes(event.action);
    return phase.stages.some((stage) => event.from_stage === stage || event.to_stage === stage);
  });
}

function actorName(event: WorkflowEvent) {
  return event.actor?.username || event.actor?.email || "Unknown user";
}

function actorRole(event: WorkflowEvent) {
  return event.actor_role.replace(/_/g, " ");
}

function stageLabel(stage: string | null) {
  return stage ? STAGE_LABELS[stage] ?? stage.replace(/_/g, " ") : "Request registered";
}

function getPhaseForStage(stage: string) {
  if (stage === "director_operations_review") return 1;
  if (stage === "assistant_director_assignment" || stage === "handler_investigation") return 2;
  if (
    stage === "assistant_director_feedback_review" ||
    stage === "director_feedback_review" ||
    stage === "agency_admin_final_review"
  ) return 3;
  return 4;
}

function getLegacyPhase(status: string, workflowStage?: string | null) {
  if (status === "completed") return PHASES.length - 1;
  if (workflowStage === "mechanical" || workflowStage === "electrical_mechanical") return 2;
  if (workflowStage === "agency_admin") return 3;
  if (status === "approved" || status === "in_operation") return 4;
  return 0;
}

interface RequestWorkflowPhasesProps {
  events: WorkflowEvent[];
  lifecycleStage?: string | null;
  workflowStage?: string | null;
  status: string;
  returned?: boolean;
  compact?: boolean;
}

export function RequestWorkflowPhases({
  events,
  lifecycleStage,
  workflowStage,
  status,
  returned = false,
  compact = false,
}: RequestWorkflowPhasesProps) {
  const normalizedStage = lifecycleStage === "handler_completion_evidence"
    ? "implementation"
    : lifecycleStage;
  const currentPhase = normalizedStage
    ? getPhaseForStage(normalizedStage)
    : getLegacyPhase(status, workflowStage);
  const lastAction = events[events.length - 1]?.action;
  const isReturned = returned || lastAction === "return_for_clarification" || lastAction === "return_to_implementation";

  return (
    <ol
      aria-label="Request workflow phases"
      className={cn(
        "grid min-w-0 gap-3",
        compact ? "grid-cols-5" : "grid-cols-1 sm:grid-cols-2 2xl:grid-cols-5"
      )}
    >
      {PHASES.map((phase, index) => {
        const activities = phaseEvents(events, index);
        const isCurrent = status !== "completed" && index === currentPhase;
        const reached = lifecycleStage
          ? activities.length > 0 || phase.stages.includes(normalizedStage ?? "")
          : index <= currentPhase;
        const isComplete = reached && (status === "completed" || index < currentPhase);
        const isRejected = isCurrent && status === "rejected";
        const isReturnedPhase = isCurrent && isReturned;
        const markerClass = isComplete
          ? "border-emerald-600 bg-emerald-600 text-white"
          : isRejected
            ? "border-red-600 bg-red-50 text-red-700"
            : isReturnedPhase
              ? "border-amber-600 bg-amber-50 text-amber-700"
              : isCurrent
                ? "border-emerald-600 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-100"
                : "border-slate-300 bg-white text-slate-400";
        const stateLabel = isComplete
          ? "Completed"
          : isRejected
            ? "Rejected"
            : isReturnedPhase
              ? "Returned for action"
              : isCurrent
                ? "Current phase"
                : reached
                  ? "Previously reached"
                  : "Upcoming";

        return (
          <li key={phase.title} className="min-w-0">
            <div className={cn(
              "h-full min-w-0 rounded-xl border p-3 sm:p-4",
              isComplete && "border-emerald-200 bg-emerald-50/60",
              isCurrent && !isReturnedPhase && !isRejected && "border-emerald-400 bg-white shadow-sm",
              isReturnedPhase && "border-amber-300 bg-amber-50/60",
              isRejected && "border-red-300 bg-red-50/60",
              !reached && "border-slate-200 bg-slate-50"
            )}>
              <div className="flex min-w-0 items-start gap-3">
                <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border", markerClass)}>
                  {isComplete ? <Check className="h-4 w-4" aria-hidden="true" />
                    : isRejected ? <XCircle className="h-4 w-4" aria-hidden="true" />
                      : isReturnedPhase ? <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        : isCurrent ? <Circle className="h-3 w-3 fill-current" aria-hidden="true" />
                          : <Circle className="h-3 w-3 fill-current" aria-hidden="true" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold text-slate-900">{phase.title}</p>
                  {!compact && (
                    <>
                      <p className="mt-1 break-words text-xs text-muted-foreground">{phase.responsible}</p>
                      <p className={cn(
                        "mt-2 text-xs font-medium",
                        isRejected ? "text-red-700" : isReturnedPhase ? "text-amber-700" :
                          isCurrent ? "text-emerald-700" : "text-muted-foreground"
                      )}>
                        {stateLabel}
                        {isCurrent && lifecycleStage && ` · ${stageLabel(lifecycleStage)}`}
                      </p>
                      <details className="mt-3 border-t border-slate-200 pt-2">
                        <summary className="cursor-pointer text-xs font-medium text-slate-600 hover:text-slate-900">
                          Activities ({activities.length})
                        </summary>
                        {activities.length ? (
                          <ol className="mt-3 space-y-3 border-l border-slate-200 pl-3">
                            {activities.map((event) => (
                              <li key={event.id} className="min-w-0">
                                <p className="break-words text-xs font-medium text-slate-800">
                                  {event.action.replace(/_/g, " ")}
                                </p>
                                <p className="mt-1 break-words text-xs text-muted-foreground">
                                  {actorName(event)} · {actorRole(event)}
                                </p>
                                <time className="mt-1 block text-xs text-muted-foreground" dateTime={event.created_at}>
                                  {new Date(event.created_at).toLocaleString()}
                                </time>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <p className="mt-2 text-xs text-muted-foreground">No recorded activity in this phase yet.</p>
                        )}
                      </details>
                    </>
                  )}
                  {compact && <span className="sr-only">{stateLabel}</span>}
                </div>
              </div>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
