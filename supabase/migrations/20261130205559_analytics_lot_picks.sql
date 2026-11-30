/*
# Specific-identification lot choices

1. Plain English
   When a fund uses "specific identification", a manager chooses which purchase lots each sale came out of.
   This table stores those choices. Keys are stable text fingerprints of the trades (class, symbol, date,
   direction, quantity, price) so they survive statement re-imports, which re-create trade rows.

2. New Tables
   - `analytics_lot_picks`
     - `id` uuid primary key
     - `tenant_id` company (platform_tenants)
     - `fund_id` fund
     - `symbol` holding symbol
     - `sale_key` fingerprint of the closing trade
     - `lot_key` fingerprint of the opening lot chosen
     - `quantity` how much of the sale comes from that lot (> 0)
     - `updated_by`, `updated_at`

3. Security
   - RLS enabled. Read needs "View analytics"; add/change/remove needs "Edit strategies & allocations".
   - Insert also checks the fund belongs to the same company.
   - Every change is written to the analytics audit log.
*/

CREATE TABLE IF NOT EXISTS analytics_lot_picks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  symbol text NOT NULL CHECK (length(trim(symbol)) BETWEEN 1 AND 64),
  sale_key text NOT NULL CHECK (length(sale_key) BETWEEN 1 AND 300),
  lot_key text NOT NULL CHECK (length(lot_key) BETWEEN 1 AND 300),
  quantity numeric(28,10) NOT NULL CHECK (quantity > 0),
  updated_by uuid DEFAULT auth.uid(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, sale_key, lot_key)
);
CREATE INDEX IF NOT EXISTS analytics_lot_picks_tenant_idx ON analytics_lot_picks (tenant_id);

ALTER TABLE analytics_lot_picks ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, DELETE ON analytics_lot_picks TO authenticated;
GRANT UPDATE (quantity) ON analytics_lot_picks TO authenticated;

DROP TRIGGER IF EXISTS analytics_lot_picks_touch ON analytics_lot_picks;
CREATE TRIGGER analytics_lot_picks_touch BEFORE UPDATE ON analytics_lot_picks FOR EACH ROW EXECUTE FUNCTION analytics_touch();
DROP TRIGGER IF EXISTS analytics_lot_picks_audit ON analytics_lot_picks;
CREATE TRIGGER analytics_lot_picks_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_lot_picks FOR EACH ROW EXECUTE FUNCTION analytics_audit();

DROP POLICY IF EXISTS "Analytics viewers can read lot picks" ON analytics_lot_picks;
CREATE POLICY "Analytics viewers can read lot picks" ON analytics_lot_picks FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Allocation editors can add lot picks" ON analytics_lot_picks;
CREATE POLICY "Allocation editors can add lot picks" ON analytics_lot_picks FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations')
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_lot_picks.tenant_id));

DROP POLICY IF EXISTS "Allocation editors can update lot picks" ON analytics_lot_picks;
CREATE POLICY "Allocation editors can update lot picks" ON analytics_lot_picks FOR UPDATE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'))
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));

DROP POLICY IF EXISTS "Allocation editors can delete lot picks" ON analytics_lot_picks;
CREATE POLICY "Allocation editors can delete lot picks" ON analytics_lot_picks FOR DELETE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'edit_allocations'));
