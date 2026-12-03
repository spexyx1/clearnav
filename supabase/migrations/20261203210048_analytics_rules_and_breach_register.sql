/*
# Monitoring rules and breach register

1. Plain English
   Fund managers can write their own monitoring rules (for example "any holding above 5% of fund value
   while borrowing is above 10%"). Each rule is versioned: editing a rule creates a new version that must be
   approved before it replaces the live one. When the analytics screen finds a rule broken it shows a
   breach. People then move each breach through New, Acknowledged, Investigating, Approved exception or
   Resolved, always with a written note. A breach (the fact) is kept separate from an exception (a decision
   to accept it for a limited time).

2. New Tables
   - `analytics_rules`: every version of every custom rule
     - `id`, `tenant_id` (platform_tenants), `fund_id` (funds)
     - `rule_key` groups the versions of one rule, `version` 1, 2, 3...
     - `name` (3-120), `description` (up to 1000)
     - `conditions` jsonb array of 1-5 {metric, op, value}; all must hold (AND)
     - `severity` 'breach' or 'warning'
     - `status` 'pending', 'active', 'superseded', 'rejected', 'retired'
     - `created_by`, `created_at`, `decided_by`, `decided_at`, `decision_note`
   - `analytics_breach_reviews`: current review status of each breach
     - `id`, `tenant_id`, `fund_id`, `breach_key` (rule + subject)
     - `status` 'acknowledged', 'investigating', 'approved_exception', 'resolved' (no row = New)
     - `note` required (3-1000), `exception_until` date (required for an approved exception, max 1 year ahead)
     - `updated_by`, `updated_at`

3. Security
   - RLS on both tables; reading needs "View analytics".
   - No direct insert, update or delete: the browser gets SELECT only and the write policies deny all.
     All changes go through SECURITY DEFINER functions that check permissions:
     - `analytics_propose_rule` needs "Edit rules"
     - `analytics_decide_rule` (approve or reject a pending version) and `analytics_retire_rule` need
       "Approve rules and limits"; when second-person approval is on, the author cannot approve their own
     - `analytics_set_breach_status`: approved exception needs "Approve exceptions"; the other statuses need
       "Edit rules" or "Approve exceptions"
   - EXECUTE revoked from PUBLIC and anon, granted to authenticated.
   - Every change is written to the analytics audit log (permanent).

4. Notes
   1. Conditions are validated on the server: known metric, known comparison, finite value between -1000
      and 1000, and holding and strategy measures cannot be mixed in one rule.
   2. Only one version of a rule can be active at a time (unique index).
*/

CREATE TABLE IF NOT EXISTS analytics_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  rule_key uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 3 AND 120),
  description text CHECK (description IS NULL OR length(description) <= 1000),
  conditions jsonb NOT NULL CHECK (jsonb_typeof(conditions) = 'array' AND jsonb_array_length(conditions) BETWEEN 1 AND 5),
  severity text NOT NULL DEFAULT 'breach' CHECK (severity IN ('breach', 'warning')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'superseded', 'rejected', 'retired')),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text CHECK (decision_note IS NULL OR length(decision_note) <= 1000),
  UNIQUE (rule_key, version)
);
CREATE INDEX IF NOT EXISTS analytics_rules_fund_idx ON analytics_rules (fund_id, rule_key, version DESC);
CREATE INDEX IF NOT EXISTS analytics_rules_tenant_idx ON analytics_rules (tenant_id);
CREATE UNIQUE INDEX IF NOT EXISTS analytics_rules_one_active ON analytics_rules (rule_key) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS analytics_rules_one_pending ON analytics_rules (rule_key) WHERE status = 'pending';

CREATE TABLE IF NOT EXISTS analytics_breach_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  breach_key text NOT NULL CHECK (length(breach_key) BETWEEN 1 AND 300),
  status text NOT NULL CHECK (status IN ('acknowledged', 'investigating', 'approved_exception', 'resolved')),
  note text NOT NULL CHECK (length(trim(note)) BETWEEN 3 AND 1000),
  exception_until date,
  updated_by uuid NOT NULL DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, breach_key),
  CHECK ((status = 'approved_exception') = (exception_until IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS analytics_breach_reviews_tenant_idx ON analytics_breach_reviews (tenant_id);

ALTER TABLE analytics_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_breach_reviews ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON analytics_rules FROM anon, authenticated;
REVOKE ALL ON analytics_breach_reviews FROM anon, authenticated;
GRANT SELECT ON analytics_rules TO authenticated;
GRANT SELECT ON analytics_breach_reviews TO authenticated;

DROP TRIGGER IF EXISTS analytics_rules_audit ON analytics_rules;
CREATE TRIGGER analytics_rules_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_rules FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS analytics_breach_reviews_audit ON analytics_breach_reviews;
CREATE TRIGGER analytics_breach_reviews_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_breach_reviews FOR EACH ROW EXECUTE FUNCTION analytics_audit();

DROP POLICY IF EXISTS "Analytics viewers can read rules" ON analytics_rules;
CREATE POLICY "Analytics viewers can read rules" ON analytics_rules FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));
DROP POLICY IF EXISTS "Rules are written by functions only (insert)" ON analytics_rules;
CREATE POLICY "Rules are written by functions only (insert)" ON analytics_rules FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "Rules are written by functions only (update)" ON analytics_rules;
CREATE POLICY "Rules are written by functions only (update)" ON analytics_rules FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "Rules cannot be deleted" ON analytics_rules;
CREATE POLICY "Rules cannot be deleted" ON analytics_rules FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "Analytics viewers can read breach reviews" ON analytics_breach_reviews;
CREATE POLICY "Analytics viewers can read breach reviews" ON analytics_breach_reviews FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));
DROP POLICY IF EXISTS "Breach reviews are written by functions only (insert)" ON analytics_breach_reviews;
CREATE POLICY "Breach reviews are written by functions only (insert)" ON analytics_breach_reviews FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "Breach reviews are written by functions only (update)" ON analytics_breach_reviews;
CREATE POLICY "Breach reviews are written by functions only (update)" ON analytics_breach_reviews FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "Breach reviews are written by functions only (delete)" ON analytics_breach_reviews;
CREATE POLICY "Breach reviews are written by functions only (delete)" ON analytics_breach_reviews FOR DELETE TO authenticated USING (false);

CREATE OR REPLACE FUNCTION analytics_valid_conditions(p jsonb)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  c jsonb;
  m text;
  v numeric;
  has_holding boolean := false;
  has_strategy boolean := false;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'array' OR jsonb_array_length(p) NOT BETWEEN 1 AND 5 THEN RETURN false; END IF;
  FOR c IN SELECT * FROM jsonb_array_elements(p) LOOP
    IF jsonb_typeof(c) <> 'object' OR jsonb_typeof(c->'value') <> 'number' THEN RETURN false; END IF;
    m := c->>'metric';
    IF m NOT IN ('fund.loan_to_nlv_pct', 'fund.loan_to_aum_pct', 'fund.gross_exposure_pct', 'fund.net_exposure_pct',
                 'fund.cash_pct', 'fund.unclassified_pct', 'fund.unallocated_pct',
                 'holding.weight_pct', 'strategy.weight_pct', 'strategy.drift_pct') THEN RETURN false; END IF;
    IF (c->>'op') NOT IN ('>', '>=', '<', '<=') THEN RETURN false; END IF;
    v := (c->>'value')::numeric;
    IF v < -1000 OR v > 1000 THEN RETURN false; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(c)) <> 3 THEN RETURN false; END IF;
    has_holding := has_holding OR m LIKE 'holding.%';
    has_strategy := has_strategy OR m LIKE 'strategy.%';
  END LOOP;
  RETURN NOT (has_holding AND has_strategy);
END $$;
REVOKE EXECUTE ON FUNCTION analytics_valid_conditions(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_valid_conditions(jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_propose_rule(
  p_tenant uuid, p_fund uuid, p_rule_key uuid, p_name text, p_description text, p_conditions jsonb, p_severity text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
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
  IF NOT analytics_valid_conditions(p_conditions) THEN
    RAISE EXCEPTION 'The rule conditions are not valid.' USING ERRCODE = '22023';
  END IF;
  IF p_severity NOT IN ('breach', 'warning') THEN
    RAISE EXCEPTION 'Unknown severity.' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM analytics_rules r WHERE r.rule_key = k FOR UPDATE;
  IF EXISTS (SELECT 1 FROM analytics_rules r WHERE r.rule_key = k AND r.status = 'pending') THEN
    RAISE EXCEPTION 'This rule already has a change waiting for approval.' USING ERRCODE = '23505';
  END IF;
  SELECT COALESCE(max(version), 0) + 1 INTO next_version FROM analytics_rules WHERE rule_key = k;
  INSERT INTO analytics_rules (tenant_id, fund_id, rule_key, version, name, description, conditions, severity, status, created_by)
  VALUES (p_tenant, p_fund, k, next_version, trim(p_name), NULLIF(trim(COALESCE(p_description, '')), ''), p_conditions, p_severity, 'pending', auth.uid())
  RETURNING id INTO new_id;
  RETURN new_id;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_propose_rule(uuid, uuid, uuid, text, text, jsonb, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_propose_rule(uuid, uuid, uuid, text, text, jsonb, text) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_decide_rule(p_id uuid, p_approve boolean, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r analytics_rules%ROWTYPE;
  four boolean;
BEGIN
  SELECT * INTO r FROM analytics_rules WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT has_analytics_permission(r.tenant_id, r.fund_id, 'approve_rules_limits') THEN
    RAISE EXCEPTION 'You do not have permission to approve rules for this fund.' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'pending' THEN
    RAISE EXCEPTION 'This rule version is no longer waiting for a decision.' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(s.four_eyes, false) INTO four FROM analytics_settings s WHERE s.fund_id = r.fund_id;
  IF COALESCE(four, false) AND r.created_by = auth.uid() THEN
    RAISE EXCEPTION 'Second-person approval is on, so someone else must approve this rule.' USING ERRCODE = '42501';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'The note is too long.' USING ERRCODE = '22023';
  END IF;
  IF NOT p_approve AND length(trim(COALESCE(p_note, ''))) < 3 THEN
    RAISE EXCEPTION 'Give a reason for rejecting the change.' USING ERRCODE = '22023';
  END IF;
  IF p_approve THEN
    UPDATE analytics_rules SET status = 'superseded' WHERE rule_key = r.rule_key AND status = 'active';
  END IF;
  UPDATE analytics_rules
  SET status = CASE WHEN p_approve THEN 'active' ELSE 'rejected' END,
      decided_by = auth.uid(), decided_at = now(), decision_note = NULLIF(trim(COALESCE(p_note, '')), '')
  WHERE id = p_id;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_decide_rule(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_decide_rule(uuid, boolean, text) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_retire_rule(p_id uuid, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  r analytics_rules%ROWTYPE;
BEGIN
  SELECT * INTO r FROM analytics_rules WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT has_analytics_permission(r.tenant_id, r.fund_id, 'approve_rules_limits') THEN
    RAISE EXCEPTION 'You do not have permission to retire rules for this fund.' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'active' THEN
    RAISE EXCEPTION 'Only the live version of a rule can be retired.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(COALESCE(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Give a reason for retiring the rule.' USING ERRCODE = '22023';
  END IF;
  UPDATE analytics_rules SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), decision_note = 'Withdrawn: rule retired'
  WHERE rule_key = r.rule_key AND status = 'pending';
  UPDATE analytics_rules SET status = 'retired', decided_by = auth.uid(), decided_at = now(), decision_note = trim(p_note) WHERE id = p_id;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_retire_rule(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_retire_rule(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION analytics_set_breach_status(
  p_tenant uuid, p_fund uuid, p_key text, p_status text, p_note text, p_until date
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Not signed in.' USING ERRCODE = '42501'; END IF;
  IF p_status = 'approved_exception' THEN
    IF NOT has_analytics_permission(p_tenant, p_fund, 'approve_exceptions') THEN
      RAISE EXCEPTION 'You do not have permission to approve exceptions for this fund.' USING ERRCODE = '42501';
    END IF;
  ELSIF NOT (has_analytics_permission(p_tenant, p_fund, 'edit_rules') OR has_analytics_permission(p_tenant, p_fund, 'approve_exceptions')) THEN
    RAISE EXCEPTION 'You do not have permission to review breaches for this fund.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM funds f WHERE f.id = p_fund AND f.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Fund not found.' USING ERRCODE = '42501';
  END IF;
  IF p_key IS NULL OR length(p_key) NOT BETWEEN 1 AND 300 THEN RAISE EXCEPTION 'Unknown breach.' USING ERRCODE = '22023'; END IF;
  IF p_status = 'new' THEN
    DELETE FROM analytics_breach_reviews WHERE fund_id = p_fund AND tenant_id = p_tenant AND breach_key = p_key;
    RETURN;
  END IF;
  IF p_status NOT IN ('acknowledged', 'investigating', 'approved_exception', 'resolved') THEN
    RAISE EXCEPTION 'Unknown status.' USING ERRCODE = '22023';
  END IF;
  IF length(trim(COALESCE(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'A note of 3 to 1000 characters is required.' USING ERRCODE = '22023';
  END IF;
  IF p_status = 'approved_exception' AND (p_until IS NULL OR p_until <= current_date OR p_until > current_date + 366) THEN
    RAISE EXCEPTION 'An exception needs an end date within the next year.' USING ERRCODE = '22023';
  END IF;
  INSERT INTO analytics_breach_reviews (tenant_id, fund_id, breach_key, status, note, exception_until, updated_by, updated_at)
  VALUES (p_tenant, p_fund, p_key, p_status, trim(p_note), CASE WHEN p_status = 'approved_exception' THEN p_until END, auth.uid(), now())
  ON CONFLICT (fund_id, breach_key) DO UPDATE
  SET status = EXCLUDED.status, note = EXCLUDED.note, exception_until = EXCLUDED.exception_until,
      updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
  WHERE analytics_breach_reviews.tenant_id = p_tenant;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_set_breach_status(uuid, uuid, text, text, text, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_set_breach_status(uuid, uuid, text, text, text, date) TO authenticated;
