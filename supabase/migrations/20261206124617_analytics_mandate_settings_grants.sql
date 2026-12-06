/*
# Allow editing the new mandate settings

1. Security
- Grants UPDATE on `analytics_settings.borrowing_measure` and `analytics_settings.warn_at_pct` to `authenticated`,
  matching the existing column-level grants. The existing owner/admin-only UPDATE policy still decides who may change them.
*/
GRANT UPDATE (borrowing_measure, warn_at_pct) ON analytics_settings TO authenticated;
