# Project memory

## Product intent & audience

- Fund/portfolio management application with analytics built on top of Interactive Brokers holdings data.
- Primary users: fund owners and admins who manage strategies, allocations, team permissions, and settings; other team members have scoped access.
- Multi-tenant: access is scoped per company/fund, not global.
- Base reporting currency: AUD.

## Brand personality & voice

- Professional, compliance-oriented financial tool; tone is direct and informative.
- UI copy uses clear labels (e.g., "Unallocated", "Over-allocated", "Unknown", "Escalated") and explains constraints inline rather than silently preventing actions.

## Visual design & UX direction

- React + Vite + JSX, Tailwind CSS, Lucide React icons; no extra UI/icon packages unless requested.
- Menu-driven navigation; Portfolio Analytics is a submenu under Portfolio with tabs: Performance, Gains & lots, Allocation & exposure, Rules & breaches.
- Screen structure: sectioned layouts (Strategies & splits, Settings, Team access, Change history).
- Holdings list with click-to-split; bar visualizations show strategy share vs. target.
- Settings screens pre-fill defaults; permission matrices use tick boxes per person per fund.
- Access enforced at system level (blocked, not hidden).
- Currency switch (AUD vs statement currency, default AUD) at top of Portfolio Analytics when currencies differ; applies across all tabs together.
- Rules & breaches tab holds two views (rule list/editor and breach register), styled to match existing data-checks screens (notes, approval flows).

## Decisions, constraints & rationale

- Database schema for permissions, settings, strategies, allocations, groupings, audit trail; tenants table reference corrected during setup.
- Five standard strategies predefined; holdings split across them with quantity validation (cannot exceed fund holdings).
- Default fund settings seeded: AUD, July–June FY, FIFO, 25% borrowing limit, 5% concentration limit.
- Only owners/admins can change limits or manage team access. Nine configurable permissions per person, per all funds or single fund.
- Audit trail entries permanent — no edit/delete. Second-person approval toggle exists, off by default.
- Membership-access check tightened to prevent probing other companies' membership.
- AUD conversion via daily FX rates from Yahoo Finance: balances at own date; money in/out at movement date; lot costs/proceeds at trade date; dividends/interest/costs at month-end rate. AUD returns include currency movement. Broker check vs IB realised gains only valid in statement currency. FX fetch failure → notice, figures stay in statement currency.
- Rules & breach register (new stage):
  - 5% single-holding and 25% borrowing limits always run; at-limit counts as within limit.
  - Custom rules: up to five AND-ed conditions; changes require approval; old versions retained.
  - Rule and breach status changes go through secure server-side functions with permission checks, not direct edits.
  - Breach lifecycle: New → Acknowledged → Investigating → Approved exception → Resolved; every change needs a note.
  - Approved exceptions need end date within a year; breach stays listed until then.
  - Escalation thresholds (display-only): New >3 days, Acknowledged >7, Investigating >10.
  - Re-resolved breaches resurface; missing figures show rule as "Unknown", not passing.

## Open questions & assumptions

- Cash excluded from strategy totals this phase; planned next along with gains, returns, cash/liabilities allocation.
- Does the 25% borrowing limit apply to both measures (net value and total assets) or just one? — awaiting user answer.
- AUD conversion maths verified on samples, not yet tested on screen with real statements; Rules & breaches screens also untested with real fund data.
- Next planned: stop-loss and hedge register, email alerts (escalation currently display-only), option exposure figures (notional and delta), holding back suspect statement data with dated copies.
- Assumes IB holdings data available and structured per share class.
- CRM Dashboard warning predates this work; not addressed.