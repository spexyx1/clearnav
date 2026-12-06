/*
# Fund mandate guidelines: borrowing measure, early warning, new guideline types

1. Modified tables
- `analytics_settings`
  - `borrowing_measure` (text, 'both' | 'nlv' | 'aum', default 'both'): which borrowing measure the fund's
    borrowing limit applies to (net value, total assets, or both).
  - `warn_at_pct` (numeric, default 80): a reading at or beyond this share of a limit shows as "Approaching".
- `analytics_rules`
  - `warn_at_pct` (numeric, nullable): per-guideline early-warning level. Null means "use the fund default".

2. Validation
- `analytics_valid_conditions` now also accepts:
  - `group.weight_pct` with a 4th key `group` in ('asset_class','risk_level','investment_type'),
    checked for every group of that kind (for example every risk level).
  - `fund.holdings_count` (number of distinct holdings).
  - `fund.option_delta_pct` (option delta exposure as % of fund value).
- `analytics_propose_rule` gains an optional `p_warn_at_pct` (50 to 99, or null).

3. Security
- No new tables. Settings changes still go through the existing admin-only settings path.
- The new propose function keeps the same permission checks; EXECUTE revoked from PUBLIC and anon.
*/

ALTER TABLE analytics_settings ADD COLUMN IF NOT EXISTS borrowing_measure text NOT NULL DEFAULT 'both';
ALTER TABLE analytics_settings ADD COLUMN IF NOT EXISTS warn_at_pct numeric NOT NULL DEFAULT 80;
ALTER TABLE analytics_rules ADD COLUMN IF NOT EXISTS warn_at_pct numeric;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analytics_settings_borrowing_measure_check') THEN
    ALTER TABLE analytics_settings ADD CONSTRAINT analytics_settings_borrowing_measure_check CHECK (borrowing_measure IN ('both', 'nlv', 'aum'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analytics_settings_warn_at_pct_check') THEN
    ALTER TABLE analytics_settings ADD CONSTRAINT analytics_settings_warn_at_pct_check CHECK (warn_at_pct BETWEEN 50 AND 99);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analytics_rules_warn_at_pct_check') THEN
    ALTER TABLE analytics_rules ADD CONSTRAINT analytics_rules_warn_at_pct_check CHECK (warn_at_pct IS NULL OR warn_at_pct BETWEEN 50 AND 99);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION analytics_valid_conditions(p jsonb)
RETURNS boolean
LANGUAGE plpgsql IMMUTABLE
SET search_path = public
AS $$
DECLARE
  c jsonb;
  m text;
  v numeric;
  keys integer;
  has_holding boolean := false;
  has_strategy boolean := false;
  has_group boolean := false;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 5 THEN RETURN false; END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(p) LOOP
    IF jsonb_typeof(c) <> 'object' OR jsonb_typeof(c->'value') <> 'number' THEN RETURN false; END IF;
    m := c->>'metric';
    IF m NOT IN ('fund.loan_to_nlv_pct', 'fund.loan_to_aum_pct', 'fund.gross_exposure_pct', 'fund.net_exposure_pct',
      'fund.cash_pct', 'fund.unclassified_pct', 'fund.unallocated_pct', 'fund.holdings_count', 'fund.option_delta_pct',
      'holding.weight_pct', 'holding.has_stop', 'holding.hedge_cover_pct',
      'strategy.weight_pct', 'strategy.drift_pct', 'group.weight_pct') THEN RETURN false; END IF;
    IF (c->>'op') NOT IN ('>', '>=', '<', '<=') THEN RETURN false; END IF;
    v := (c->>'value')::numeric;
    IF v < -1000 OR v > 100000 THEN RETURN false; END IF;
    IF m <> 'fund.holdings_count' AND v > 1000 THEN RETURN false; END IF;
    SELECT count(*) INTO keys FROM jsonb_object_keys(c);
    IF m = 'group.weight_pct' THEN
      IF keys <> 4 OR (c->>'group') NOT IN ('asset_class', 'risk_level', 'investment_type') THEN RETURN false; END IF;
    ELSIF keys <> 3 THEN RETURN false;
    END IF;
    has_holding := has_holding OR m LIKE 'holding.%';
    has_strategy := has_strategy OR m LIKE 'strategy.%';
    has_group := has_group OR m LIKE 'group.%';
  END LOOP;
  RETURN (has_holding::int + has_strategy::int + has_group::int) <= 1;
END $$;

CREATE OR REPLACE FUNCTION analytics_propose_rule(p_tenant uuid, p_fund uuid, p_rule_key uuid, p_name text, p_description text, p_conditions jsonb, p_severity text, p_warn_at_pct numeric DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  k uuid := COALESCE(p_rule_key, gen_random_uuid());
  next_version integer;
  new_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT has_analytics_permission(p_tenant, p_fund, 'edit_rules') THEN
    RAISE EXCEPTION 'You do not have permission to edit rules for this fund.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM funds f WHERE f.id = p_fund AND f.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Fund not found.' USING ERRCODE = '42501';
  END IF;
  IF p_rule_key IS NOT NULL AND NOT EXISTS (SELECT 1 FROM analytics_rules r WHERE r.rule_key = p_rule_key AND r.fund_id = p_fund AND r.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Rule not found.' USING ERRCODE = '42501';
  END IF;
  IF length(trim(COALESCE(p_name, ''))) NOT BETWEEN 3 AND 120 OR length(COALESCE(p_description, '')) > 1000 THEN
    RAISE EXCEPTION 'Give the rule a name of 3 to 120 characters.' USING ERRCODE = '22023';
  END IF;
  IF NOT analytics_valid_conditions(p_conditions) THEN
    RAISE EXCEPTION 'The rule conditions are not valid.' USING ERRCODE = '22023';
  END IF;
  IF p_severity NOT IN ('breach', 'warning') THEN
    RAISE EXCEPTION 'Unknown severity.' USING ERRCODE = '22023';
  END IF;
  IF p_warn_at_pct IS NOT NULL AND p_warn_at_pct NOT BETWEEN 50 AND 99 THEN
    RAISE EXCEPTION 'The early warning must be between 50%% and 99%% of the limit.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM analytics_rules r WHERE r.rule_key = k FOR UPDATE;
  IF EXISTS (SELECT 1 FROM analytics_rules r WHERE r.rule_key = k AND r.status = 'pending') THEN
    RAISE EXCEPTION 'This rule already has a change waiting for approval.' USING ERRCODE = '23505';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM analytics_rules WHERE rule_key = k;
  INSERT INTO analytics_rules (tenant_id, fund_id, rule_key, version, name, description, conditions, severity, status, created_by, warn_at_pct)
  VALUES (p_tenant, p_fund, k, next_version, trim(p_name), NULLIF(trim(COALESCE(p_description, '')), ''), p_conditions, p_severity, 'pending', auth.uid(), p_warn_at_pct)
  RETURNING id INTO new_id;
  RETURN new_id;
END $$;

DROP FUNCTION IF EXISTS analytics_propose_rule(uuid, uuid, uuid, text, text, jsonb, text);

REVOKE EXECUTE ON FUNCTION analytics_propose_rule(uuid, uuid, uuid, text, text, jsonb, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_propose_rule(uuid, uuid, uuid, text, text, jsonb, text, numeric) TO authenticated;
