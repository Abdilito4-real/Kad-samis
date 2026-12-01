import type { SupabaseClient } from "@supabase/supabase-js";

export type RequestWorkflowJson = string | number | boolean | null | { [key: string]: RequestWorkflowJson | undefined } | RequestWorkflowJson[];

type Table<Row extends Record<string, unknown>> = {
  Row: Row;
  Insert: Record<string, unknown>;
  Update: Record<string, unknown>;
  Relationships: [];
};

export interface RequestRow {
  id: string;
  title: string;
  description: string;
  type: string;
  priority: string;
  status: string;
  organization_id: string;
  created_by: string;
  registered_by: string | null;
  registered_at: string | null;
  workflow_stage: string | null;
  lifecycle_stage: string | null;
  lifecycle_cycle: number;
  completion_cycle: number;
  updated_at: string;
}

export interface ProfileRow {
  id: string;
  email: string | null;
  username: string | null;
  role: string | null;
  organization_id: string | null;
}

export interface AssignmentRow {
  id: string;
  request_id: string;
  handler_id: string;
  assigned_by: string;
  assigned_at: string;
  unassigned_at: string | null;
  is_active: boolean;
}

export interface EventRow {
  id: string;
  request_id: string;
  from_stage: string | null;
  to_stage: string;
  action: string;
  actor_id: string;
  actor_role: string;
  comments: string | null;
  payload: RequestWorkflowJson;
  created_at: string;
}

export interface OrganizationRow {
  id: string;
  name: string;
}

export interface RequestWorkflowDatabase {
  public: {
    Tables: {
      requests: Table<RequestRow & Record<string, unknown>>;
      profiles: Table<ProfileRow & Record<string, unknown>>;
      organizations: Table<OrganizationRow & Record<string, unknown>>;
      request_handler_assignments: Table<AssignmentRow & Record<string, unknown>>;
      request_workflow_events: Table<EventRow & Record<string, unknown>>;
    };
    Views: Record<string, never>;
    Functions: {
      create_agency_workflow_request: {
        Args: {
          p_request_id: string;
          p_actor_id: string;
          p_requesting_agency: string;
          p_title: string;
          p_description: string;
          p_category: string;
          p_priority: string;
          p_attachments: RequestWorkflowJson;
        };
        Returns: RequestRow;
      };
      transition_agency_request_workflow: {
        Args: {
          p_request_id: string;
          p_actor_id: string;
          p_action: string;
          p_comments: string | null;
          p_payload: RequestWorkflowJson;
          p_attachments: RequestWorkflowJson;
        };
        Returns: { request_id: string; from_stage: string; to_stage: string; status: string };
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
}

export function asRequestWorkflowClient(client: unknown) {
  return client as SupabaseClient<RequestWorkflowDatabase>;
}
