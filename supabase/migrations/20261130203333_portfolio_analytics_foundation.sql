/*
# Portfolio analytics foundation: permissions, settings, strategies, allocations, groupings, audit log

Plain English: sets up the base layer of the portfolio analytics engine. The tenant owner/admin decides
who may use analytics and what they may do (per fund or for all funds). Each fund gets analytics
settings (AUD base, July-June year, FIFO, 25% borrowing limit, 5% concentration limit, four-eyes off),
five default strategies, a way to split each holding's quantity across strategies, and tags for asset
class / risk level / investment type. Every change is written automatically to an append-only audit log.

1. New Tables
- `analytics_permissions` - who may do what. Columns: tenant_id, user_id (auth user), fund_id (null = all funds),
  permission (view_analytics, edit_allocations, approve_data_fixes, edit_rules, approve_rules_limits,
  approve_exceptions, run_stress_tests, export_reports, use_ai), granted_by, granted_at.
- `analytics_settings` - one row per fund: base_currency, fiscal_year_start_month, lot_method (FIFO/FILO/SPECIFIC),
  borrowing_limit_pct, concentration_limit_pct, four_eyes, benchmark_symbol, updated_by, updated_at.
- `analytics_strategies` - strategies per fund: name, description, target_weight_pct, is_default, sort_order, status.
- `holding_strategy_allocations` - quantity of a holding (symbol) allocated to a strategy, optional unit_cost.
- `holding_groupings` - per fund+symbol: asset_class, risk_level (Low/Medium/High/Unrated), investment_type
  (Distressed/Mispriced Value/Net Net/Other).
- `analytics_audit_log` - append-only change history (actor, action, entity, before, after).

2. Functions
- `has_analytics_permission(tenant, fund, permission)` - true for tenant owner/admin, or for a member of
  the tenant holding the permission for that fund or for all funds. SECURITY DEFINER; executable by authenticated only.
- `analytics_is_tenant_member(tenant, user)` - whether a user belongs to the tenant (staff or tenant user).
- `ensure_fund_analytics(fund)` - creates default settings and the five default strategies for a fund if missing.
  Requires view_analytics. SECURITY DEFINER; executable by authenticated only.
- `analytics_audit()` / `analytics_touch()` - trigger functions (audit trail, updated_at/updated_by). Not callable by clients.

3. Security
- RLS enabled on all tables; separate SELECT/INSERT/UPDATE/DELETE policies, all TO authenticated.
- Permissions: only owner/admin can grant/change/revoke; users can see their own grants. Grantee must belong to the tenant.
- Settings: readable with view_analytics; writable by owner/admin only.
- Strategies, allocations, groupings: readable with view_analytics; writable with edit_allocations.
- Audit log: readable with view_analytics; no client write grants (rows only come from triggers).
- Every write checks the fund belongs to the same tenant. Updates are column-restricted.

4. Important notes
1. Allocations reference strategies through (strategy_id, fund_id) so a holding can never be allocated to another fund's strategy.
2. Quantities use exact decimals (numeric) - no floating point.
3. Existing active funds are seeded with defaults by fund, not by hard-coded ids.
*/

CREATE TABLE IF NOT EXISTS analytics_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  fund_id uuid REFERENCES funds(id) ON DELETE CASCADE,
  permission text NOT NULL CHECK (permission IN ('view_analytics','edit_allocations','approve_data_fixes','edit_rules','approve_rules_limits','approve_exceptions','run_stress_tests','export_reports','use_ai')),
  granted_by uuid DEFAULT auth.uid(),
  granted_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS analytics_permissions_unique ON analytics_permissions (tenant_id, user_id, COALESCE(fund_id, '00000000-0000-0000-0000-000000000000'::uuid), permission);
CREATE INDEX IF NOT EXISTS analytics_permissions_user_idx ON analytics_permissions (user_id, tenant_id);
CREATE INDEX IF NOT EXISTS analytics_permissions_fund_idx ON analytics_permissions (fund_id);

CREATE TABLE IF NOT EXISTS analytics_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL UNIQUE REFERENCES funds(id) ON DELETE CASCADE,
  base_currency text NOT NULL DEFAULT 'AUD' CHECK (base_currency ~ '^[A-Z]{3}$'),
  fiscal_year_start_month smallint NOT NULL DEFAULT 7 CHECK (fiscal_year_start_month BETWEEN 1 AND 12),
  lot_method text NOT NULL DEFAULT 'FIFO' CHECK (lot_method IN ('FIFO','FILO','SPECIFIC')),
  borrowing_limit_pct numeric(9,4) NOT NULL DEFAULT 25 CHECK (borrowing_limit_pct > 0 AND borrowing_limit_pct <= 100),
  concentration_limit_pct numeric(9,4) NOT NULL DEFAULT 5 CHECK (concentration_limit_pct > 0 AND concentration_limit_pct <= 100),
  four_eyes boolean NOT NULL DEFAULT false,
  benchmark_symbol text CHECK (benchmark_symbol IS NULL OR length(benchmark_symbol) <= 32),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_settings_tenant_idx ON analytics_settings (tenant_id);

CREATE TABLE IF NOT EXISTS analytics_strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 80),
  description text CHECK (description IS NULL OR length(description) <= 500),
  target_weight_pct numeric(9,4) CHECK (target_weight_pct IS NULL OR (target_weight_pct >= 0 AND target_weight_pct <= 100)),
  is_default boolean NOT NULL DEFAULT false,
  sort_order int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','archived')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, name),
  UNIQUE (id, fund_id)
);
CREATE INDEX IF NOT EXISTS analytics_strategies_tenant_idx ON analytics_strategies (tenant_id);

CREATE TABLE IF NOT EXISTS holding_strategy_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  symbol text NOT NULL CHECK (length(trim(symbol)) BETWEEN 1 AND 64),
  strategy_id uuid NOT NULL,
  quantity numeric(28,10) NOT NULL CHECK (quantity >= 0),
  unit_cost numeric(28,10) CHECK (unit_cost IS NULL OR unit_cost >= 0),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, symbol, strategy_id),
  FOREIGN KEY (strategy_id, fund_id) REFERENCES analytics_strategies (id, fund_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS holding_strategy_allocations_tenant_idx ON holding_strategy_allocations (tenant_id);
CREATE INDEX IF NOT EXISTS holding_strategy_allocations_strategy_idx ON holding_strategy_allocations (strategy_id);

CREATE TABLE IF NOT EXISTS holding_groupings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  symbol text NOT NULL CHECK (length(trim(symbol)) BETWEEN 1 AND 64),
  asset_class text CHECK (asset_class IS NULL OR length(asset_class) <= 60),
  risk_level text NOT NULL DEFAULT 'Unrated' CHECK (risk_level IN ('Low','Medium','High','Unrated')),
  investment_type text CHECK (investment_type IS NULL OR investment_type IN ('Distressed','Mispriced Value','Net Net','Other')),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, symbol)
);
CREATE INDEX IF NOT EXISTS holding_groupings_tenant_idx ON holding_groupings (tenant_id);

CREATE TABLE IF NOT EXISTS analytics_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid REFERENCES funds(id) ON DELETE SET NULL,
  actor uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id uuid,
  before jsonb,
  after jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_audit_log_tenant_idx ON analytics_audit_log (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_audit_log_fund_idx ON analytics_audit_log (fund_id, created_at DESC);

CREATE OR REPLACE FUNCTION has_analytics_permission(p_tenant uuid, p_fund uuid, p_perm text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.user_is_tenant_admin(auth.uid(), p_tenant)
    OR (
      (EXISTS (SELECT 1 FROM public.staff_accounts s WHERE s.auth_user_id = auth.uid() AND s.tenant_id = p_tenant AND s.status = 'active')
        OR EXISTS (SELECT 1 FROM public.tenant_users tu WHERE tu.user_id = auth.uid() AND tu.tenant_id = p_tenant))
      AND EXISTS (
        SELECT 1 FROM public.analytics_permissions ap
        WHERE ap.tenant_id = p_tenant AND ap.user_id = auth.uid() AND ap.permission = p_perm
          AND (ap.fund_id IS NULL OR ap.fund_id = p_fund)
      )
    );
$$;
REVOKE EXECUTE ON FUNCTION has_analytics_permission(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION has_analytics_permission(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_is_tenant_member(p_tenant uuid, p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT EXISTS (SELECT 1 FROM public.staff_accounts s WHERE s.auth_user_id = p_user AND s.tenant_id = p_tenant)
      OR EXISTS (SELECT 1 FROM public.tenant_users tu WHERE tu.user_id = p_user AND tu.tenant_id = p_tenant);
$$;
REVOKE EXECUTE ON FUNCTION analytics_is_tenant_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_is_tenant_member(uuid, uuid) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_touch() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := auth.uid();
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_touch() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION analytics_audit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN r := to_jsonb(OLD); ELSE r := to_jsonb(NEW); END IF;
  INSERT INTO public.analytics_audit_log (tenant_id, fund_id, actor, action, entity, entity_id, before, after)
  VALUES (
    (r->>'tenant_id')::uuid,
    NULLIF(r->>'fund_id', '')::uuid,
    auth.uid(),
    lower(TG_OP),
    TG_TABLE_NAME,
    (r->>'id')::uuid,
    CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN to_jsonb(OLD) END,
    CASE WHEN TG_OP IN ('INSERT','UPDATE') THEN to_jsonb(NEW) END
  );
  RETURN NULL;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_audit() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS analytics_settings_touch ON analytics_settings;
CREATE TRIGGER analytics_settings_touch BEFORE UPDATE ON analytics_settings FOR EACH ROW EXECUTE FUNCTION analytics_touch();
DROP TRIGGER IF EXISTS analytics_strategies_touch ON analytics_strategies;
CREATE TRIGGER analytics_strategies_touch BEFORE UPDATE ON analytics_strategies FOR EACH ROW EXECUTE FUNCTION analytics_touch();
DROP TRIGGER IF EXISTS holding_strategy_allocations_touch ON holding_strategy_allocations;
CREATE TRIGGER holding_strategy_allocations_touch BEFORE UPDATE ON holding_strategy_allocations FOR EACH ROW EXECUTE FUNCTION analytics_touch();
DROP TRIGGER IF EXISTS holding_groupings_touch ON holding_groupings;
CREATE TRIGGER holding_groupings_touch BEFORE UPDATE ON holding_groupings FOR EACH ROW EXECUTE FUNCTION analytics_touch();

DROP TRIGGER IF EXISTS analytics_permissions_audit ON analytics_permissions;
CREATE TRIGGER analytics_permissions_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_permissions FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS analytics_settings_audit ON analytics_settings;
CREATE TRIGGER analytics_settings_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_settings FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS analytics_strategies_audit ON analytics_strategies;
CREATE TRIGGER analytics_strategies_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_strategies FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS holding_strategy_allocations_audit ON holding_strategy_allocations;
CREATE TRIGGER holding_strategy_allocations_audit AFTER INSERT OR UPDATE OR DELETE ON holding_strategy_allocations FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS holding_groupings_audit ON holding_groupings;
CREATE TRIGGER holding_groupings_audit AFTER INSERT OR UPDATE OR DELETE ON holding_groupings FOR EACH ROW EXECUTE FUNCTION analytics_audit();

CREATE OR REPLACE FUNCTION ensure_fund_analytics(p_fund uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_tenant uuid;
BEGIN
  SELECT tenant_id INTO v_tenant FROM public.funds WHERE id = p_fund;
  IF v_tenant IS NULL OR NOT public.has_analytics_permission(v_tenant, p_fund, 'view_analytics') THEN
    RAISE EXCEPTION 'not allowed' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.analytics_settings (tenant_id, fund_id) VALUES (v_tenant, p_fund) ON CONFLICT (fund_id) DO NOTHING;
  IF NOT EXISTS (SELECT 1 FROM public.analytics_strategies WHERE fund_id = p_fund) THEN
    INSERT INTO public.analytics_strategies (tenant_id, fund_id, name, is_default, sort_order)
    VALUES (v_tenant, p_fund, 'Opportunistic', true, 1),
           (v_tenant, p_fund, 'Quant – Value', true, 2),
           (v_tenant, p_fund, 'High Conviction', true, 3),
           (v_tenant, p_fund, 'High Liquidity', true, 4),
           (v_tenant, p_fund, 'Moonshot', true, 5)
    ON CONFLICT (fund_id, name) DO NOTHING;
  END IF;
END $$;
REVOKE EXECUTE ON FUNCTION ensure_fund_analytics(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION ensure_fund_analytics(uuid) TO authenticated;

ALTER TABLE analytics_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_strategies ENABLE ROW LEVEL SECURITY;
ALTER TABLE holding_strategy_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE holding_groupings ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_audit_log ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON analytics_permissions TO authenticated;
GRANT UPDATE (fund_id, permission) ON analytics_permissions TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_settings TO authenticated;
GRANT UPDATE (base_currency, fiscal_year_start_month, lot_method, borrowing_limit_pct, concentration_limit_pct, four_eyes, benchmark_symbol) ON analytics_settings TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_strategies TO authenticated;
GRANT UPDATE (name, description, target_weight_pct, sort_order, status) ON analytics_strategies TO authenticated;
GRANT SELECT, INSERT, DELETE ON holding_strategy_allocations TO authenticated;
GRANT UPDATE (quantity, unit_cost) ON holding_strategy_allocations TO authenticated;
GRANT SELECT, INSERT, DELETE ON holding_groupings TO authenticated;
GRANT UPDATE (asset_class, risk_level, investment_type) ON holding_groupings TO authenticated;
GRANT SELECT ON analytics_audit_log TO authenticated;

DROP POLICY IF EXISTS "Admins or grantee can view analytics permissions" ON analytics_permissions;
CREATE POLICY "Admins or grantee can view analytics permissions" ON analytics_permissions FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()) OR user_is_tenant_admin((SELECT auth.uid()), tenant_id));

DROP POLICY IF EXISTS "Admins can grant analytics permissions" ON analytics_permissions;
CREATE POLICY "Admins can grant analytics permissions" ON analytics_permissions FOR INSERT TO authenticated
WITH CHECK (
  user_is_tenant_admin((SELECT auth.uid()), tenant_id)
  AND analytics_is_tenant_member(tenant_id, user_id)
  AND granted_by = (SELECT auth.uid())
  AND (fund_id IS NULL OR EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_permissions.tenant_id))
);

DROP POLICY IF EXISTS "Admins can change analytics permissions" ON analytics_permissions;
CREATE POLICY "Admins can change analytics permissions" ON analytics_permissions FOR UPDATE TO authenticated
USING (user_is_tenant_admin((SELECT auth.uid()), tenant_id))
WITH CHECK (
  user_is_tenant_admin((SELECT auth.uid()), tenant_id)
  AND (fund_id IS NULL OR EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_permissions.tenant_id))
);

DROP POLICY IF EXISTS "Admins can revoke analytics permissions" ON analytics_permissions;
CREATE POLICY "Admins can revoke analytics permissions" ON analytics_permissions FOR DELETE TO authenticated
USING (user_is_tenant_admin((SELECT auth.uid()), tenant_id));

DROP POLICY IF EXISTS "Analytics viewers can read settings" ON analytics_settings;
CREATE POLICY "Analytics viewers can read settings" ON analytics_settings FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Admins can create settings" ON analytics_settings;
CREATE POLICY "Admins can create settings" ON analytics_settings FOR INSERT TO authenticated
WITH CHECK (user_is_tenant_admin((SELECT auth.uid()), tenant_id)
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_settings.tenant_id));

DROP POLICY IF EXISTS "Admins can update settings" ON analytics_settings;
CREATE POLICY "Admins can update settings" ON analytics_settings FOR UPDATE TO authenticated
USING (user_is_tenant_admin((SELECT auth.uid()), tenant_id))
WITH CHECK (user_is_tenant_admin((SELECT auth.uid()), tenant_id));

DROP POLICY IF EXISTS "Admins can delete settings" ON analytics_settings;
CREATE POLICY "Admins can delete settings" ON analytics_settings FOR DELETE TO authenticated
USING (user_is_tenant_admin((SELECT auth.uid()), tenant_id));

DROP POLICY IF EXISTS "Analytics viewers can read strategies" ON analytics_strategies;
CREATE POLICY "Analytics viewers can read strategies" ON analytics_strategies FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Allocation editors can add strategies" ON analytics_strategies;
CREATE POLICY "Allocation editors can add strategies" ON analytics_strategies FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations')
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_strategies.tenant_id));

DROP POLICY IF EXISTS "Allocation editors can update strategies" ON analytics_strategies;
CREATE POLICY "Allocation editors can update strategies" ON analytics_strategies FOR UPDATE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'))
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Allocation editors can delete strategies" ON analytics_strategies;
CREATE POLICY "Allocation editors can delete strategies" ON analytics_strategies FOR DELETE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Analytics viewers can read allocations" ON holding_strategy_allocations;
CREATE POLICY "Analytics viewers can read allocations" ON holding_strategy_allocations FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Allocation editors can add allocations" ON holding_strategy_allocations;
CREATE POLICY "Allocation editors can add allocations" ON holding_strategy_allocations FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations')
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = holding_strategy_allocations.tenant_id));

DROP POLICY IF EXISTS "Allocation editors can update allocations" ON holding_strategy_allocations;
CREATE POLICY "Allocation editors can update allocations" ON holding_strategy_allocations FOR UPDATE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'))
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Allocation editors can delete allocations" ON holding_strategy_allocations;
CREATE POLICY "Allocation editors can delete allocations" ON holding_strategy_allocations FOR DELETE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Analytics viewers can read groupings" ON holding_groupings;
CREATE POLICY "Analytics viewers can read groupings" ON holding_groupings FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Allocation editors can add groupings" ON holding_groupings;
CREATE POLICY "Allocation editors can add groupings" ON holding_groupings FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations')
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = holding_groupings.tenant_id));

DROP POLICY IF EXISTS "Allocation editors can update groupings" ON holding_groupings;
CREATE POLICY "Allocation editors can update groupings" ON holding_groupings FOR UPDATE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'))
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Allocation editors can delete groupings" ON holding_groupings;
CREATE POLICY "Allocation editors can delete groupings" ON holding_groupings FOR DELETE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Analytics viewers can read audit log" ON analytics_audit_log;
CREATE POLICY "Analytics viewers can read audit log" ON analytics_audit_log FOR SELECT TO authenticated
USING (CASE WHEN fund_id IS NULL THEN user_is_tenant_admin((SELECT auth.uid()), tenant_id)
            ELSE has_analytics_permission(tenant_id, fund_id, 'view_analytics') END);

INSERT INTO analytics_settings (tenant_id, fund_id)
SELECT f.tenant_id, f.id FROM funds f WHERE f.status = 'active' AND f.tenant_id IS NOT NULL
ON CONFLICT (fund_id) DO NOTHING;

INSERT INTO analytics_strategies (tenant_id, fund_id, name, is_default, sort_order)
SELECT f.tenant_id, f.id, s.name, true, s.ord
FROM funds f
CROSS JOIN (VALUES ('Opportunistic',1),('Quant – Value',2),('High Conviction',3),('High Liquidity',4),('Moonshot',5)) AS s(name, ord)
WHERE f.status = 'active' AND f.tenant_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM analytics_strategies x WHERE x.fund_id = f.id)
ON CONFLICT (fund_id, name) DO NOTHING;
