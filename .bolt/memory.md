# Project memory

## Product intent & audience

- Fund/portfolio management application with analytics built on top of Interactive Brokers holdings data.
- Primary users: fund owners and admins who manage strategies, allocations, team permissions, and settings; other team members have scoped access.
- Multi-tenant: access is scoped per company/fund, not global.

## Brand personality & voice

- Professional, compliance-oriented financial tool; tone is direct and informative.
- UI copy uses clear labels (e.g., "Unallocated", "Over-allocated") and explains constraints inline rather than silently preventing actions.

## Visual design & UX direction

- React + Vite + JSX, Tailwind CSS for styling, Lucide React for icons. No additional UI/icon packages unless explicitly requested.
- Menu-driven navigation; Portfolio Analytics added as a submenu item under Portfolio.
- Screen structure: sectioned layouts (Strategies & splits, Settings, Team access, Change history).
- Holdings list with click-to-split interaction; bar visualizations show strategy share vs. target.
- Settings screens pre-fill defaults; permission matrices use tick boxes per person per fund.
- Access is enforced at the system level (blocked, not hidden) for unauthorized users.

## Decisions, constraints & rationale

- Database schema added for permissions, settings, strategies, allocations, groupings, and audit trail. Tenants table reference corrected during setup.
- Five standard strategies are predefined; each holding can be split across them with quantity validation (cannot exceed fund holdings).
- Default fund settings seeded: AUD, July–June financial year, FIFO accounting, 25% borrowing limit, 5% concentration limit.
- Only owners/admins can change limits or manage team access.
- Nine configurable permissions per person, applicable to all funds or a single fund.
- Audit trail entries are permanent — no edit or delete.
- Second-person approval toggle exists but is off by default (user can enable in Settings).
- Membership-access check tightened to prevent probing other companies' membership.

## Open questions & assumptions

- Cash is excluded from strategy totals in current phase; planned for next stage along with gains, returns, and cash/liabilities allocation.
- App builds cleanly but has not been click-tested end-to-end; user asked to try it manually.
- Assumes Interactive Brokers holdings data is available and structured per share class.
- CRM Dashboard warning predates this work; not addressed.