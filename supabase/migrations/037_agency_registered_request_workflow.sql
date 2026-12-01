ALTER TABLE public.requests
  ADD COLUMN IF NOT EXISTS lifecycle_stage TEXT,
  ADD COLUMN IF NOT EXISTS lifecycle_cycle INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS completion_cycle INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS registered_by UUID REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS registered_at TIMESTAMPTZ;

UPDATE public.requests
SET registered_by = created_by,
    registered_at = created_at
WHERE registered_by IS NULL;

CREATE TABLE IF NOT EXISTS public.request_handler_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.requests(id) ON DELETE CASCADE,
  handler_id UUID NOT NULL REFERENCES public.profiles(id),
  assigned_by UUID NOT NULL REFERENCES public.profiles(id),
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  unassigned_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_request_handler_assignments_active
  ON public.request_handler_assignments(request_id, handler_id)
  WHERE is_active;

CREATE TABLE IF NOT EXISTS public.request_workflow_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id UUID NOT NULL REFERENCES public.requests(id) ON DELETE CASCADE,
  from_stage TEXT,
  to_stage TEXT NOT NULL,
  action TEXT NOT NULL,
  actor_id UUID NOT NULL REFERENCES public.profiles(id),
  actor_role TEXT NOT NULL,
  comments TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_request_workflow_events_request_time
  ON public.request_workflow_events(request_id, created_at);

DROP POLICY IF EXISTS requests_insert_org_or_super ON public.requests;
DROP POLICY IF EXISTS requests_insert_agency_admin_only ON public.requests;
REVOKE INSERT ON public.requests FROM anon, authenticated;

ALTER TABLE public.request_handler_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_workflow_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.prevent_direct_request_workflow_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user NOT IN ('postgres', 'service_role')
     AND (OLD.lifecycle_stage IS NOT NULL OR NEW.lifecycle_stage IS NOT NULL) THEN
    RAISE EXCEPTION 'Use the authorized request workflow action';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS requests_workflow_transition_guard ON public.requests;
CREATE TRIGGER requests_workflow_transition_guard
  BEFORE UPDATE ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.prevent_direct_request_workflow_update();

DROP POLICY IF EXISTS request_handler_assignments_select ON public.request_handler_assignments;
CREATE POLICY request_handler_assignments_select
  ON public.request_handler_assignments FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'super_admin'
    OR handler_id = auth.uid()
  );

DROP POLICY IF EXISTS request_workflow_events_select ON public.request_workflow_events;
CREATE POLICY request_workflow_events_select
  ON public.request_workflow_events FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'super_admin'
    OR EXISTS (
      SELECT 1
      FROM public.requests r
      WHERE r.id = request_workflow_events.request_id
        AND (
          (
            r.organization_id = public.current_user_organization_id()
            AND public.current_user_role() IN (
              'agency_admin', 'assistant_director_operations', 'director_operations'
            )
          )
          OR EXISTS (
            SELECT 1
            FROM public.request_handler_assignments a
            WHERE a.request_id = r.id
              AND a.handler_id = auth.uid()
          )
        )
    )
  );

GRANT SELECT ON public.request_handler_assignments, public.request_workflow_events TO authenticated;
GRANT ALL ON public.request_handler_assignments, public.request_workflow_events TO service_role;

CREATE OR REPLACE FUNCTION public.prevent_request_workflow_event_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Request workflow history is immutable';
END;
$$;

DROP TRIGGER IF EXISTS request_workflow_events_immutable ON public.request_workflow_events;
CREATE TRIGGER request_workflow_events_immutable
  BEFORE UPDATE OR DELETE ON public.request_workflow_events
  FOR EACH ROW EXECUTE FUNCTION public.prevent_request_workflow_event_mutation();

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'request-evidence',
  'request-evidence',
  FALSE,
  10485760,
  ARRAY[
    'image/jpeg', 'image/png', 'image/webp',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
ON CONFLICT (id) DO UPDATE
SET public = FALSE,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.create_agency_workflow_request(
  p_request_id UUID,
  p_actor_id UUID,
  p_requesting_agency TEXT,
  p_title TEXT,
  p_description TEXT,
  p_category TEXT,
  p_priority TEXT,
  p_attachments JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role TEXT;
  actor_organization_id UUID;
  created_request public.requests%ROWTYPE;
BEGIN
  SELECT role, organization_id
  INTO actor_role, actor_organization_id
  FROM public.profiles
  WHERE id = p_actor_id;

  IF actor_role IS DISTINCT FROM 'agency_admin' OR actor_organization_id IS NULL THEN
    RAISE EXCEPTION 'Only an Agency Administrator can register a request';
  END IF;
  IF NULLIF(BTRIM(p_requesting_agency), '') IS NULL
     OR NULLIF(BTRIM(p_title), '') IS NULL
     OR NULLIF(BTRIM(p_description), '') IS NULL THEN
    RAISE EXCEPTION 'Requesting agency, title and description are required';
  END IF;
  IF p_category IS DISTINCT FROM 'maintenance_approval' THEN
    RAISE EXCEPTION 'Only maintenance and repair requests can be registered';
  END IF;
  IF p_priority NOT IN ('low', 'medium', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Invalid request priority';
  END IF;

  INSERT INTO public.requests (
    id, organization_id, title, description, type, priority, source_mda,
    created_by, registered_by, registered_at, status, workflow_stage, lifecycle_stage
  )
  VALUES (
    p_request_id, actor_organization_id, BTRIM(p_title), BTRIM(p_description),
    p_category::public.request_type, p_priority, BTRIM(p_requesting_agency),
    p_actor_id, p_actor_id, NOW(), 'pending', 'director_operations',
    'director_operations_review'
  )
  RETURNING * INTO created_request;

  INSERT INTO public.request_workflow_events (
    request_id, from_stage, to_stage, action, actor_id, actor_role, comments, payload
  )
  VALUES (
    p_request_id, NULL, 'director_operations_review', 'request_registered',
    p_actor_id, actor_role, 'Request registered by Agency Administrator',
    jsonb_build_object('requesting_agency', BTRIM(p_requesting_agency), 'attachments', COALESCE(p_attachments, '[]'::JSONB))
  );

  RETURN to_jsonb(created_request);
END;
$$;

CREATE OR REPLACE FUNCTION public.transition_agency_request_workflow(
  p_request_id UUID,
  p_actor_id UUID,
  p_action TEXT,
  p_comments TEXT DEFAULT NULL,
  p_payload JSONB DEFAULT '{}'::JSONB,
  p_attachments JSONB DEFAULT '[]'::JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor_role TEXT;
  actor_organization_id UUID;
  request_row public.requests%ROWTYPE;
  next_stage TEXT;
  next_legacy_stage TEXT;
  next_status public.request_status;
  handler_ids UUID[];
  handler_id UUID;
  active_handler_count INTEGER;
  submitted_handler_count INTEGER;
  event_payload JSONB;
BEGIN
  SELECT role, organization_id
  INTO actor_role, actor_organization_id
  FROM public.profiles
  WHERE id = p_actor_id;

  SELECT *
  INTO request_row
  FROM public.requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF request_row.id IS NULL OR request_row.lifecycle_stage IS NULL THEN
    RAISE EXCEPTION 'Workflow request not found';
  END IF;
  IF NULLIF(BTRIM(COALESCE(p_comments, '')), '') IS NULL
     AND p_action IN (
       'forward_to_assistant_director', 'forward_handler_feedback',
       'forward_to_agency_admin', 'return_for_clarification',
       'return_to_implementation'
     ) THEN
    RAISE EXCEPTION 'A workflow comment is required for this action';
  END IF;

  IF p_action = 'forward_to_assistant_director'
     AND actor_role = 'director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'director_operations_review' THEN
    next_stage := 'assistant_director_assignment';
  ELSIF p_action = 'assign_request_handlers'
     AND actor_role = 'assistant_director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'assistant_director_assignment' THEN
    SELECT ARRAY(
      SELECT DISTINCT value::UUID
      FROM jsonb_array_elements_text(COALESCE(p_payload->'handler_ids', '[]'::JSONB)) AS value
    ) INTO handler_ids;

    IF COALESCE(array_length(handler_ids, 1), 0) = 0 THEN
      RAISE EXCEPTION 'Assign at least one request handler';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM unnest(handler_ids) AS selected(id)
      LEFT JOIN public.profiles p ON p.id = selected.id
      WHERE p.id IS NULL
         OR p.organization_id IS DISTINCT FROM request_row.organization_id
         OR p.role NOT IN ('mechanical_request_handler', 'electrical_mechanical_handler')
    ) THEN
      RAISE EXCEPTION 'Every assignee must be a request handler in the requesting agency';
    END IF;

    UPDATE public.request_handler_assignments
    SET is_active = FALSE, unassigned_at = NOW()
    WHERE request_id = p_request_id AND is_active;

    FOREACH handler_id IN ARRAY handler_ids LOOP
      INSERT INTO public.request_handler_assignments (
        request_id, handler_id, assigned_by
      ) VALUES (p_request_id, handler_id, p_actor_id);
    END LOOP;

    next_stage := 'handler_investigation';
  ELSIF p_action = 'submit_handler_findings'
     AND actor_role IN ('mechanical_request_handler', 'electrical_mechanical_handler')
     AND request_row.lifecycle_stage = 'handler_investigation' THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.request_handler_assignments a
      WHERE a.request_id = p_request_id
        AND a.handler_id = p_actor_id
        AND a.is_active
    ) THEN
      RAISE EXCEPTION 'You are not assigned to this request';
    END IF;
    IF NULLIF(BTRIM(COALESCE(p_payload->>'findings', '')), '') IS NULL
       OR NULLIF(BTRIM(COALESCE(p_payload->>'recommendations', '')), '') IS NULL THEN
      RAISE EXCEPTION 'Findings and recommendations are required';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.request_workflow_events e
      WHERE e.request_id = p_request_id
        AND e.actor_id = p_actor_id
        AND e.action = 'submit_handler_findings'
        AND e.payload->>'cycle' = request_row.lifecycle_cycle::TEXT
    ) THEN
      RAISE EXCEPTION 'You have already submitted findings for this review cycle';
    END IF;
    SELECT COUNT(*) INTO active_handler_count
    FROM public.request_handler_assignments
    WHERE request_id = p_request_id AND is_active;
    SELECT COUNT(*) INTO submitted_handler_count
    FROM public.request_workflow_events e
    WHERE e.request_id = p_request_id
      AND e.action = 'submit_handler_findings'
      AND e.payload->>'cycle' = request_row.lifecycle_cycle::TEXT;
    next_stage := CASE
      WHEN submitted_handler_count + 1 >= active_handler_count THEN 'assistant_director_feedback_review'
      ELSE 'handler_investigation'
    END;
    event_payload := COALESCE(p_payload, '{}'::JSONB) ||
      jsonb_build_object('cycle', request_row.lifecycle_cycle);
  ELSIF p_action = 'forward_handler_feedback'
     AND actor_role = 'assistant_director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'assistant_director_feedback_review' THEN
    next_stage := 'director_feedback_review';
  ELSIF p_action = 'forward_to_agency_admin'
     AND actor_role = 'director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'director_feedback_review' THEN
    next_stage := 'agency_admin_final_review';
  ELSIF p_action = 'approve_recommendation'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_final_review' THEN
    next_stage := 'implementation';
  ELSIF p_action = 'return_for_clarification'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_final_review' THEN
    next_stage := 'handler_investigation';
  ELSIF p_action = 'submit_completion_evidence'
     AND actor_role IN ('mechanical_request_handler', 'electrical_mechanical_handler')
     AND request_row.lifecycle_stage IN ('implementation', 'handler_completion_evidence') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.request_handler_assignments a
      WHERE a.request_id = p_request_id
        AND a.handler_id = p_actor_id
        AND a.is_active
    ) THEN
      RAISE EXCEPTION 'You are not assigned to this request';
    END IF;
    IF NULLIF(BTRIM(COALESCE(p_payload->>'completion_summary', '')), '') IS NULL THEN
      RAISE EXCEPTION 'A completion summary is required';
    END IF;
    IF EXISTS (
      SELECT 1
      FROM public.request_workflow_events e
      WHERE e.request_id = p_request_id
        AND e.actor_id = p_actor_id
        AND e.action = 'submit_completion_evidence'
        AND e.payload->>'cycle' = request_row.completion_cycle::TEXT
    ) THEN
      RAISE EXCEPTION 'You have already submitted completion evidence for this work cycle';
    END IF;
    SELECT COUNT(*) INTO active_handler_count
    FROM public.request_handler_assignments
    WHERE request_id = p_request_id AND is_active;
    SELECT COUNT(*) INTO submitted_handler_count
    FROM public.request_workflow_events e
    WHERE e.request_id = p_request_id
      AND e.action = 'submit_completion_evidence'
      AND e.payload->>'cycle' = request_row.completion_cycle::TEXT;
    next_stage := CASE
      WHEN submitted_handler_count + 1 >= active_handler_count THEN 'agency_admin_completion_confirmation'
      ELSE 'handler_completion_evidence'
    END;
    event_payload := COALESCE(p_payload, '{}'::JSONB) ||
      jsonb_build_object('cycle', request_row.completion_cycle);
  ELSIF p_action = 'confirm_completion'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_completion_confirmation' THEN
    next_stage := 'completed';
  ELSIF p_action = 'return_to_implementation'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_completion_confirmation' THEN
    next_stage := 'implementation';
  ELSE
    RAISE EXCEPTION 'Action is not permitted for this role or workflow stage';
  END IF;

  next_legacy_stage := CASE next_stage
    WHEN 'director_operations_review' THEN 'director_operations'
    WHEN 'assistant_director_assignment' THEN 'assistant_director_operations'
    WHEN 'assistant_director_feedback_review' THEN 'assistant_director_operations'
    WHEN 'director_feedback_review' THEN 'director_operations'
    WHEN 'agency_admin_final_review' THEN 'agency_admin'
    WHEN 'agency_admin_completion_confirmation' THEN 'agency_admin'
    WHEN 'completed' THEN 'agency_admin'
    ELSE 'mechanical'
  END;

  next_status := CASE
    WHEN next_stage = 'completed' THEN 'completed'::public.request_status
    WHEN next_stage IN ('handler_investigation', 'implementation', 'handler_completion_evidence') THEN 'in_operation'::public.request_status
    WHEN next_stage = 'director_operations_review' THEN 'pending'::public.request_status
    ELSE 'escalated'::public.request_status
  END;

  UPDATE public.requests
  SET lifecycle_stage = next_stage,
      workflow_stage = next_legacy_stage,
      status = next_status,
      lifecycle_cycle = lifecycle_cycle + CASE WHEN p_action = 'return_for_clarification' THEN 1 ELSE 0 END,
      completion_cycle = completion_cycle + CASE WHEN p_action = 'return_to_implementation' THEN 1 ELSE 0 END,
      updated_at = NOW()
  WHERE id = p_request_id;

  INSERT INTO public.request_workflow_events (
    request_id, from_stage, to_stage, action, actor_id, actor_role, comments, payload
  )
  VALUES (
    p_request_id, request_row.lifecycle_stage, next_stage, p_action,
    p_actor_id, actor_role, NULLIF(BTRIM(COALESCE(p_comments, '')), ''),
    COALESCE(event_payload, COALESCE(p_payload, '{}'::JSONB)) ||
      jsonb_build_object('attachments', COALESCE(p_attachments, '[]'::JSONB))
  );

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'from_stage', request_row.lifecycle_stage,
    'to_stage', next_stage,
    'status', next_status
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_agency_workflow_request(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.transition_agency_request_workflow(UUID, UUID, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_agency_workflow_request(UUID, UUID, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.transition_agency_request_workflow(UUID, UUID, TEXT, TEXT, JSONB, JSONB) TO service_role;

DROP POLICY IF EXISTS requests_select_assigned_handler ON public.requests;
CREATE POLICY requests_select_assigned_handler
  ON public.requests FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.request_handler_assignments a
      WHERE a.request_id = requests.id
        AND a.handler_id = auth.uid()
    )
  );
