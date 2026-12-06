/*
# Fix rule lookup in mandate readings

## Plain-English summary
Custom rule identifiers are stored as unique ids, while readings carry them as text. The lookup
that confirms a reading belongs to one of the fund's active rules compared the two directly and
failed. This replaces `analytics_record_readings` with a version that compares them as text.

## Changes
1. `analytics_record_readings` re-created; behaviour otherwise unchanged.
2. Grants re-applied: no access for PUBLIC/anon, EXECUTE for authenticated.
*/

CREATE OR REPLACE FUNCTION public.analytics_record_readings(p_tenant uuid, p_fund uuid, p_as_of date, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  r jsonb;
  v_key text; v_rule text; v_name text; v_subject text; v_state text; v_value numeric;
  v_prev text; v_existing text; v_latest date; v_fund_name text;
  v_kind text; v_title text; v_body text; v_dedupe text; v_where text;
  v_review record; v_has_review boolean; v_status text; v_since date; v_limit int;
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
    IF v_key IS NULL OR v_state IS NULL OR v_state NOT IN ('breach','approaching','clear','unknown') THEN CONTINUE; END IF;

    v_name := NULL;
    IF v_rule = 'builtin:concentration' THEN v_name := 'Single holding concentration';
    ELSIF v_rule = 'builtin:borrow_nlv' THEN v_name := 'Borrowing limit (net value)';
    ELSIF v_rule = 'builtin:borrow_aum' THEN v_name := 'Borrowing limit (assets)';
    ELSE
      SELECT name INTO v_name FROM public.analytics_rules
      WHERE fund_id = p_fund AND rule_key::text = v_rule AND status = 'active' ORDER BY version DESC LIMIT 1;
    END IF;
    IF v_name IS NULL THEN CONTINUE; END IF;

    v_prev := NULL;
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

    v_where := coalesce(v_fund_name, 'Fund') || CASE WHEN v_subject <> '' THEN ' - ' || v_subject ELSE '' END;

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
      v_body := v_where || ' on ' || to_char(p_as_of, 'DD Mon YYYY');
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
      v_has_review := FOUND;
      v_status := 'new';
      v_since := NULL;
      IF v_has_review AND v_review.status IN ('acknowledged','investigating') THEN
        v_status := v_review.status; v_since := v_review.updated_at::date;
      ELSIF v_has_review AND v_review.status = 'approved_exception' AND (v_review.exception_until IS NULL OR v_review.exception_until >= current_date) THEN
        v_status := NULL;
      ELSE
        SELECT min(as_of) INTO v_since FROM public.analytics_readings
        WHERE fund_id = p_fund AND result_key = v_key AND state = 'breach'
          AND as_of > coalesce((SELECT max(x.as_of) FROM public.analytics_readings x WHERE x.fund_id = p_fund AND x.result_key = v_key AND x.state <> 'breach'), '-infinity'::date);
        IF v_has_review AND v_review.updated_at::date > coalesce(v_since, '-infinity'::date) THEN v_since := v_review.updated_at::date; END IF;
      END IF;
      v_limit := CASE v_status WHEN 'new' THEN 3 WHEN 'acknowledged' THEN 7 WHEN 'investigating' THEN 10 END;
      IF v_limit IS NOT NULL AND v_since IS NOT NULL AND current_date - v_since > v_limit THEN
        v_dedupe := 'escalated|' || p_fund || '|' || v_key || '|' || v_status || '|' || v_since;
        INSERT INTO public.analytics_notifications (tenant_id, fund_id, user_id, kind, result_key, title, body, as_of, dedupe_key, email_status)
        SELECT p_tenant, p_fund, rc.user_id, 'escalated', v_key, 'Escalated: ' || v_name,
          v_where || ' has been ' || CASE v_status WHEN 'new' THEN 'unreviewed' ELSE v_status END || ' for ' || (current_date - v_since) || ' days',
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
