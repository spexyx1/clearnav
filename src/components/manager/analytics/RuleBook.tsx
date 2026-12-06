import { useMemo, useState } from 'react';
import { ChevronDown, Lock, Plus, Trash2 } from 'lucide-react';
import { GROUP_KINDS, METRICS, OPS, conditionText, decideRule, proposeRule, retireRule, type Condition, type GroupKind, type LiveRule, type Metric, type Op, type Result, type RuleRow } from '../../../lib/rules';
import { Button, Empty, Field, Modal, Pill, Section, Warning, day, input } from '../onboarding/ui';

interface Props {
  rules: RuleRow[]; builtins: LiveRule[]; results: Result[]; tenantId: string; fundId: string; userId: string; fourEyes: boolean;
  canEdit: boolean; canApprove: boolean; defaultWarnAt: number; names: Record<string, string>; onChanged: (msg: string) => void;
}

const STATUS_TONE: Record<RuleRow['status'], 'green' | 'amber' | 'slate' | 'red'> = { active: 'green', pending: 'amber', superseded: 'slate', rejected: 'red', retired: 'slate' };
const STATUS_TEXT: Record<RuleRow['status'], string> = { active: 'Live', pending: 'Waiting for approval', superseded: 'Replaced', rejected: 'Rejected', retired: 'Retired' };

type Draft = { ruleKey: string | null; base?: RuleRow };
type Decision = { row: RuleRow; kind: 'approve' | 'reject' | 'retire' };

export default function RuleBook({ rules, builtins, results, tenantId, fundId, userId, fourEyes, canEdit, canApprove, defaultWarnAt, names, onChanged }: Props) {
  const groups = useMemo(() => {
    const m = new Map<string, RuleRow[]>();
    for (const r of rules) m.set(r.rule_key, [...(m.get(r.rule_key) ?? []), r]);
    return [...m.values()].map((v) => v.sort((a, b) => b.version - a.version));
  }, [rules]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const breaches = (key: string) => results.filter((r) => r.rule.key === key && r.state === 'breach').length;
  const approaching = (key: string) => results.filter((r) => r.rule.key === key && r.state === 'approaching').length;
  const pendingCount = rules.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-4">
      <Section title="Limits from Settings" hint="These always run. Change the limits on the Settings tab (fund owners and admins only). A holding or borrowing level exactly at the limit is within it.">
        <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
          {builtins.map((b) => (
            <div key={b.key} className="px-5 py-3 flex items-start gap-3">
              <Lock className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm text-white">{b.name}</span><Pill tone="red">Breach</Pill></div>
                <p className="text-sm text-slate-400 mt-0.5">Breaches when {conditionText(b.conditions[0]).toLowerCase()}</p>
              </div>
              <BreachCount n={breaches(b.key)} near={approaching(b.key)} />
            </div>
          ))}
        </div>
      </Section>

      <Section title="Your rules" hint={`Combine up to five conditions that must all be true at once. Every new rule and every change waits for approval by someone with "Approve rules and limits"${fourEyes ? ', who must be a different person' : ''}. Old versions are kept.`}
        action={canEdit ? <Button onClick={() => setDraft({ ruleKey: null })}><Plus className="w-4 h-4" />New rule</Button> : undefined}>
        {pendingCount > 0 && canApprove && <div className="px-5 pb-3"><Warning>{pendingCount} rule change{pendingCount === 1 ? ' is' : 's are'} waiting for your decision.</Warning></div>}
        {!groups.length ? (
          <div className="px-5 pb-5"><Empty>No custom rules yet.{canEdit ? ' Add one to watch for things like a strategy drifting from its target while borrowing is high.' : ''}</Empty></div>
        ) : (
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {groups.map((versions) => {
              const live = versions.find((v) => v.status === 'active');
              const pending = versions.find((v) => v.status === 'pending');
              const head = pending ?? live ?? versions[0];
              const key = head.rule_key;
              const ownPending = !!pending && fourEyes && pending.created_by === userId;
              return (
                <div key={key} className="px-5 py-3">
                  <div className="flex flex-col sm:flex-row sm:items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-white">{(live ?? head).name}</span>
                        <Pill tone={(live ?? head).severity === 'breach' ? 'red' : 'amber'}>{(live ?? head).severity === 'breach' ? 'Breach' : 'Warning'}</Pill>
                        {live && <Pill tone="green">Live, version {live.version}</Pill>}
                        {!live && <Pill tone={STATUS_TONE[head.status]}>{STATUS_TEXT[head.status]}</Pill>}
                        {pending && live && <Pill tone="amber">Change waiting</Pill>}
                      </div>
                      {live ? <Conditions row={live} /> : <p className="text-xs text-slate-500 mt-1">Not checked until approved.</p>}
                    </div>
                    <div className="flex flex-wrap gap-2 shrink-0 items-center">
                      {live && <BreachCount n={breaches(key)} near={approaching(key)} />}
                      {canEdit && !pending && <Button tone="quiet" onClick={() => setDraft({ ruleKey: key, base: live ?? head })}>{live ? 'Change' : 'Propose again'}</Button>}
                      {canApprove && live && <Button tone="quiet" onClick={() => setDecision({ row: live, kind: 'retire' })}>Retire</Button>}
                      <button onClick={() => setOpen(open === key ? null : key)} aria-label="Show versions" className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition">
                        <ChevronDown className={`w-4 h-4 transition-transform ${open === key ? 'rotate-180' : ''}`} />
                      </button>
                    </div>
                  </div>

                  {pending && (
                    <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3">
                      <p className="text-xs text-amber-200">Version {pending.version} proposed by {names[pending.created_by] ?? 'a team member'}, {day(pending.created_at)}</p>
                      {pending.name !== live?.name && <p className="text-sm text-white mt-1">{pending.name}</p>}
                      <Conditions row={pending} />
                      {canApprove && (
                        <div className="flex flex-wrap items-center gap-2 mt-2">
                          <Button onClick={() => setDecision({ row: pending, kind: 'approve' })} disabled={ownPending} title={ownPending ? 'Someone else must approve your change' : undefined}>Approve</Button>
                          <Button tone="danger" onClick={() => setDecision({ row: pending, kind: 'reject' })}>Reject</Button>
                          {ownPending && <span className="text-xs text-slate-400">Second-person approval is on, so someone else must approve this.</span>}
                        </div>
                      )}
                    </div>
                  )}

                  {open === key && (
                    <ol className="mt-3 space-y-2 border-l border-slate-700 pl-4">
                      {versions.map((v) => (
                        <li key={v.id} className="text-xs text-slate-400">
                          <span className="text-slate-200">Version {v.version}</span> <Pill tone={STATUS_TONE[v.status]}>{STATUS_TEXT[v.status]}</Pill>
                          <span className="ml-2">proposed by {names[v.created_by] ?? 'a team member'} {day(v.created_at)}</span>
                          {v.decided_at && <span>, decided by {names[v.decided_by ?? ''] ?? 'a team member'} {day(v.decided_at)}</span>}
                          {v.decision_note && <span className="block text-slate-500">"{v.decision_note}"</span>}
                          <span className="block text-slate-500">{v.conditions.map(conditionText).join(' and ')}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Section>

      {draft && (
        <RuleEditor base={draft.base} defaultWarnAt={defaultWarnAt} onClose={() => setDraft(null)} onSave={async (name, description, conditions, severity, warnAt) => {
          await proposeRule(tenantId, fundId, draft.ruleKey, name, description, conditions, severity, warnAt);
          setDraft(null);
          onChanged('Rule sent for approval. It is not checked until someone approves it.');
        }} />
      )}
      {decision && (
        <DecisionModal decision={decision} onClose={() => setDecision(null)} onSave={async (note) => {
          if (decision.kind === 'retire') await retireRule(decision.row.id, note);
          else await decideRule(decision.row.id, decision.kind === 'approve', note);
          setDecision(null);
          onChanged(decision.kind === 'approve' ? 'Rule approved. It is now checked.' : decision.kind === 'reject' ? 'Change rejected. The previous version, if any, stays live.' : 'Rule retired. It is no longer checked.');
        }} />
      )}
    </div>
  );
}

function BreachCount({ n, near }: { n: number; near: number }) {
  if (n) return <Pill tone="red">{n} breaching</Pill>;
  if (near) return <Pill tone="amber">{near} approaching</Pill>;
  return <Pill tone="green">Within limit</Pill>;
}

function Conditions({ row }: { row: RuleRow }) {
  return (
    <>
      {row.description && <p className="text-sm text-slate-400 mt-1">{row.description}</p>}
      <ul className="mt-1 space-y-0.5">
        {row.conditions.map((c, i) => <li key={i} className="text-sm text-slate-300">{i > 0 && <span className="text-slate-500">and </span>}{conditionText(c)}</li>)}
      </ul>
      {row.warn_at_pct != null && <p className="text-xs text-slate-500 mt-1">Early warning at {row.warn_at_pct}% of the limit</p>}
    </>
  );
}

const METRIC_KEYS = Object.keys(METRICS) as Metric[];
type Row = { metric: Metric; op: Op; value: string; group: GroupKind };

function RuleEditor({ base, defaultWarnAt, onClose, onSave }: {
  base?: RuleRow; defaultWarnAt: number; onClose: () => void;
  onSave: (name: string, description: string, conditions: Condition[], severity: 'breach' | 'warning', warnAt: number | null) => Promise<void>;
}) {
  const [name, setName] = useState(base?.name ?? '');
  const [description, setDescription] = useState(base?.description ?? '');
  const [severity, setSeverity] = useState<'breach' | 'warning'>(base?.severity ?? 'breach');
  const [warnAt, setWarnAt] = useState(base?.warn_at_pct == null ? '' : String(base.warn_at_pct));
  const [rows, setRows] = useState<Row[]>(base?.conditions.map((c) => ({ metric: c.metric, op: c.op, value: String(c.value), group: c.group ?? 'asset_class' })) ?? [{ metric: 'holding.weight_pct', op: '>', value: '', group: 'asset_class' }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const scopes = new Set(rows.map((r) => METRICS[r.metric].scope).filter((s) => s !== 'fund'));
  const mixed = scopes.size > 1;
  const groupKinds = new Set(rows.filter((r) => r.metric === 'group.weight_pct').map((r) => r.group));
  const numberOk = (r: Row) => {
    const v = Number(r.value);
    if (r.value.trim() === '' || !Number.isFinite(v)) return false;
    if (r.metric === 'holding.has_stop') return ['0', '1'].includes(r.value.trim());
    if (r.metric === 'fund.holdings_count') return Number.isInteger(v) && v >= 0 && v <= 100000;
    return Math.abs(v) <= 1000;
  };
  const warnOk = warnAt.trim() === '' || (Number(warnAt) >= 50 && Number(warnAt) <= 99);
  const valid = name.trim().length >= 3 && rows.length >= 1 && rows.length <= 5 && rows.every(numberOk) && !mixed && groupKinds.size <= 1 && warnOk;
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setSaving(true);
    setError('');
    const conditions: Condition[] = rows.map((r) => (r.metric === 'group.weight_pct' ? { metric: r.metric, op: r.op, value: Number(r.value), group: r.group } : { metric: r.metric, op: r.op, value: Number(r.value) }));
    try { await onSave(name.trim(), description.trim(), conditions, severity, warnAt.trim() === '' ? null : Number(warnAt)); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.'); setSaving(false); }
  };

  return (
    <Modal title={base ? `Change "${base.name}"` : 'New rule'} onClose={onClose}>
      <Field label="Name"><input className={input} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Large holding while borrowing" /></Field>
      <Field label="Description" hint="Optional. Why the rule exists."><textarea className={`${input} min-h-[64px]`} maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="When all of these are true">
        <div className="space-y-2">
          {rows.map((r, i) => (
            <div key={i} className="flex flex-col sm:flex-row gap-2">
              <select className={`${input} sm:flex-1`} value={r.metric} onChange={(e) => set(i, { metric: e.target.value as Metric })}>
                {METRIC_KEYS.map((m) => <option key={m} value={m}>{METRICS[m].label}</option>)}
              </select>
              {r.metric === 'group.weight_pct' && (
                <select className={`${input} sm:w-40`} value={r.group} onChange={(e) => set(i, { group: e.target.value as GroupKind })} aria-label="Group by">
                  {(Object.keys(GROUP_KINDS) as GroupKind[]).map((g) => <option key={g} value={g}>by {GROUP_KINDS[g]}</option>)}
                </select>
              )}
              <select className={`${input} sm:w-36`} value={r.op} onChange={(e) => set(i, { op: e.target.value as Op })}>
                {(Object.keys(OPS) as Op[]).map((o) => <option key={o} value={o}>{OPS[o]}</option>)}
              </select>
              <div className="flex gap-2">
                <input className={`${input} sm:w-24`} inputMode="decimal" value={r.value} onChange={(e) => set(i, { value: e.target.value })} placeholder={r.metric === 'strategy.drift_pct' ? 'points' : r.metric === 'holding.has_stop' ? '0 or 1' : r.metric === 'fund.holdings_count' ? 'count' : '%'} aria-label="Value" />
                <button onClick={() => setRows(rows.filter((_, j) => j !== i))} disabled={rows.length === 1} aria-label="Remove condition" className="p-2 rounded-lg text-slate-400 hover:text-red-300 hover:bg-slate-800 disabled:opacity-30 transition">
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
          {rows.length < 5 && <Button tone="quiet" onClick={() => setRows([...rows, { metric: 'fund.loan_to_nlv_pct', op: '>', value: '', group: 'asset_class' }])}><Plus className="w-4 h-4" />Add condition</Button>}
        </div>
      </Field>
      {mixed && <Warning>A rule can check single holdings, strategies or groups, but only one of those at a time. Fund-wide figures can be combined with any of them.</Warning>}
      {groupKinds.size > 1 && <Warning>Use one kind of group per rule, for example asset class or risk level.</Warning>}
      <Field label="When it happens, record it as">
        <select className={input} value={severity} onChange={(e) => setSeverity(e.target.value as 'breach' | 'warning')}>
          <option value="breach">Breach</option>
          <option value="warning">Warning</option>
        </select>
      </Field>
      <Field label="Early warning at (% of the limit)" hint={`Optional. Leave blank to use the fund default of ${defaultWarnAt}%. Between 50 and 99.`}>
        <input className={input} inputMode="decimal" value={warnAt} onChange={(e) => setWarnAt(e.target.value)} placeholder={String(defaultWarnAt)} />
      </Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!valid}>Send for approval</Button>
      </div>
    </Modal>
  );
}

function DecisionModal({ decision, onClose, onSave }: { decision: Decision; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const required = decision.kind !== 'approve';
  const valid = !required || note.trim().length >= 3;
  const title = decision.kind === 'approve' ? 'Approve rule' : decision.kind === 'reject' ? 'Reject change' : 'Retire rule';
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(note.trim()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <div className="rounded-lg border border-slate-700 bg-slate-900/50 px-4 py-3">
        <p className="text-sm text-white">{decision.row.name} <span className="text-slate-500 ml-1">version {decision.row.version}</span></p>
        <Conditions row={decision.row} />
      </div>
      <Field label={required ? 'Reason' : 'Note'} hint={required ? 'Required.' : 'Optional.'}>
        <textarea className={`${input} min-h-[80px]`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button tone={decision.kind === 'approve' ? 'primary' : 'danger'} onClick={save} loading={saving} disabled={!valid}>{title}</Button>
      </div>
    </Modal>
  );
}
