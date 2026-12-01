DROP POLICY IF EXISTS request_handler_assignments_select
  ON public.request_handler_assignments;

CREATE POLICY request_handler_assignments_select
  ON public.request_handler_assignments FOR SELECT TO authenticated
  USING (
    public.current_user_role() = 'super_admin'
    OR handler_id = auth.uid()
  );
