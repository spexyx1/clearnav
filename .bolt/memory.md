# Project memory

## Product intent & audience

- Fund/portfolio management application with analytics built on top of Interactive Brokers holdings data.
- Primary users: fund owners and admins who manage strategies, allocations, team permissions, and settings; other team members have scoped access.
- Multi-tenant: access is scoped per company/fund, not global.
- Base reporting currency: AUD.
- Funds should be able to define their own mandates (limits/guidelines), apply them to funds, edit them, and receive notifications when drifting from guidelines — user has confirmed this direction.

## Brand personality & voice

- Professional, compliance-oriented financial tool; tone is direct and informative.
- UI copy uses clear labels ("Unallocated", "Over-allocated", "Unknown", "Escalated", "Could not check", "Approaching") and explains constraints inline rather than silently preventing actions.

## Visual design & UX direction

- React + Vite + JSX, Tailwind CSS, Lucide React icons; no extra UI/icon packages unless requested.
- Menu-driven navigation; Portfolio Analytics is a submenu under Portfolio with tabs: Performance, Gains & lots, Allocation & exposure, Rules & breaches, Stops & hedges.
- Screen structure: sectioned layouts (Strategies & splits, Settings, Team access, Change history).
- Holdings list with click-to-split; bar visualizations show strategy share vs. target.
- Settings screens pre-fill defaults; permission matrices use tick boxes per person per fund.
- Access enforced at system level (blocked, not hidden).
- Currency switch (AUD vs statement currency, default AUD) at top of Portfolio Analytics when currencies differ; applies across all tabs together.
- Stops & hedges tab: per holding, stop presence and hedge status as Yes/No/Unknown, distance from price to stop, and covered portion.
- Planned mandate UX: "Mandate" section under Rules & breaches listing guidelines in plain words with current reading; trend indicators (getting closer / steady / moving away); "approaching" zone shown before breach; template application with diff view showing where a fund differs from template; notification bell in manager portal; per-person alert preferences (which alerts, which funds, immediate vs daily summary).

## Decisions, constraints & rationale

- Database schema for permissions, settings, strategies, allocations, groupings, audit trail, stops/hedges; tenants table reference corrected during setup.
- Five standard strategies predefined; holdings split across them with quantity validation (cannot exceed fund holdings).
- Default fund settings seeded: AUD, July–June FY, FIFO, 25% borrowing limit, 5% concentration limit.
- Only owners/admins can change limits or manage team access. Nine configurable permissions per person, per all funds or single fund.
- Audit trail entries permanent — no edit/delete. Second-person approval toggle exists, off by default.
- Membership-access check tightened to prevent probing other companies' membership.
- AUD conversion via daily FX rates from Yahoo Finance: balances at own date; money in/out at movement date; lot costs/proceeds at trade date; dividends/interest/costs at month-end rate. AUD returns include currency movement. Broker check vs IB realised gains only valid in statement currency. FX fetch failure → notice, figures stay in statement currency.
- Rules & breach register:
  - 5% single-holding and 25% borrowing limits always run; at-limit counts as within limit.
  - Custom rules: up to five AND-ed conditions; changes require approval; old versions retained.
  - Rule and breach status changes go through secure server-side functions with permission checks, not direct edits.
  - Breach lifecycle: New → Acknowledged → Investigating → Approved exception → Resolved; every change needs a note.
  - Approved exceptions need end date within a year; breach stays listed until then.
  - Escalation thresholds (display-only): New >3 days, Acknowledged >7, Investigating >10.
  - Re-resolved breaches resurface; missing figures show rule as "Unknown", not passing.
- Stops & hedges:
  - Hedges auto-detected from options: put on owned holding or call on short counts toward cover; unpriceable options → cover "Unknown", not zero.
  - Stops and outside hedges entered manually; "Edit rules" permission required; ended records kept permanently; every change in Change history.
  - Only approved protection counts: "Approve rules & limits" holders must verify with broker and record how; check valid 31 days; edits clear it; unchecked/expired → "Unknown".
  - Price at/below stop → stop shows "Unknown" (order may have filled).
  - Rules can reference protection (e.g., ">4% holding with no stop"); Unknown holdings listed as "Could not check", not passing.
  - Options identified via Interactive Brokers option naming convention (matched against test data).
- Mandates plan (agreed direction):
  - Mandate versions kept with author/timestamp so rules in force on any date can be shown; changes go through existing approval flow.
  - Owners/admins choose borrowing measure: total assets, net value, or both — resolves earlier open question.
  - Guideline types: min/max ranges (cash, strategy vs target), group limits (asset class, risk, investment type), banned holdings/types, max holdings count, option exposure limits, protection guidelines. Each can be hard limit (Breach) or soft guideline (Warning).
  - Mandate templates saved and applied to multiple funds; each fund can adjust its copy; template updates offered to push to funds, each still through approval.
  - Drift: "approaching" zone (~80% of limit default), per-guideline trend, new trades checked against mandate when statements arrive with flagging of trades that caused/worsened breaches; "what if" check for planned trades.
  - Notifications: bell in portal + email via existing email service at existing escalation timings; server-side checks on statement arrival and daily so alerts fire without anyone opening the screen; log of every alert sent; alerts only to people with access to that fund.
  - Stated constraint: IB statements show trades only after execution — mandates can flag soon after, not block at broker; "what if" check covers pre-trade testing.

## Open questions & assumptions

- Mandate template updates: flow to applied funds automatically (after approval), or each fund keeps its copy until updated manually?
- Default alert recipients: owners/admins only or anyone with fund access? Can external parties (e.g., compliance consultant) receive alerts?
- Early-warning threshold: 80% of limit default, or per-guideline configurable?
- Stops & hedges screen untested with real fund data; AUD conversion maths verified on samples only; Rules & breaches screens untested with real statements.
- Cash excluded from strategy totals this phase; planned next along with gains, returns, cash/liabilities allocation.
- Next planned: email alerts (escalation currently display-only), option exposure figures (notional and delta), holding back suspect statement data with dated copies.
- Assumes IB holdings data available and structured per share class.
- CRM Dashboard warning predates this work; not addressed.