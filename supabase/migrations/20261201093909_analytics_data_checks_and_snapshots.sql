/*
# Data-quality reviews and point-in-time snapshots

1. Plain English
   The analytics screens run automatic checks on each month of Interactive Brokers data (missing prices,
   missing exchange rates, values that do not reconcile, breaks between months, sudden price jumps).
   A month with a failed check is "held for review": its results are treated as provisional until a
   person with "Approve data fixes" releases the check with a written reason, or confirms the hold.
   Snapshots are frozen, dated copies of the fund's results, so later restatements can be seen.

2. New Tables
   - `analytics_dq_reviews`: one decision per detected check
     - `id`, `tenant_id` (platform_tenants), `fund_id` (funds)
     - `issue_key` stable fingerprint of the check (kind, month, class, symbol)
     - `decision` 'released' (accepted as correct) or 'held' (confirmed wrong, keep holding)
     - `reason` required explanation (3-1000 characters)
     - `decided_by` (defaults to the signed-in user), `decided_at`
   - `analytics_snapshots`: frozen copies of results
     - `id`, `tenant_id`, `fund_id`
     - `as_of_month` (YYYY-MM) last month covered, `currency` currency the figures are in
     - `figures` jsonb copy of month table, period returns, balance, exposure and holdings (max 2 MB)
     - `note` optional label, `created_by` (defaults to the signed-in user), `created_at`

3. Security
   - RLS on both tables. Reading needs "View analytics".
   - Reviews: add, change and remove need "Approve data fixes"; insert checks the fund belongs to the company.
     Only `decision` and `reason` can be updated.
   - Snapshots: taking one needs "Export reports". Snapshots are permanent: no UPDATE or DELETE grant is
     given, and the update/delete policies deny everything.
   - Every change to either table is written to the analytics audit log.

4. Notes
   1. `decided_by` and `created_by` are set by the database from the signed-in user and cannot be supplied
      differently (insert check compares them with auth.uid()).
*/

CREATE TABLE IF NOT EXISTS analytics_dq_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  issue_key text NOT NULL CHECK (length(issue_key) BETWEEN 1 AND 300),
  decision text NOT NULL CHECK (decision IN ('released', 'held')),
  reason text NOT NULL CHECK (length(trim(reason)) BETWEEN 3 AND 1000),
  decided_by uuid NOT NULL DEFAULT auth.uid(),
  decided_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (fund_id, issue_key)
);
CREATE INDEX IF NOT EXISTS analytics_dq_reviews_tenant_idx ON analytics_dq_reviews (tenant_id);

CREATE TABLE IF NOT EXISTS analytics_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES platform_tenants(id) ON DELETE CASCADE,
  fund_id uuid NOT NULL REFERENCES funds(id) ON DELETE CASCADE,
  as_of_month text NOT NULL CHECK (as_of_month ~ '^\d{4}-\d{2}$'),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  figures jsonb NOT NULL CHECK (jsonb_typeof(figures) = 'object' AND pg_column_size(figures) <= 2097152),
  note text CHECK (note IS NULL OR length(note) <= 300),
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS analytics_snapshots_fund_idx ON analytics_snapshots (fund_id, created_at DESC);
CREATE INDEX IF NOT EXISTS analytics_snapshots_tenant_idx ON analytics_snapshots (tenant_id);

ALTER TABLE analytics_dq_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE analytics_snapshots ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, DELETE ON analytics_dq_reviews TO authenticated;
GRANT UPDATE (decision, reason) ON analytics_dq_reviews TO authenticated;
GRANT SELECT, INSERT ON analytics_snapshots TO authenticated;

DROP TRIGGER IF EXISTS analytics_dq_reviews_audit ON analytics_dq_reviews;
CREATE TRIGGER analytics_dq_reviews_audit AFTER INSERT OR UPDATE OR DELETE ON analytics_dq_reviews FOR EACH ROW EXECUTE FUNCTION analytics_audit();
DROP TRIGGER IF EXISTS analytics_snapshots_audit ON analytics_snapshots;
CREATE TRIGGER analytics_snapshots_audit AFTER INSERT ON analytics_snapshots FOR EACH ROW EXECUTE FUNCTION analytics_audit();

DROP POLICY IF EXISTS "Analytics viewers can read data reviews" ON analytics_dq_reviews;
CREATE POLICY "Analytics viewers can read data reviews" ON analytics_dq_reviews FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Data approvers can add data reviews" ON analytics_dq_reviews;
CREATE POLICY "Data approvers can add data reviews" ON analytics_dq_reviews FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'approve_data_fixes')
  AND decided_by = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_dq_reviews.tenant_id));

DROP POLICY IF EXISTS "Data approvers can update data reviews" ON analytics_dq_reviews;
CREATE POLICY "Data approvers can update data reviews" ON analytics_dq_reviews FOR UPDATE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'approve_data_fixes'))
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'approve_data_fixes'));

DROP POLICY IF EXISTS "Data approvers can delete data reviews" ON analytics_dq_reviews;
CREATE POLICY "Data approvers can delete data reviews" ON analytics_dq_reviews FOR DELETE TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'approve_data_fixes'));

DROP POLICY IF EXISTS "Analytics viewers can read snapshots" ON analytics_snapshots;
CREATE POLICY "Analytics viewers can read snapshots" ON analytics_snapshots FOR SELECT TO authenticated
USING (has_analytics_permission(tenant_id, fund_id, 'view_analytics'));

DROP POLICY IF EXISTS "Report exporters can take snapshots" ON analytics_snapshots;
CREATE POLICY "Report exporters can take snapshots" ON analytics_snapshots FOR INSERT TO authenticated
WITH CHECK (has_analytics_permission(tenant_id, fund_id, 'export_reports')
  AND created_by = (SELECT auth.uid())
  AND EXISTS (SELECT 1 FROM funds f WHERE f.id = fund_id AND f.tenant_id = analytics_snapshots.tenant_id));

DROP POLICY IF EXISTS "Snapshots cannot be changed" ON analytics_snapshots;
CREATE POLICY "Snapshots cannot be changed" ON analytics_snapshots FOR UPDATE TO authenticated
USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "Snapshots cannot be deleted" ON analytics_snapshots;
CREATE POLICY "Snapshots cannot be deleted" ON analytics_snapshots FOR DELETE TO authenticated
USING (false);
