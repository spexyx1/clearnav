/*
# Tighten analytics membership check

1. Modified Functions
- `analytics_is_tenant_member(p_tenant, p_user)` now only answers for callers who are owner/admin of that tenant
  (returns false otherwise), so signed-in users cannot probe other tenants' membership.

2. Security
- EXECUTE stays revoked from PUBLIC/anon; granted to authenticated (used inside the permission-grant policy).
*/

CREATE OR REPLACE FUNCTION analytics_is_tenant_member(p_tenant uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.user_is_tenant_admin(auth.uid(), p_tenant) AND (
    EXISTS (SELECT 1 FROM public.staff_accounts s WHERE s.auth_user_id = p_user AND s.tenant_id = p_tenant)
    OR EXISTS (SELECT 1 FROM public.tenant_users tu WHERE tu.user_id = p_user AND tu.tenant_id = p_tenant));
$$;
REVOKE EXECUTE ON FUNCTION analytics_is_tenant_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_is_tenant_member(uuid, uuid) TO authenticated;
