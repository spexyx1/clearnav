/*
# Mandate drift readings, alerts and alert preferences

## Plain-English summary
Each time a fund's guidelines are checked, the result for every guideline is stored as a dated
"reading". Comparing readings lets the app show whether a fund is moving towards or away from a
limit, and lets it raise alerts when a guideline newly breaches, enters the early-warning zone,
clears, or when an open breach goes too long without review (New >3 days, Acknowledged >7,
Investigating >10). Alerts go to owners/admins and anyone with "View analytics" on the fund,
subject to each person's preferences. Every alert is kept as a permanent log, including whether an
email was sent.

## 1. New tables
- `analytics_readings`: tenant_id, fund_id, as_of (statement date), result_key (rule|subject),
  rule_key, rule_name, subject_label, state (breach/approaching/clear/unknown), value (headline
  figure), recorded_at. One row per fund, date and result.
- `analytics_notifications`: one row per person per alert. kind (breach/approaching/cleared/escalated),
  title, body, as_of, read_at, email_status (pending/sending/sent/skipped/failed), emailed_at,
  dedupe_key (stops repeats).
- `analytics_alert_prefs`: per person per company. Which alert kinds to receive, email mode
  (all / breaches only / off) and funds muted.

## 2. Security
- RLS on all three tables, four policies each. Writes are denied directly; all changes go through
  SECURITY DEFINER functions with permission checks.
- Readings readable by people with View analytics on the fund. Notifications readable by the
  recipient, and by owners/admins as the company alert log. Preferences readable by their owner.
- Default ALL grants revoked; only SELECT granted to authenticated; service_role gets
  SELECT/UPDATE on notifications for the email sender.

## 3. Functions
- `analytics_record_readings(tenant, fund, as_of, rows)`: needs View analytics. Only accepts
  readings for built-in limits or the fund's active rules (names come from the database for custom
  rules). Alerts are only raised for the fund's latest statement date.
- `analytics_mark_alerts_read(ids)`: marks the caller's own alerts read (null = all).
- `analytics_save_alert_prefs(...)`: saves the caller's own preferences.

## Notes
1. Nothing is deleted; readings and alerts are kept permanently.
2. Escalation thresholds match the breach register screen.
*/

CREATE TABLE IF NOT EXISTS public.analytics_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES public.funds(id) ON DELETE CASCADE,
  as_of date NOT NULL,
  result_key text NOT NULL,
  rule_key text NOT NULL,
  rule_name text NOT NULL,
  subject_label text NOT NULL DEFAULT '',
  state text NOT NULL CHECK (state IN ('breach','approaching','clear','unknown')),
  value numeric,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, as_of, result_key)
);
CREATE INDEX IF NOT EXISTS analytics_readings_fund_key_idx ON public.analytics_readings (fund_id, result_key, as_of DESC);
CREATE INDEX IF NOT EXISTS analytics_readings_tenant_idx ON public.analytics_readings (tenant_id);

CREATE TABLE IF NOT EXISTS public.analytics_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES public.platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES public.funds(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('breach','approaching','cleared','escalated')),
  result_key text NOT NULL,
  title text NOT NULL,
  body text NOT NULL DEFAULT '',
  as_of date,
  dedupe_key text NOT NULL,
  read_at timestamptz,
  email_status text NOT NULL DEFAULT 'skipped' CHECK (email_status IN ('pending','sending','sent','skipped','failed')),
  emailed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS analytics_notifications_user_idx ON public.analytics_notifications (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_notifications_tenant_idx ON public.analytics_notifications (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_notifications_fund_idx ON public.analytics_notifications (fund_id);
CREATE INDEX IF NOT EXISTS analytics_notifications_pending_idx ON public.analytics_notifications (tenant_id) WHERE email_status = 'pending';

CREATE TABLE IF NOT EXISTS public.analytics_alert_prefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  tenant_id uuid NOT NULL REFERENCES public.platform_tenants(id) ON DELETE CASCADE,
  notify_breach boolean NOT NULL DEFAULT true,
  notify_approaching boolean NOT NULL DEFAULT true,
  notify_cleared boolean NOT NULL DEFAULT true,
  notify_escalated boolean NOT NULL DEFAULT true,
  email_mode text NOT NULL DEFAULT 'breaches' CHECK (email_mode IN ('all','breaches','off')),
  muted_funds uuid[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, tenant_id)
);
CREATE INDEX IF NOT EXISTS analytics_alert_prefs_tenant_idx ON public.analytics_alert_prefs (tenant_id);

ALTER TABLE public.analytics_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.analytics_alert_prefs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.analytics_readings, public.analytics_notifications, public.analytics_alert_prefs FROM anon, authenticated;
GRANT SELECT ON public.analytics_readings, public.analytics_notifications, public.analytics_alert_prefs TO authenticated;
GRANT SELECT, UPDATE ON public.analytics_notifications TO service_role;

DROP POLICY IF EXISTS "Viewers read readings" ON public.analytics_readings;
CREATE POLICY "Viewers read readings" ON public.analytics_readings FOR SELECT TO authenticated
  USING (public.has_analytics_permission(tenant_id, fund_id, 'view_analytics'));
DROP POLICY IF EXISTS "No direct reading inserts" ON public.analytics_readings;
CREATE POLICY "No direct reading inserts" ON public.analytics_readings FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "No direct reading updates" ON public.analytics_readings;
CREATE POLICY "No direct reading updates" ON public.analytics_readings FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "No reading deletes" ON public.analytics_readings;
CREATE POLICY "No reading deletes" ON public.analytics_readings FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "Recipients and admins read alerts" ON public.analytics_notifications;
CREATE POLICY "Recipients and admins read alerts" ON public.analytics_notifications FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.user_is_tenant_admin((SELECT auth.uid()), tenant_id));
DROP POLICY IF EXISTS "No direct alert inserts" ON public.analytics_notifications;
CREATE POLICY "No direct alert inserts" ON public.analytics_notifications FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "No direct alert updates" ON public.analytics_notifications;
CREATE POLICY "No direct alert updates" ON public.analytics_notifications FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "No alert deletes" ON public.analytics_notifications;
CREATE POLICY "No alert deletes" ON public.analytics_notifications FOR DELETE TO authenticated USING (false);

DROP POLICY IF EXISTS "Owners read own alert prefs" ON public.analytics_alert_prefs;
CREATE POLICY "Owners read own alert prefs" ON public.analytics_alert_prefs FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "No direct pref inserts" ON public.analytics_alert_prefs;
CREATE POLICY "No direct pref inserts" ON public.analytics_alert_prefs FOR INSERT TO authenticated WITH CHECK (false);
DROP POLICY IF EXISTS "No direct pref updates" ON public.analytics_alert_prefs;
CREATE POLICY "No direct pref updates" ON public.analytics_alert_prefs FOR UPDATE TO authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS "No pref deletes" ON public.analytics_alert_prefs;
CREATE POLICY "No pref deletes" ON public.analytics_alert_prefs FOR DELETE TO authenticated USING (false);

CREATE OR REPLACE FUNCTION public.analytics_alert_recipients(p_tenant uuid, p_fund uuid)
RETURNS TABLE (user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT tu.user_id FROM public.tenant_users tu WHERE tu.tenant_id = p_tenant AND tu.role IN ('owner','admin')
  UNION
  SELECT ap.user_id FROM public.analytics_permissions ap
  WHERE ap.tenant_id = p_tenant AND ap.permission = 'view_analytics' AND (ap.fund_id IS NULL OR ap.fund_id = p_fund)
    AND (EXISTS (SELECT 1 FROM public.staff_accounts s WHERE s.auth_user_id = ap.user_id AND s.tenant_id = p_tenant AND s.status = 'active')
      OR EXISTS (SELECT 1 FROM public.tenant_users t2 WHERE t2.user_id = ap.user_id AND t2.tenant_id = p_tenant));
$$;
REVOKE EXECUTE ON FUNCTION public.analytics_alert_recipients(uuid, uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.analytics_record_readings(p_tenant uuid, p_fund uuid, p_as_of date, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  r jsonb;
  v_key text; v_rule text; v_name text; v_subject text; v_state text; v_value numeric;
  v_prev text; v_existing text; v_latest date; v_fund_name text;
  v_kind text; v_title text; v_body text; v_dedupe text;
  v_review record; v_status text; v_since date; v_limit int;
  v_created int := 0; v_n int;
BEGIN
  IF NOT public.has_analytics_permission(p_tenant, p_fund, 'view_analytics') THEN
    RAISE EXCEPTION 'You do not have access to this fund.' USING ERRCODE = '42501';
  END IF;
  SELECT fund_name INTO v_fund_name FROM public.funds WHERE id = p_fund AND tenant_id = p_tenant;
  IF NOT FOUND THEN RAISE EXCEPTION 'Fund not found.' USING ERRCODE = '42501'; END IF;
  IF p_as_of IS NULL OR p_as_of > current_date + 1 THEN RAISE EXCEPTION 'Invalid statement date.' USING ERRCODE = '22023'; END IF;
  IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 3000 THEN
    RAISE EXCEPTION 'Invalid readings.' USING ERRCODE = '22023';
  END IF;

  SELECT max(as_of) INTO v_latest FROM public.analytics_readings WHERE fund_id = p_fund;

  FOR r IN SELECT * FROM jsonb_array_elements(p_rows) LOOP
    v_key := left(r->>'key', 300);
    v_rule := split_part(v_key, '|', 1);
    v_subject := left(coalesce(r->>'subject', ''), 200);
    v_state := r->>'state';
    v_value := CASE WHEN jsonb_typeof(r->'value') = 'number' THEN (r->>'value')::numeric END;
    IF v_key IS NULL OR v_state NOT IN ('breach','approaching','clear','unknown') THEN CONTINUE; END IF;

    IF v_rule = 'builtin:concentration' THEN v_name := 'Single holding concentration';
    ELSIF v_rule = 'builtin:borrow_nlv' THEN v_name := 'Borrowing limit (net value)';
    ELSIF v_rule = 'builtin:borrow_aum' THEN v_name := 'Borrowing limit (assets)';
    ELSE
      SELECT name INTO v_name FROM public.analytics_rules
      WHERE fund_id = p_fund AND rule_key = v_rule AND status = 'active' ORDER BY version DESC LIMIT 1;
      IF v_name IS NULL THEN CONTINUE; END IF;
    END IF;

    SELECT state INTO v_existing FROM public.analytics_readings WHERE fund_id = p_fund AND as_of = p_as_of AND result_key = v_key;
    IF FOUND THEN v_prev := v_existing;
    ELSE
      SELECT state INTO v_prev FROM public.analytics_readings WHERE fund_id = p_fund AND result_key = v_key AND as_of < p_as_of ORDER BY as_of DESC LIMIT 1;
    END IF;

    INSERT INTO public.analytics_readings (tenant_id, fund_id, as_of, result_key, rule_key, rule_name, subject_label, state, value)
    VALUES (p_tenant, p_fund, p_as_of, v_key, v_rule, v_name, v_subject, v_state, v_value)
    ON CONFLICT (fund_id, as_of, result_key) DO UPDATE
      SET state = EXCLUDED.state, value = EXCLUDED.value, rule_name = EXCLUDED.rule_name, subject_label = EXCLUDED.subject_label, recorded_at = now();

    IF v_latest IS NOT NULL AND p_as_of < v_latest THEN CONTINUE; END IF;

    v_kind := NULL;
    IF v_state = 'breach' AND v_prev IS DISTINCT FROM 'breach' THEN v_kind := 'breach';
    ELSIF v_state = 'approaching' AND (v_prev IS NULL OR v_prev IN ('clear','unknown')) THEN v_kind := 'approaching';
    ELSIF v_state = 'clear' AND v_prev IN ('breach','approaching') THEN v_kind := 'cleared';
    END IF;

    IF v_kind IS NOT NULL THEN
      v_title := CASE v_kind
        WHEN 'breach' THEN 'Breach: ' || v_name
        WHEN 'approaching' THEN 'Approaching limit: ' || v_name
        ELSE 'Back within limit: ' || v_name END;
      v_body := coalesce(v_fund_name, 'Fund') || CASE WHEN v_subject <> '' THEN ' - ' || v_subject ELSE '' END
        || ' on ' || to_char(p_as_of, 'DD Mon YYYY');
      v_dedupe := v_kind || '|' || p_fund || '|' || v_key || '|' || p_as_of;
      INSERT INTO public.analytics_notifications (tenant_id, fund_id, user_id, kind, result_key, title, body, as_of, dedupe_key, email_status)
      SELECT p_tenant, p_fund, rc.user_id, v_kind, v_key, v_title, v_body, p_as_of, v_dedupe,
        CASE WHEN coalesce(pf.email_mode, 'breaches') = 'all' OR (coalesce(pf.email_mode, 'breaches') = 'breaches' AND v_kind = 'breach') THEN 'pending' ELSE 'skipped' END
      FROM public.analytics_alert_recipients(p_tenant, p_fund) rc
      LEFT JOIN public.analytics_alert_prefs pf ON pf.user_id = rc.user_id AND pf.tenant_id = p_tenant
      WHERE NOT (p_fund = ANY (coalesce(pf.muted_funds, '{}')))
        AND CASE v_kind WHEN 'breach' THEN coalesce(pf.notify_breach, true)
                        WHEN 'approaching' THEN coalesce(pf.notify_approaching, true)
                        ELSE coalesce(pf.notify_cleared, true) END
      ON CONFLICT (user_id, dedupe_key) DO NOTHING;
      GET DIAGNOSTICS v_n = ROW_COUNT;
      v_created := v_created + v_n;
    END IF;

    IF v_state = 'breach' THEN
      SELECT status, updated_at, exception_until INTO v_review FROM public.analytics_breach_reviews WHERE fund_id = p_fund AND breach_key = v_key;
      v_status := 'new';
      IF FOUND AND v_review.status IN ('acknowledged','investigating') THEN v_status := v_review.status; v_since := v_review.updated_at::date;
      ELSIF FOUND AND v_review.status = 'approved_exception' AND (v_review.exception_until IS NULL OR v_review.exception_until >= current_date) THEN v_status := NULL;
      ELSE
        SELECT min(as_of) INTO v_since FROM public.analytics_readings
        WHERE fund_id = p_fund AND result_key = v_key AND state = 'breach'
          AND as_of > coalesce((SELECT max(as_of) FROM public.analytics_readings WHERE fund_id = p_fund AND result_key = v_key AND state <> 'breach'), '-infinity'::date)
          AND (NOT FOUND OR v_review.updated_at IS NULL OR as_of >= v_review.updated_at::date);
        IF FOUND AND v_review.updated_at IS NOT NULL AND v_review.updated_at::date > coalesce(v_since, '-infinity'::date) THEN v_since := v_review.updated_at::date; END IF;
      END IF;
      v_limit := CASE v_status WHEN 'new' THEN 3 WHEN 'acknowledged' THEN 7 WHEN 'investigating' THEN 10 END;
      IF v_limit IS NOT NULL AND v_since IS NOT NULL AND current_date - v_since > v_limit THEN
        v_dedupe := 'escalated|' || p_fund || '|' || v_key || '|' || v_status || '|' || v_since;
        INSERT INTO public.analytics_notifications (tenant_id, fund_id, user_id, kind, result_key, title, body, as_of, dedupe_key, email_status)
        SELECT p_tenant, p_fund, rc.user_id, 'escalated', v_key, 'Escalated: ' || v_name,
          coalesce(v_fund_name, 'Fund') || CASE WHEN v_subject <> '' THEN ' - ' || v_subject ELSE '' END
            || ' has been ' || CASE v_status WHEN 'new' THEN 'unreviewed' ELSE v_status END || ' for ' || (current_date - v_since) || ' days',
          p_as_of, v_dedupe,
          CASE WHEN coalesce(pf.email_mode, 'breaches') <> 'off' THEN 'pending' ELSE 'skipped' END
        FROM public.analytics_alert_recipients(p_tenant, p_fund) rc
        LEFT JOIN public.analytics_alert_prefs pf ON pf.user_id = rc.user_id AND pf.tenant_id = p_tenant
        WHERE NOT (p_fund = ANY (coalesce(pf.muted_funds, '{}'))) AND coalesce(pf.notify_escalated, true)
        ON CONFLICT (user_id, dedupe_key) DO NOTHING;
        GET DIAGNOSTICS v_n = ROW_COUNT;
        v_created := v_created + v_n;
      END IF;
    END IF;
  END LOOP;
  RETURN v_created;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.analytics_record_readings(uuid, uuid, date, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analytics_record_readings(uuid, uuid, date, jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.analytics_mark_alerts_read(p_ids uuid[])
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  UPDATE public.analytics_notifications SET read_at = now()
  WHERE user_id = auth.uid() AND read_at IS NULL AND (p_ids IS NULL OR id = ANY (p_ids));
$$;
REVOKE EXECUTE ON FUNCTION public.analytics_mark_alerts_read(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analytics_mark_alerts_read(uuid[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.analytics_save_alert_prefs(p_tenant uuid, p_breach boolean, p_approaching boolean, p_cleared boolean, p_escalated boolean, p_email_mode text, p_muted uuid[])
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT EXISTS (SELECT 1 FROM public.analytics_alert_recipients(p_tenant, NULL) WHERE user_id = auth.uid())
     AND NOT EXISTS (SELECT 1 FROM public.analytics_permissions ap WHERE ap.tenant_id = p_tenant AND ap.user_id = auth.uid() AND ap.permission = 'view_analytics') THEN
    RAISE EXCEPTION 'You do not have analytics access in this company.' USING ERRCODE = '42501';
  END IF;
  IF p_email_mode NOT IN ('all','breaches','off') THEN RAISE EXCEPTION 'Invalid email choice.' USING ERRCODE = '22023'; END IF;
  IF coalesce(array_length(p_muted, 1), 0) > 500 THEN RAISE EXCEPTION 'Too many funds.' USING ERRCODE = '22023'; END IF;
  INSERT INTO public.analytics_alert_prefs (user_id, tenant_id, notify_breach, notify_approaching, notify_cleared, notify_escalated, email_mode, muted_funds, updated_at)
  VALUES (auth.uid(), p_tenant, p_breach, p_approaching, p_cleared, p_escalated, p_email_mode,
    coalesce(ARRAY(SELECT f.id FROM public.funds f WHERE f.tenant_id = p_tenant AND f.id = ANY (p_muted)), '{}'), now())
  ON CONFLICT (user_id, tenant_id) DO UPDATE SET notify_breach = EXCLUDED.notify_breach, notify_approaching = EXCLUDED.notify_approaching,
    notify_cleared = EXCLUDED.notify_cleared, notify_escalated = EXCLUDED.notify_escalated, email_mode = EXCLUDED.email_mode,
    muted_funds = EXCLUDED.muted_funds, updated_at = now();
END;
$$;
REVOKE EXECUTE ON FUNCTION public.analytics_save_alert_prefs(uuid, boolean, boolean, boolean, boolean, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.analytics_save_alert_prefs(uuid, boolean, boolean, boolean, boolean, text, uuid[]) TO authenticated;
