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
- Mandate UX: Rules & breaches opens on a "Mandate" view listing every guideline with current reading and status (Within / Approaching / Breach / Could not check) plus summary counts; "Approaching" badge; per-card icons (Stat icon).
- Drift alert UX (built): notification bell atop Portfolio Analytics with unread alert counts; per-guideline trend indicator (moving closer / steady / moving away); alert log view under Rules & breaches showing recipients and email delivery status; per-person email preferences screen.

## Decisions, constraints & rationale

- Schema for permissions, settings, strategies, allocations, groupings, audit trail, stops/hedges, mandates, alerts; tenants table reference corrected.
- Five standard strategies; splits validated against fund holdings. Default settings: AUD, July–June FY, FIFO, 25% borrowing, 5% concentration.
- Only owners/admins change limits or team access; nine permissions per person, per all/single funds. Audit trail permanent; second-person approval toggle off by default.
- AUD conversion via daily Yahoo Finance FX: balances at own date, flows at movement date, lots at trade date, income at month-end; AUD returns include currency movement; FX failure → notice, figures stay in statement currency.
- Rules & breaches: 5% concentration and 25% borrowing always run; at-limit counts as within; custom rules up to five AND-ed conditions with versioned approvals; changes via secure server-side functions; breach lifecycle New → Acknowledged → Investigating → Approved exception → Resolved with notes; exceptions ≤1 year; escalation display-only (3/7/10 days); re-resolved breaches resurface; missing figures = "Unknown"/"Could not check", never passing.
- **Mandates (phase 1, extended rules engine):** borrowing measured by net value, total assets, or both; early-warning zone 80% of limit (default, owner/admin configurable, per-guideline override); added group limits (asset class, risk, investment type), max holdings count, option exposure limits; versions kept with author/timestamp. IB statements show trades post-execution — mandates flag, not block; "what if" check planned for pre-trade testing.
- **Drift alerts (phase 2, built):** alerts on new breaches, approaching limits, returns within limits, escalations. Raised when someone opens fund analytics after a new statement — no background job yet. No alerts on held months. In-app bell + email (sent immediately for breaches/escalations). Each person chooses alert types, email all/none, and can mute individual funds. Alert log permanent (recipients + delivery status). Rule-ID format mismatch between storage and alert logic found in dry-run testing and fixed.
- Unanswered-question defaults adopted: alerts go to owners, admins and anyone with fund access (no external parties); each fund keeps its own copy of templates.
- Settings saves via per-column permissions; change-history labels updated.

## Open questions & assumptions

- User has not confirmed the adopted defaults: (1) template copies per fund vs auto-propagation after approval; (2) alert recipients — current default is owners/admins/all fund access, no external parties (e.g. compliance consultant).
- Is 80% default early-warning threshold acceptable? (Per-guideline override built; default pending confirmation.)
- Drift alerts, Stops & hedges and Rules & breaches screens untested with real fund data; no alert emails actually delivered yet; AUD conversion verified on samples only.
- Cash excluded from strategy totals this phase; next: gains, returns, cash/liabilities allocation.
- Next planned phases: background checking of funds (currently alert-only on open), mandate templates, "what if" pre-trade check, option exposure notional/delta figures, holding back suspect statement data.
- Assumes IB holdings data structured per share class. CRM Dashboard warning predates this work; not addressed.