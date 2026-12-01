CREATE OR REPLACE FUNCTION public.enforce_maintenance_request_workflow_category()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.lifecycle_stage IS NOT NULL
     AND NEW.type IS DISTINCT FROM 'maintenance_approval'::public.request_type THEN
    RAISE EXCEPTION 'Only maintenance and repair requests can use the registered request workflow';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS requests_workflow_category_guard ON public.requests;
CREATE TRIGGER requests_workflow_category_guard
  BEFORE INSERT OR UPDATE ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.enforce_maintenance_request_workflow_category();
