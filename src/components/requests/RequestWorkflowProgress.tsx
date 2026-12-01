"use client";

import { Check, Circle } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = [
  "Requests Operator",
  "Assistant Director",
  "Director Operations",
  "Agency Admin",
  "Operations",
  "Completed",
] as const;

const LIFECYCLE_STEPS = [
  { stage: "director_operations_review", label: "Director Operations review" },
  { stage: "assistant_director_assignment", label: "Assistant Director assigns handlers" },
  { stage: "handler_investigation", label: "Inspection in progress" },
  { stage: "assistant_director_feedback_review", label: "Inspected - Assistant Director reviews findings" },
  { stage: "director_feedback_review", label: "Director Operations reviews findings" },
  { stage: "agency_admin_final_review", label: "Awaiting Agency Administrator approval" },
  { stage: "director_operations_implementation_authorization", label: "Approved - Director Operations authorizes work" },
  { stage: "assistant_director_implementation_coordination", label: "Assistant Director assigns implementation" },
  { stage: "implementation", label: "Approved work in progress" },
  { stage: "director_operations_completion_review", label: "Completion evidence - Director Operations review" },
  { stage: "assistant_director_completion_review", label: "Work verified - Assistant Director review" },
  { stage: "agency_admin_completion_confirmation", label: "Agency Administrator confirmation" },
  { stage: "completed", label: "Completed" },
] as const;

interface RequestWorkflowProgressProps {
  status: string;
  workflowStage?: string | null;
  lifecycleStage?: string | null;
  returned?: boolean;
  compact?: boolean;
}

function getCurrentStep(status: string, workflowStage?: string | null) {
  if (status === "completed") return STEPS.length - 1;
  if (status === "approved" || status === "in_operation") return 4;

  switch (workflowStage) {
    case "assistant_director_operations":
      return 1;
    case "director_operations":
      return 2;
    case "agency_admin":
      return 3;
    case "general_admin":
      return 3;
    case "mechanical":
    case "electrical_mechanical":
    default:
      return 0;
  }
}

export function RequestWorkflowProgress({
  status,
  workflowStage,
  lifecycleStage,
  returned = false,
  compact = false,
}: RequestWorkflowProgressProps) {
  if (lifecycleStage) {
    const displayedStage = lifecycleStage === "handler_completion_evidence" ? "implementation" : lifecycleStage;
    const currentIndex = LIFECYCLE_STEPS.findIndex((step) => step.stage === displayedStage);
    const activeIndex = currentIndex < 0 ? 0 : currentIndex;

    return (
      <ol
        aria-label={`Request workflow: ${LIFECYCLE_STEPS[activeIndex].label}`}
        className={compact
          ? "flex w-full max-w-2xl items-start"
          : "space-y-0 md:flex md:items-stretch md:space-y-0"}
      >
        {LIFECYCLE_STEPS.map(({ stage, label }, index) => {
          const isComplete = status === "completed" || index < activeIndex;
          const isCurrent = status !== "completed" && index === activeIndex;
          const isLast = index === LIFECYCLE_STEPS.length - 1;
          return (
            <li
              key={stage}
              className={compact
                ? `flex items-start ${isLast ? "flex-none" : "flex-1"}`
                : "relative flex gap-3 pb-3 last:pb-0 md:min-w-0 md:flex-1 md:flex-col md:items-center md:gap-1 md:pb-0"}
            >
              <span
                className={cn(
                  "relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border",
                  isComplete && "border-emerald-600 bg-emerald-600 text-white",
                  isCurrent && !returned && "border-emerald-600 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-100",
                  isCurrent && returned && "border-amber-500 bg-amber-50 text-amber-700 ring-2 ring-amber-100",
                  !isComplete && !isCurrent && "border-slate-300 bg-white text-slate-400"
                )}
              >
                {isComplete ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Circle className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                )}
              </span>
              {!compact && (
                <span
                  className={cn(
                    "min-w-0 pt-0.5 text-sm md:px-1 md:text-center md:text-[10px] md:leading-tight lg:text-xs",
                    isCurrent ? "font-semibold text-emerald-700" : "text-muted-foreground",
                    isCurrent && returned && "text-amber-700"
                  )}
                >
                  {label}
                  {isCurrent && returned && <span className="ml-1 font-medium">(returned)</span>}
                </span>
              )}
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={cn(
                    compact
                      ? "mx-1 mt-3 h-px flex-1"
                      : "absolute bottom-0 left-[11px] top-6 w-px md:bottom-auto md:left-1/2 md:right-0 md:top-3 md:h-px md:w-auto md:translate-x-3",
                    isComplete ? "bg-emerald-500" : "bg-slate-200"
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    );
  }

  const currentStep = getCurrentStep(status, workflowStage);
  const isRejected = status === "rejected";

  return (
    <ol
      aria-label={`Request workflow: ${isRejected ? "rejected" : STEPS[currentStep]}`}
      className={cn(
        "flex w-full items-start",
        compact ? "max-w-2xl" : "max-w-4xl"
      )}
    >
      {STEPS.map((step, index) => {
        const isComplete = index < currentStep || status === "completed";
        const isCurrent = !isRejected && status !== "completed" && index === currentStep;
        const isLast = index === STEPS.length - 1;

        return (
          <li
            key={step}
            className={cn("flex items-start", isLast ? "flex-none" : "flex-1")}
          >
            <div className="flex min-w-0 flex-col items-center gap-1.5">
              <span
                className={cn(
                  "flex h-6 w-6 items-center justify-center rounded-full border",
                  isComplete && "border-emerald-600 bg-emerald-600 text-white",
                  isCurrent && "border-emerald-600 bg-emerald-50 text-emerald-700 ring-2 ring-emerald-100",
                  !isComplete && !isCurrent && !isRejected && "border-slate-300 bg-white text-slate-400",
                  isRejected && index === currentStep && "border-red-500 bg-red-50 text-red-600",
                  isRejected && index !== currentStep && "border-slate-300 bg-white text-slate-400"
                )}
              >
                {isComplete ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Circle className="h-2.5 w-2.5 fill-current" aria-hidden="true" />
                )}
              </span>
              {!compact && (
                <span
                  className={cn(
                    "max-w-20 text-center text-[10px] leading-tight sm:max-w-none sm:text-xs",
                    isCurrent ? "font-semibold text-emerald-700" : "text-muted-foreground",
                    isRejected && index === currentStep && "font-semibold text-red-600"
                  )}
                >
                  {step}
                </span>
              )}
            </div>
            {!isLast && (
              <span
                aria-hidden="true"
                className={cn(
                  "mx-1 mt-3 h-px flex-1",
                  isComplete ? "bg-emerald-500" : "bg-slate-200"
                )}
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}
