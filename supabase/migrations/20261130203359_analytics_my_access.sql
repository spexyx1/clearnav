/*
# Analytics: current user's effective permissions

1. New Functions
- `my_analytics_access(p_tenant, p_fund)` returns jsonb { is_admin: boolean, permissions: text[] }:
  the effective analytics permissions of the signed-in user for one fund (owner/admin get all of them).

2. Security
- SECURITY DEFINER, only reports on the caller (auth.uid()); EXECUTE revoked from PUBLIC/anon, granted to authenticated.
*/

CREATE OR REPLACE FUNCTION my_analytics_access(p_tenant uuid, p_fund uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT jsonb_build_object(
    'is_admin', public.user_is_tenant_admin(auth.uid(), p_tenant),
    'permissions', COALESCE((
      SELECT jsonb_agg(p) FROM unnest(ARRAY['view_analytics','edit_allocations','approve_data_fixes','edit_rules','approve_rules_limits','approve_exceptions','run_stress_tests','export_reports','use_ai']) AS p
      WHERE public.has_analytics_permission(p_tenant, p_fund, p)
    ), '[]'::jsonb)
  );
$$;
REVOKE EXECUTE ON FUNCTION my_analytics_access(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION my_analytics_access(uuid, uuid) TO authenticated;
