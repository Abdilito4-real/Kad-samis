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
       'authorize_implementation', 'assign_implementation_handlers',
       'forward_completion_feedback', 'forward_completion_to_agency_admin',
       'return_to_implementation'
     ) THEN
    RAISE EXCEPTION 'A workflow comment is required for this action';
  END IF;

  IF p_action = 'forward_to_assistant_director'
     AND actor_role = 'director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'director_operations_review' THEN
    next_stage := 'assistant_director_assignment';
  ELSIF p_action IN ('assign_request_handlers', 'assign_implementation_handlers')
     AND actor_role = 'assistant_director_operations'
     AND actor_organization_id = request_row.organization_id
     AND (
       (p_action = 'assign_request_handlers' AND request_row.lifecycle_stage = 'assistant_director_assignment')
       OR (
         p_action = 'assign_implementation_handlers'
         AND request_row.lifecycle_stage = 'assistant_director_implementation_coordination'
       )
     ) THEN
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

    event_payload := COALESCE(p_payload, '{}'::JSONB);
    next_stage := CASE
      WHEN p_action = 'assign_request_handlers' THEN 'handler_investigation'
      ELSE 'implementation'
    END;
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
    next_stage := 'director_operations_implementation_authorization';
  ELSIF p_action = 'return_for_clarification'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_final_review' THEN
    next_stage := 'handler_investigation';
  ELSIF p_action = 'authorize_implementation'
     AND actor_role = 'director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'director_operations_implementation_authorization' THEN
    next_stage := 'assistant_director_implementation_coordination';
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
      WHEN submitted_handler_count + 1 >= active_handler_count THEN 'director_operations_completion_review'
      ELSE 'implementation'
    END;
    event_payload := COALESCE(p_payload, '{}'::JSONB) ||
      jsonb_build_object('cycle', request_row.completion_cycle);
  ELSIF p_action = 'forward_completion_feedback'
     AND actor_role = 'director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'director_operations_completion_review' THEN
    next_stage := 'assistant_director_completion_review';
  ELSIF p_action = 'forward_completion_to_agency_admin'
     AND actor_role = 'assistant_director_operations'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'assistant_director_completion_review' THEN
    next_stage := 'agency_admin_completion_confirmation';
  ELSIF p_action = 'confirm_completion'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_completion_confirmation' THEN
    next_stage := 'completed';
  ELSIF p_action = 'return_to_implementation'
     AND actor_role = 'agency_admin'
     AND actor_organization_id = request_row.organization_id
     AND request_row.lifecycle_stage = 'agency_admin_completion_confirmation' THEN
    next_stage := 'director_operations_implementation_authorization';
  ELSE
    RAISE EXCEPTION 'Action is not permitted for this role or workflow stage';
  END IF;

  next_legacy_stage := CASE next_stage
    WHEN 'director_operations_review' THEN 'director_operations'
    WHEN 'director_feedback_review' THEN 'director_operations'
    WHEN 'director_operations_implementation_authorization' THEN 'director_operations'
    WHEN 'director_operations_completion_review' THEN 'director_operations'
    WHEN 'assistant_director_assignment' THEN 'assistant_director_operations'
    WHEN 'assistant_director_feedback_review' THEN 'assistant_director_operations'
    WHEN 'assistant_director_implementation_coordination' THEN 'assistant_director_operations'
    WHEN 'assistant_director_completion_review' THEN 'assistant_director_operations'
    WHEN 'agency_admin_final_review' THEN 'agency_admin'
    WHEN 'agency_admin_completion_confirmation' THEN 'agency_admin'
    WHEN 'completed' THEN 'agency_admin'
    ELSE 'mechanical'
  END;

  next_status := CASE
    WHEN next_stage = 'completed' THEN 'completed'::public.request_status
    WHEN next_stage = 'director_operations_review' THEN 'pending'::public.request_status
    WHEN next_stage IN (
      'director_operations_implementation_authorization',
      'assistant_director_implementation_coordination'
    ) THEN 'approved'::public.request_status
    WHEN next_stage IN (
      'handler_investigation', 'implementation',
      'director_operations_completion_review',
      'assistant_director_completion_review',
      'agency_admin_completion_confirmation'
    ) THEN 'in_operation'::public.request_status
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

REVOKE ALL ON FUNCTION public.transition_agency_request_workflow(UUID, UUID, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_agency_request_workflow(UUID, UUID, TEXT, TEXT, JSONB, JSONB) TO service_role;
