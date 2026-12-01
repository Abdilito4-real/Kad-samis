import { NextResponse } from "next/server";
import { createServerSideClient } from "@/lib/supabase/server";
import {
  getProfile,
  getSupabaseFromRequest,
  isValidUuid,
  writeAudit,
  writeNotifications,
} from "@/lib/supabase/serverHelpers";
import { removeRequestEvidence, uploadRequestEvidence, type RequestEvidence } from "@/lib/requests/evidence";
import { type RequestWorkflowJson } from "@/lib/requests/workflowClient";
import { getRequestWorkflowServiceClient } from "@/lib/requests/workflowServiceClient";

const ACTIONS = new Set([
  "forward_to_assistant_director",
  "assign_request_handlers",
  "submit_handler_findings",
  "forward_handler_feedback",
  "forward_to_agency_admin",
  "approve_recommendation",
  "return_for_clarification",
  "authorize_implementation",
  "assign_implementation_handlers",
  "submit_completion_evidence",
  "forward_completion_feedback",
  "forward_completion_to_agency_admin",
  "confirm_completion",
  "return_to_implementation",
]);

const ROLE_BY_STAGE: Record<string, string> = {
  director_operations_review: "director_operations",
  assistant_director_assignment: "assistant_director_operations",
  handler_investigation: "mechanical_request_handler",
  assistant_director_feedback_review: "assistant_director_operations",
  director_feedback_review: "director_operations",
  agency_admin_final_review: "agency_admin",
  director_operations_implementation_authorization: "director_operations",
  assistant_director_implementation_coordination: "assistant_director_operations",
  implementation: "mechanical_request_handler",
  handler_completion_evidence: "mechanical_request_handler",
  director_operations_completion_review: "director_operations",
  assistant_director_completion_review: "assistant_director_operations",
  agency_admin_completion_confirmation: "agency_admin",
};

function isFile(value: FormDataEntryValue): value is File {
  return typeof value !== "string" && typeof value.arrayBuffer === "function";
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let serviceClient: ReturnType<typeof getRequestWorkflowServiceClient> | null = null;
  let uploaded: RequestEvidence[] = [];

  try {
    const { id } = await params;
    if (!isValidUuid(id)) {
      return NextResponse.json({ error: "Invalid request ID" }, { status: 400 });
    }

    const supabase = getSupabaseFromRequest(req) ?? await createServerSideClient();
    const ctx = await getProfile(supabase, req);
    if (!ctx?.profile || !ctx.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }
    if (![
      "agency_admin",
      "assistant_director_operations",
      "director_operations",
      "mechanical_request_handler",
      "electrical_mechanical_handler",
    ].includes(ctx.profile.role)) {
      return NextResponse.json({ error: "Your role cannot perform request workflow actions" }, { status: 403 });
    }

    if (!(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY)) {
      return NextResponse.json({ error: "Request workflow requires SUPABASE_SERVICE_ROLE_KEY" }, { status: 503 });
    }
    serviceClient = getRequestWorkflowServiceClient(supabase);
    const { data: existingRequest, error: existingRequestError } = await serviceClient
      .from("requests")
      .select("id,organization_id,lifecycle_stage")
      .eq("id", id)
      .maybeSingle();
    if (existingRequestError) {
      console.error("Workflow request lookup failed", existingRequestError);
      return NextResponse.json({ error: "Unable to load request workflow" }, { status: 500 });
    }
    if (!existingRequest?.lifecycle_stage) {
      return NextResponse.json({ error: "Request workflow not found" }, { status: 404 });
    }
    const handlerRole = ["mechanical_request_handler", "electrical_mechanical_handler"].includes(ctx.profile.role);
    if (handlerRole) {
      const { data: assignment, error: assignmentError } = await serviceClient
        .from("request_handler_assignments")
        .select("id")
        .eq("request_id", id)
        .eq("handler_id", ctx.user.id)
        .eq("is_active", true)
        .maybeSingle();
      if (assignmentError) {
        console.error("Workflow handler authorization lookup failed", assignmentError);
        return NextResponse.json({ error: "Unable to verify handler assignment" }, { status: 500 });
      }
      if (!assignment) {
        return NextResponse.json({ error: "You are not assigned to this request" }, { status: 403 });
      }
    } else if (existingRequest.organization_id !== ctx.profile.organization_id) {
      return NextResponse.json({ error: "You can only act on requests from your organization" }, { status: 403 });
    }

    let action: string;
    let comments: string;
    let payload: Record<string, RequestWorkflowJson | undefined>;
    let files: File[];
    if (req.headers.get("content-type")?.includes("multipart/form-data")) {
      const formData = await req.formData();
      action = String(formData.get("action") ?? "");
      comments = String(formData.get("comments") ?? "").trim();
      try {
        const parsed: unknown = JSON.parse(String(formData.get("payload") ?? "{}"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          return NextResponse.json({ error: "Workflow action data must be an object" }, { status: 400 });
        }
        payload = parsed as Record<string, RequestWorkflowJson | undefined>;
      } catch {
        return NextResponse.json({ error: "Invalid workflow action data" }, { status: 400 });
      }
      files = formData.getAll("attachments").filter(isFile).filter((file) => file.size > 0);
    } else {
      const parsedBody: unknown = await req.json();
      if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
        return NextResponse.json({ error: "Workflow action data must be an object" }, { status: 400 });
      }
      const body = parsedBody as Record<string, unknown>;
      action = typeof body.action === "string" ? body.action : "";
      comments = typeof body.comments === "string" ? body.comments.trim() : "";
      if (body.payload && typeof body.payload === "object" && !Array.isArray(body.payload)) {
        payload = body.payload as Record<string, RequestWorkflowJson | undefined>;
      } else {
        payload = {};
      }
      files = [];
    }

    if (!ACTIONS.has(action)) {
      return NextResponse.json({ error: "Invalid workflow action" }, { status: 400 });
    }

    const requestId = id.toLowerCase();
    uploaded = await uploadRequestEvidence(serviceClient, requestId, files);
    const { data: transition, error: transitionError } = await serviceClient.rpc(
      "transition_agency_request_workflow",
      {
        p_request_id: requestId,
        p_actor_id: ctx.user.id,
        p_action: action,
        p_comments: comments || null,
        p_payload: payload,
        p_attachments: uploaded.map(({ path, name, type, size }) => ({ path, name, type, size })),
      },
    );

    if (transitionError || !transition) {
      await removeRequestEvidence(serviceClient, uploaded);
      return NextResponse.json(
        { error: transitionError?.message || "Workflow action failed" },
        { status: transitionError?.code === "P0001" ? 409 : 500 },
      );
    }
    uploaded = [];

    let auditLogged = true;
    try {
      auditLogged = await writeAudit(serviceClient, req, {
        action: `request_workflow_${action}`,
        table_name: "requests",
        record_id: requestId,
        old_values: { lifecycle_stage: transition.from_stage },
        new_values: { lifecycle_stage: transition.to_stage, comments },
        user_id: ctx.user.id,
      });
    } catch (auditError) {
      auditLogged = false;
      console.warn("Workflow action saved, but audit logging failed", auditError);
    }

    const { data: request, error: requestError } = await serviceClient
      .from("requests")
      .select("id,title,organization_id,created_by,registered_by,lifecycle_stage")
      .eq("id", requestId)
      .single();
    if (requestError || !request) {
      console.error("Workflow transition saved but request refresh failed", requestError);
      return NextResponse.json({
        transition,
        notificationsSent: false,
        auditLogged,
        warning: "Workflow action was saved, but follow-up details could not be loaded.",
      });
    }
    if (!request.lifecycle_stage) {
      console.error("Workflow transition saved without a lifecycle stage", { requestId });
      return NextResponse.json({
        transition,
        notificationsSent: false,
        auditLogged,
        warning: "Workflow action was saved, but the current stage could not be determined.",
      });
    }

    const lifecycleStage = request.lifecycle_stage;
    const notifyRole = ROLE_BY_STAGE[lifecycleStage];
    let recipientIds: string[] = [];
    let recipientLookupSucceeded = true;
    if (notifyRole === "mechanical_request_handler") {
      const { data: assignments, error } = await serviceClient
        .from("request_handler_assignments")
        .select("handler_id")
        .eq("request_id", requestId)
        .eq("is_active", true);
      if (error) {
        console.error("Workflow notification assignment lookup failed", error);
        recipientLookupSucceeded = false;
        recipientIds = [];
      } else {
        recipientIds = (assignments ?? []).map((assignment) => assignment.handler_id);
      }
    } else if (notifyRole) {
      const { data: recipients, error } = await serviceClient
        .from("profiles")
        .select("id")
        .eq("organization_id", request.organization_id)
        .eq("role", notifyRole);
      if (error) {
        console.error("Workflow notification recipient lookup failed", error);
        recipientLookupSucceeded = false;
        recipientIds = [];
      } else {
        recipientIds = (recipients ?? []).map((recipient) => recipient.id);
      }
    }

    recipientIds = Array.from(new Set([
      ...recipientIds,
      ...(request.registered_by ? [request.registered_by] : []),
    ]));
    let notificationsSent = false;
    try {
      notificationsSent = await writeNotifications(
        serviceClient,
        recipientIds.map((userId) => ({
          user_id: userId,
          type: lifecycleStage === "completed" ? "completion" : "request_handoff",
          title: lifecycleStage === "completed" ? "Request completed" : "Request action required",
          message: `"${request.title}" is now at: ${lifecycleStage.replace(/_/g, " ")}.`,
          related_request_id: requestId,
        })),
      ) && recipientLookupSucceeded;
    } catch (notificationError) {
      console.warn("Workflow action saved, but notification delivery failed", notificationError);
    }

    return NextResponse.json({ transition, notificationsSent, auditLogged });
  } catch (error) {
    if (serviceClient && uploaded.length) {
      await removeRequestEvidence(serviceClient, uploaded);
    }
    console.error("Request workflow action failed", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to process workflow action" },
      { status: 500 },
    );
  }
}
