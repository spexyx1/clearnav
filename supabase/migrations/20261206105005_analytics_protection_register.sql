/*
# Stop-loss and hedge register

1. Plain English
   Managers record the stop-loss orders and hedges that protect each holding. Stop orders sit with the
   broker and are not in the monthly statements, so a record only counts once a person with
   "Approve rules and limits" checks it against the broker and writes down the evidence. Option hedges
   held in the fund are found automatically from the statements and do not need a record here.
   Any change to a record clears its check, so only checked cover counts.

2. New Tables
   - `analytics_protections`
     - `id`, `tenant_id` (platform_tenants), `fund_id` (funds)
     - `symbol` the holding being protected
     - `kind` 'stop' (stop-loss order) or 'hedge' (protection held elsewhere, e.g. an index put or a hedge at another broker)
     - `stop_price` trigger price in the holding's own currency (required for stops)
     - `cover_pct` share of the holding covered, 0-100 (required for hedges)
     - `instrument` what the hedge is (required for hedges)
     - `note` optional detail
     - `status` 'active' or 'ended'
     - `created_by`, `created_at`, `updated_by`, `updated_at`
     - `verified_by`, `verified_at`, `evidence` the check against the broker
     - `ended_by`, `ended_at`, `end_note`

3. Modified Functions
   - `analytics_valid_conditions` now also accepts the rule figures `holding.has_stop` (1 when a checked
     stop is in place, 0 when none) and `holding.hedge_cover_pct` (checked cover as a % of the holding).

4. Security
   - RLS on. Reading needs "View analytics". No direct writes: insert/update/delete policies deny all and
     only SELECT is granted.
   - Changes go through SECURITY DEFINER functions with permission checks:
     - `analytics_save_protection` (needs "Edit rules"); any change clears the check.
     - `analytics_verify_protection` (needs "Approve rules and limits"; with second-person approval on,
       the checker must not be the person who last changed the record).
     - `analytics_end_protection` (needs "Edit rules"). Records are kept, never deleted.
   - EXECUTE revoked from PUBLIC and anon, granted to authenticated.
   - Every change is written to the analytics audit log.
*/

CREATE TABLE IF NOT EXISTS analytics_protections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  symbol text NOT NULL CHECK (length(trim(symbol)) BETWEEN 1 AND 60),
  kind text NOT NULL CHECK (kind IN ('stop', 'hedge')),
  stop_price numeric CHECK (stop_price IS NULL OR stop_price > 0),
  cover_pct numeric CHECK (cover_pct IS NULL OR (cover_pct > 0 AND cover_pct <= 100)),
  instrument text CHECK (instrument IS NULL OR length(trim(instrument)) BETWEEN 1 AND 120),
  note text CHECK (note IS NULL OR length(note) <= 1000),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'ended')),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  verified_by uuid,
  verified_at timestamptz,
  evidence text CHECK (evidence IS NULL OR length(trim(evidence)) BETWEEN 3 AND 1000),
  ended_by uuid,
  ended_at timestamptz,
  end_note text CHECK (end_note IS NULL OR length(trim(end_note)) BETWEEN 3 AND 1000),
  CHECK ((kind = 'stop' AND stop_price IS NOT NULL) OR (kind = 'hedge' AND cover_pct IS NOT NULL AND instrument IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS analytics_protections_fund_idx ON analytics_protections (fund_id, symbol);
CREATE INDEX IF NOT EXISTS analytics_protections_tenant_idx ON analytics_protections (tenant_id);

ALTER TABLE analytics_protections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON analytics_protections FROM anon, authenticated;
GRANT SELECT ON analytics_protections TO authenticated;

DROP TRIGGER IF EXISTS analytics_protections_audit ON analytics_protections;
CREATE TRIGGER analytics_protections_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_protections FOR EACH ROW EXECUTE FUNCTION analytics_audit();

DROP POLICY IF EXISTS "Analytics viewers can read protections" ON analytics_protections;
CREATE POLICY "Analytics viewers can read protections" ON analytics_protections FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Protections are added through checked functions" ON analytics_protections;
CREATE POLICY "Protections are added through checked functions" ON analytics_protections FOR INSERT TO authenticated
WITH CHECK (false);

DROP POLICY IF EXISTS "Protections are changed through checked functions" ON analytics_protections;
CREATE POLICY "Protections are changed through checked functions" ON analytics_protections FOR UPDATE TO authenticated
USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Protections cannot be deleted" ON analytics_protections;
CREATE POLICY "Protections cannot be deleted" ON analytics_protections FOR DELETE TO authenticated
USING (false);

CREATE OR REPLACE FUNCTION analytics_valid_conditions(p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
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
      'holding.weight_pct', 'holding.has_stop', 'holding.hedge_cover_pct',
      'strategy.weight_pct', 'strategy.drift_pct') THEN RETURN false; END IF;
    IF (c->>'op') NOT IN ('>', '>=', '<', '<=') THEN RETURN false; END IF;
    v := (c->>'value')::numeric;
    IF v < -1000 OR v > 1000 THEN RETURN false; END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(c)) <> 3 THEN RETURN false; END IF;
    has_holding := has_holding OR m LIKE 'holding.%';
    has_strategy := has_strategy OR m LIKE 'strategy.%';
  END LOOP;
  RETURN NOT (has_holding AND has_strategy);
END $$;

CREATE OR REPLACE FUNCTION analytics_save_protection(
  p_tenant uuid, p_fund uuid, p_id uuid, p_symbol text, p_kind text,
  p_stop_price numeric, p_cover_pct numeric, p_instrument text, p_note text
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r analytics_protections%ROWTYPE;
  new_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT has_analytics_permission(p_tenant, p_fund, 'edit_rules') THEN
    RAISE EXCEPTION 'You do not have permission to record protection for this fund.' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM funds f WHERE f.id = p_fund AND f.tenant_id = p_tenant) THEN
    RAISE EXCEPTION 'Fund not found.' USING ERRCODE = '42501';
  END IF;
  IF p_kind NOT IN ('stop', 'hedge') THEN RAISE EXCEPTION 'Unknown protection type.' USING ERRCODE = '22023'; END IF;
  IF p_kind = 'stop' AND (p_stop_price IS NULL OR p_stop_price <= 0) THEN
    RAISE EXCEPTION 'Enter the stop price.' USING ERRCODE = '22023';
  END IF;
  IF p_kind = 'hedge' AND (p_cover_pct IS NULL OR p_cover_pct <= 0 OR p_cover_pct > 100 OR length(trim(COALESCE(p_instrument, ''))) = 0) THEN
    RAISE EXCEPTION 'Enter what the hedge is and how much of the holding it covers (up to 100%%).' USING ERRCODE = '22023';
  END IF;
  IF length(trim(COALESCE(p_symbol, ''))) NOT BETWEEN 1 AND 60 OR length(COALESCE(p_note, '')) > 1000 OR length(COALESCE(p_instrument, '')) > 120 THEN
    RAISE EXCEPTION 'Some details are too long or missing.' USING ERRCODE = '22023';
  END IF;

  IF p_id IS NULL THEN
    INSERT INTO analytics_protections (tenant_id, fund_id, symbol, kind, stop_price, cover_pct, instrument, note, created_by, updated_by)
    VALUES (p_tenant, p_fund, trim(p_symbol), p_kind,
      CASE WHEN p_kind = 'stop' THEN p_stop_price END,
      CASE WHEN p_kind = 'hedge' THEN p_cover_pct END,
      CASE WHEN p_kind = 'hedge' THEN trim(p_instrument) END,
      NULLIF(trim(COALESCE(p_note, '')), ''), auth.uid(), auth.uid())
    RETURNING id INTO new_id;
    RETURN new_id;
  END IF;

  SELECT * INTO r FROM analytics_protections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR r.fund_id <> p_fund OR r.tenant_id <> p_tenant THEN
    RAISE EXCEPTION 'Record not found.' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'This record has ended and cannot be changed.' USING ERRCODE = '22023'; END IF;
  UPDATE analytics_protections SET
    symbol = trim(p_symbol), kind = p_kind,
    stop_price = CASE WHEN p_kind = 'stop' THEN p_stop_price END,
    cover_pct = CASE WHEN p_kind = 'hedge' THEN p_cover_pct END,
    instrument = CASE WHEN p_kind = 'hedge' THEN trim(p_instrument) END,
    note = NULLIF(trim(COALESCE(p_note, '')), ''),
    updated_by = auth.uid(), updated_at = now(),
    verified_by = NULL, verified_at = NULL, evidence = NULL
  WHERE id = p_id;
  RETURN p_id;
END $$;

CREATE OR REPLACE FUNCTION analytics_verify_protection(p_id uuid, p_evidence text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r analytics_protections%ROWTYPE;
  four boolean;
BEGIN
  SELECT * INTO r FROM analytics_protections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT has_analytics_permission(r.tenant_id, r.fund_id, 'approve_rules_limits') THEN
    RAISE EXCEPTION 'You do not have permission to check protection for this fund.' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'This record has ended.' USING ERRCODE = '22023'; END IF;
  IF length(trim(COALESCE(p_evidence, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Say how it was checked, for example "Seen in IB open orders".' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(s.four_eyes, false) INTO four FROM analytics_settings s WHERE s.fund_id = r.fund_id;
  IF COALESCE(four, false) AND r.updated_by = auth.uid() THEN
    RAISE EXCEPTION 'Second-person approval is on, so someone else must check this.' USING ERRCODE = '42501';
  END IF;
  UPDATE analytics_protections SET verified_by = auth.uid(), verified_at = now(), evidence = trim(p_evidence) WHERE id = p_id;
END $$;

CREATE OR REPLACE FUNCTION analytics_end_protection(p_id uuid, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  r analytics_protections%ROWTYPE;
BEGIN
  SELECT * INTO r FROM analytics_protections WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR auth.uid() IS NULL OR NOT has_analytics_permission(r.tenant_id, r.fund_id, 'edit_rules') THEN
    RAISE EXCEPTION 'You do not have permission to change protection for this fund.' USING ERRCODE = '42501';
  END IF;
  IF r.status <> 'active' THEN RAISE EXCEPTION 'This record has already ended.' USING ERRCODE = '22023'; END IF;
  IF length(trim(COALESCE(p_note, ''))) NOT BETWEEN 3 AND 1000 THEN
    RAISE EXCEPTION 'Say why it ended, for example "Stop filled" or "Order cancelled".' USING ERRCODE = '22023';
  END IF;
  UPDATE analytics_protections SET status = 'ended', ended_by = auth.uid(), ended_at = now(), end_note = trim(p_note) WHERE id = p_id;
END $$;

REVOKE EXECUTE ON FUNCTION analytics_save_protection(uuid, uuid, uuid, text, text, numeric, numeric, text, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION analytics_verify_protection(uuid, text) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION analytics_end_protection(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION analytics_save_protection(uuid, uuid, uuid, text, text, numeric, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_verify_protection(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION analytics_end_protection(uuid, text) TO authenticated;
