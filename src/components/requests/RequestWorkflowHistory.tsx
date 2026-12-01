"use client";

import type { RequestWorkflowEvent } from "@/components/requests/RequestWorkflowPanel";

const ACTION_LABELS: Record<string, string> = {
  request_registered: "Request registered",
  forward_to_assistant_director: "Forwarded to Assistant Director",
  assign_request_handlers: "Request handlers assigned",
  submit_handler_findings: "Inspection findings submitted",
  forward_handler_feedback: "Findings forwarded to Director Operations",
  forward_to_agency_admin: "Report forwarded to Agency Administrator",
  approve_recommendation: "Recommended work approved",
  return_for_clarification: "Returned for clarification",
  authorize_implementation: "Implementation authorized",
  assign_implementation_handlers: "Implementation handlers assigned",
  submit_completion_evidence: "Completion evidence submitted",
  forward_completion_feedback: "Completion evidence forwarded to Assistant Director",
  forward_completion_to_agency_admin: "Completion forwarded to Agency Administrator",
  confirm_completion: "Completion confirmed",
  return_to_implementation: "Returned for further work",
};

const STAGE_LABELS: Record<string, string> = {
  director_operations_review: "Director Operations review",
  assistant_director_assignment: "Assistant Director assignment",
  handler_investigation: "Inspection and investigation",
  assistant_director_feedback_review: "Assistant Director findings review",
  director_feedback_review: "Director Operations findings review",
  agency_admin_final_review: "Agency Administrator decision",
  director_operations_implementation_authorization: "Director Operations implementation authorization",
  assistant_director_implementation_coordination: "Assistant Director implementation assignment",
  implementation: "Handler implementation",
  handler_completion_evidence: "Handler completion evidence",
  director_operations_completion_review: "Director Operations completion review",
  assistant_director_completion_review: "Assistant Director completion review",
  agency_admin_completion_confirmation: "Agency Administrator confirmation",
  completed: "Completed",
};

const ROLE_LABELS: Record<string, string> = {
  agency_admin: "Agency Administrator",
  assistant_director_operations: "Assistant Director of Operations",
  director_operations: "Director of Operations",
  mechanical_request_handler: "Request Handler",
  electrical_mechanical_handler: "Request Handler",
};

function stageLabel(stage: string | null) {
  return stage ? STAGE_LABELS[stage] ?? stage.replace(/_/g, " ") : "Request registration";
}

function roleLabel(role: string) {
  return ROLE_LABELS[role] ?? role.replace(/_/g, " ");
}

interface RequestWorkflowHistoryProps {
  events: RequestWorkflowEvent[];
}

export function RequestWorkflowHistory({ events }: RequestWorkflowHistoryProps) {
  if (!events.length) {
    return <p className="text-sm text-muted-foreground">No workflow actions recorded.</p>;
  }

  return (
    <ol className="relative space-y-3 border-l border-slate-200 pl-5">
      {events.map((event) => {
        const attachments = event.payload.attachments ?? [];
        return (
          <li key={event.id} className="relative min-w-0">
            <span className="absolute -left-[1.57rem] top-4 h-2.5 w-2.5 rounded-full border-2 border-emerald-600 bg-white" />
            <details className="group min-w-0 rounded-xl border border-slate-200 bg-white">
              <summary className="flex min-w-0 cursor-pointer list-none flex-col gap-2 p-3 sm:flex-row sm:items-start sm:justify-between sm:p-4 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block break-words text-sm font-semibold text-slate-900">
                    {ACTION_LABELS[event.action] ?? event.action.replace(/_/g, " ")}
                  </span>
                  <span className="mt-1 block break-words text-xs text-muted-foreground">
                    {event.actor?.username || event.actor?.email || "Unknown user"} · {roleLabel(event.actor_role)}
                  </span>
                </span>
                <time className="shrink-0 text-xs text-muted-foreground" dateTime={event.created_at}>
                  {new Date(event.created_at).toLocaleString()}
                </time>
              </summary>
              <div className="space-y-3 border-t border-slate-100 px-3 py-3 text-sm sm:px-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Previous stage</p>
                    <p className="mt-1 break-words">{stageLabel(event.from_stage)}</p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Next stage</p>
                    <p className="mt-1 break-words">{stageLabel(event.to_stage)}</p>
                  </div>
                </div>
                {event.comments && (
                  <div className="rounded-lg bg-slate-50 p-3">
                    <p className="text-xs font-medium text-muted-foreground">Comments / decision</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{event.comments}</p>
                  </div>
                )}
                {typeof event.payload.findings === "string" && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Inspection findings</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{event.payload.findings}</p>
                  </div>
                )}
                {typeof event.payload.recommendations === "string" && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Recommendations</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{event.payload.recommendations}</p>
                  </div>
                )}
                {typeof event.payload.completion_summary === "string" && (
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-muted-foreground">Completion evidence</p>
                    <p className="mt-1 whitespace-pre-wrap break-words">{event.payload.completion_summary}</p>
                  </div>
                )}
                {event.payload.assigned_handlers?.length ? (
                  <p className="break-words text-sm">
                    Assigned handlers: {event.payload.assigned_handlers
                      .map((person) => person.username || person.email || "Unknown user")
                      .join(", ")}
                  </p>
                ) : null}
                {attachments.length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">Attachments</p>
                    <ul className="mt-1 space-y-1">
                      {attachments.map((file) => (
                        <li key={file.signedUrl || file.name} className="break-all">
                          {file.signedUrl ? (
                            <a className="text-emerald-700 underline underline-offset-2" href={file.signedUrl} target="_blank" rel="noreferrer">
                              {file.name}
                            </a>
                          ) : file.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </details>
          </li>
        );
      })}
    </ol>
  );
}
