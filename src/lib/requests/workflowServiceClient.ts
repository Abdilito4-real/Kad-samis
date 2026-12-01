import { getServiceRoleClient } from "@/lib/supabase/serverHelpers";
import { asRequestWorkflowClient } from "@/lib/requests/workflowClient";

export function getRequestWorkflowServiceClient(fallback: unknown) {
  return asRequestWorkflowClient(getServiceRoleClient(fallback));
}
