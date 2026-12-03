/*
# Analytics: least-privilege grants and risk-free rate setting

## Plain-English summary
The analytics tables were designed so signed-in users could only change specific columns, and
signed-out visitors had no access at all. The database's automatic default privileges had added
full rights on top of that design. Row level security still blocked misuse, but this migration
resets every analytics table to exactly the rights it was designed with, so the column limits
actually apply. It also adds a risk-free (cash) rate per fund, used for Sharpe and Sortino ratios.

## 1. Modified tables
- `analytics_settings`: new column `risk_free_rate_pct` (numeric, default 0, 0-25) - yearly cash
  rate used as the hurdle for Sharpe and Sortino ratios. Editable by admins (existing UPDATE policy).

## 2. Security changes
- Revoke ALL from `anon` and `authenticated` on: analytics_permissions, analytics_settings,
  analytics_strategies, holding_strategy_allocations, holding_groupings, analytics_audit_log,
  analytics_lot_picks, analytics_dq_reviews, analytics_snapshots.
- Re-grant to `authenticated` exactly the designed rights (SELECT/INSERT/DELETE plus column-limited
  UPDATE; audit log SELECT only; snapshots SELECT/INSERT only).
- `analytics_dq_reviews`: a BEFORE UPDATE trigger now stamps decided_by = auth.uid() and
  decided_at = now() when a decision is edited, so the record shows who last decided.

## 3. Notes
1. No data is changed or removed.
2. Policies are unchanged; they continue to decide which rows each person may touch.
*/

ALTER TABLE analytics_settings ADD COLUMN IF NOT EXISTS risk_free_rate_pct numeric NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'analytics_settings_risk_free_range') THEN
    ALTER TABLE analytics_settings ADD CONSTRAINT analytics_settings_risk_free_range CHECK (risk_free_rate_pct >= 0 AND risk_free_rate_pct <= 25);
  END IF;
END $$;

REVOKE ALL ON analytics_permissions, analytics_settings, analytics_strategies, holding_strategy_allocations,
  holding_groupings, analytics_audit_log, analytics_lot_picks, analytics_dq_reviews, analytics_snapshots FROM anon, authenticated;

GRANT SELECT, INSERT, DELETE ON analytics_permissions TO authenticated;
GRANT UPDATE (fund_id, permission) ON analytics_permissions TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_settings TO authenticated;
GRANT UPDATE (base_currency, fiscal_year_start_month, lot_method, borrowing_limit_pct, concentration_limit_pct, four_eyes, benchmark_symbol, risk_free_rate_pct) ON analytics_settings TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_strategies TO authenticated;
GRANT UPDATE (name, description, target_weight_pct, sort_order, status) ON analytics_strategies TO authenticated;
GRANT SELECT, INSERT, DELETE ON holding_strategy_allocations TO authenticated;
GRANT UPDATE (quantity, unit_cost) ON holding_strategy_allocations TO authenticated;
GRANT SELECT, INSERT, DELETE ON holding_groupings TO authenticated;
GRANT UPDATE (asset_class, risk_level, investment_type) ON holding_groupings TO authenticated;
GRANT SELECT ON analytics_audit_log TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_lot_picks TO authenticated;
GRANT UPDATE (quantity) ON analytics_lot_picks TO authenticated;
GRANT SELECT, INSERT, DELETE ON analytics_dq_reviews TO authenticated;
GRANT UPDATE (decision, reason) ON analytics_dq_reviews TO authenticated;
GRANT SELECT, INSERT ON analytics_snapshots TO authenticated;

CREATE OR REPLACE FUNCTION analytics_dq_review_stamp() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  NEW.decided_by := auth.uid();
  NEW.decided_at := now();
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION analytics_dq_review_stamp() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS analytics_dq_reviews_stamp ON analytics_dq_reviews;
CREATE TRIGGER analytics_dq_reviews_stamp BEFORE UPDATE ON analytics_dq_reviews FOR EACH ROW EXECUTE FUNCTION analytics_dq_review_stamp();
