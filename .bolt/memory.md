# Project memory

## Product intent & audience

- Fund/portfolio management application with analytics on Interactive Brokers holdings data.
- Primary users: fund owners and admins managing strategies, allocations, permissions, settings; other team members have scoped access.
- Multi-tenant; access scoped per company/fund. Base reporting currency: AUD.
- Funds define mandates (limits/guidelines), apply/edit them, get notified on drift.

## Brand personality & voice

- Professional, compliance-oriented; direct, informative copy.
- Inline labels explain state rather than blocking: "Unallocated", "Over-allocated", "Unknown", "Escalated", "Could not check", "Approaching".

## Visual design & UX direction

- React + Vite + JSX, Tailwind CSS, Lucide React icons; no extra UI/icon packages unless requested.
- Menu-driven navigation; Portfolio Analytics submenu under Portfolio with tabs: Performance, Gains & lots, Allocation & exposure, Rules & breaches, Stops & hedges.
- Sectioned screen layouts; holdings list with click-to-split; bar visualizations of strategy share vs target; settings pre-fill defaults; permission matrices as tick boxes per person per fund.
- Access enforced at system level (blocked, not hidden).
- Currency switch (AUD vs statement currency, default AUD) atop Portfolio Analytics; applies across tabs.
- Stops & hedges tab: per-holding stop presence, hedge status (Yes/No/Unknown), distance to stop, covered portion.
- Mandate UX (built): Rules & breaches opens on a "Mandate" view listing every guideline with current reading and status (Within / Approaching / Breach / Could not check) plus summary counts; "Approaching" badge; early-warning field in rule editor; per-card icons (Stat icon).

## Decisions, constraints & rationale

- Schema for permissions, settings, strategies, allocations, groupings, audit trail, stops/hedges; tenants table reference corrected.
- Five standard strategies; splits validated against fund holdings. Default settings: AUD, July–June FY, FIFO, 25% borrowing, 5% concentration.
- Only owners/admins change limits or team access; nine permissions per person, per all/single funds.
- Audit trail permanent; second-person approval toggle off by default. Membership-access check hardened.
- AUD conversion via daily Yahoo Finance FX: balances at own date, flows at movement date, lots at trade date, income at month-end; AUD returns include currency movement; FX failure → notice, figures stay in statement currency.
- Rules & breaches: 5% concentration and 25% borrowing always run; at-limit counts as within; custom rules up to five AND-ed conditions with versioned approvals; changes via secure server-side functions; breach lifecycle New → Acknowledged → Investigating → Approved exception → Resolved with notes; exceptions ≤1 year; escalation display-only (3/7/10 days); re-resolved breaches resurface; missing figures = "Unknown"/"Could not check", never passing.
- Stops & hedges: hedges auto-detected from options (put on owned / call on short); unpriceable → "Unknown"; manual stops/outside hedges need "Edit rules" permission; approval check valid 31 days, edits clear it; price at/below stop → "Unknown"; rules can reference protection.
- **Mandates — phase 1 implemented (rules engine extended, not a second system):**
  - Borrowing measure choice per fund: net value, total assets, or both (settles earlier open question).
  - Early-warning zone at 80% of limit (default, owner/admin configurable in Settings; per-guideline override possible).
  - New guideline types: group limits (asset class, risk, investment type), max holdings count, option exposure limits — atop existing cash/strategy/borrowing/protection checks; approval flow unchanged.
  - Mandate versions kept with author/timestamp; template apply/diff, drift trends, notifications, and trade checks are planned next phases.
  - Constraint: IB statements show trades post-execution — mandates flag, not block; "what if" check covers pre-trade testing.
- Settings saves via per-column permissions; new columns added accordingly; change-history labels updated.

## Open questions & assumptions

- Awaiting user answers (asked): (1) do template updates flow to applied funds after approval, or does each fund keep its copy until manually updated? (2) who receives alerts — owners/admins only, all fund access, or external parties (e.g., compliance consultant)?
- Is 80% default early-warning threshold acceptable vs per-guideline configurability (per-guideline override built, default pending confirmation)?
- Stops & hedges and Rules & breaches screens untested with real fund data; AUD conversion verified on samples only.
- Cash excluded from strategy totals this phase; next: gains, returns, cash/liabilities allocation.
- Next planned phases: templates, bell + email notifications, trade checks on statement arrival, "what if" check; option exposure notional/delta figures; holding back suspect statement data.
- Assumes IB holdings data structured per share class. CRM Dashboard warning predates this work; not addressed.