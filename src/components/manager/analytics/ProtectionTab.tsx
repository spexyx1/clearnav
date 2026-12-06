import { useMemo, useState } from 'react';
import { Loader2, Lock, ShieldCheck, ShieldOff, ShieldQuestion, Target } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import { CHECK_VALID_DAYS, endProtection, isFresh, saveProtection, verifyProtection, type HoldingProtection, type ProtectionRow, type Tri } from '../../../lib/protection';
import type { OptionState } from '../../../lib/useOptionExposure';
import { Stat } from '../history/useFunds';
import { Button, Empty, Field, Modal, Pill, Section, day, input, today } from '../onboarding/ui';

interface Props {
  list: HoldingProtection[]; rows: ProtectionRow[]; optionState: OptionState; currency: string; asOf: string;
  tenantId: string; fundId: string; userId: string; fourEyes: boolean;
  canRecord: boolean; canVerify: boolean; names: Record<string, string>; onChanged: (msg: string) => void;
}

type Filter = 'all' | 'gaps' | 'unknown';
const TRI: Record<Tri, { label: string; tone: 'green' | 'red' | 'amber' }> = { yes: { label: 'Yes', tone: 'green' }, no: { label: 'No', tone: 'red' }, unknown: { label: 'Unknown', tone: 'amber' } };
type Editing = { row: ProtectionRow | null; symbol: string; kind: 'stop' | 'hedge' };

export default function ProtectionTab({ list, rows, optionState, currency, asOf, tenantId, fundId, userId, fourEyes, canRecord, canVerify, names, onChanged }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [open, setOpen] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [verifying, setVerifying] = useState<ProtectionRow | null>(null);
  const [ending, setEnding] = useState<ProtectionRow | null>(null);
  const t = today();
  const money = (v: number) => formatCurrency(v, currency, 0);

  const totals = useMemo(() => {
    const value = list.reduce((s, p) => s + Math.abs(p.holding.marketValue), 0);
    const stopped = list.filter((p) => p.stop === 'yes').reduce((s, p) => s + Math.abs(p.holding.marketValue), 0);
    const hedged = list.reduce((s, p) => s + Math.abs(p.holding.marketValue) * (p.coverPct / 100), 0);
    return { value, stopped, hedged, unknown: list.filter((p) => p.stop === 'unknown' || p.hedge === 'unknown').length, bare: list.filter((p) => p.stop === 'no' && p.hedge === 'no').length };
  }, [list]);
  const toCheck = rows.filter((r) => r.status === 'active' && !isFresh(r, t));
  const shown = list.filter((p) => filter === 'all' || (filter === 'gaps' ? p.stop === 'no' && p.hedge === 'no' : p.stop === 'unknown' || p.hedge === 'unknown'));
  const ended = rows.filter((r) => r.status === 'ended');
  const pct = (part: number) => (totals.value > 0 ? `${((part / totals.value) * 100).toFixed(1)}%` : '0%');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={Target} label="Value with a checked stop" value={pct(totals.stopped)} note={`${money(totals.stopped)} of ${money(totals.value)}`} />
        <Stat icon={ShieldCheck} label="Value covered by hedges" value={pct(totals.hedged)} note="Checked records and options held in the fund" />
        <Stat icon={ShieldOff} label="No stop and no hedge" value={String(totals.bare)} note={`Holding${totals.bare === 1 ? '' : 's'} with no protection`} warn={totals.bare > 0} />
        <Stat icon={ShieldQuestion} label="Unknown" value={String(totals.unknown)} note="Not counted as protected" warn={totals.unknown > 0} />
      </div>

      {toCheck.length > 0 && (
        <Section title="Waiting to be checked" hint={`Records only count once someone with "Approve rules & limits" confirms them with the broker. A check lasts ${CHECK_VALID_DAYS} days, and any change to a record clears it.`}>
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {toCheck.map((r) => {
              const own = fourEyes && r.updated_by === userId;
              return (
                <div key={r.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white">{r.symbol} <span className="text-slate-400">{describe(r)}</span></p>
                    <p className="text-xs text-slate-500 mt-0.5">{r.verified_at ? `Last checked ${day(r.verified_at)}, now out of date.` : `Recorded by ${names[r.updated_by] ?? 'a team member'} on ${day(r.updated_at)}, not yet checked.`}</p>
                  </div>
                  {canVerify && <Button tone="quiet" disabled={own} title={own ? 'Second-person approval is on, so someone else must check your change.' : undefined} onClick={() => setVerifying(r)}>Check with broker</Button>}
                </div>
              );
            })}
          </div>
        </Section>
      )}

      <Section title="Protection by holding" hint={`Holdings at ${day(asOf)}. Stops are recorded by hand because broker orders are not on the statement. Put options and calls against short positions held in the fund are found automatically and measured by their delta. Only checked protection counts.`}
        action={optionState.status === 'loading' ? <Pill tone="slate"><Loader2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5 animate-spin" />Measuring options</Pill> : undefined}>
        <div className="px-5 pb-3 flex flex-wrap items-center gap-1">
          {([['all', 'All holdings', list.length], ['gaps', 'No protection', totals.bare], ['unknown', 'Unknown', totals.unknown]] as const).map(([id, label, n]) => (
            <button key={id} onClick={() => setFilter(id)}
              className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${filter === id ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30' : 'text-slate-400 border border-transparent hover:text-white hover:bg-slate-800'}`}>
              {label} <span className="ml-1 text-slate-500 tabular-nums">{n}</span>
            </button>
          ))}
          {!canRecord && <span className="ml-auto text-xs text-slate-400 flex items-center gap-1"><Lock className="w-3.5 h-3.5" />Recording protection needs "Edit rules".</span>}
        </div>
        {optionState.status === 'error' && <p className="mx-5 mb-3 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">Option prices could not be looked up ({optionState.message}), so options held in the fund are shown as Unknown cover.</p>}
        {!shown.length ? <div className="px-5 pb-5"><Empty>{list.length ? 'Nothing here.' : 'No holdings on the latest statement.'}</Empty></div> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-y border-slate-800">
                  <th className="px-5 py-2.5 font-medium">Holding</th>
                  <th className="px-5 py-2.5 font-medium text-right">Value</th>
                  <th className="px-5 py-2.5 font-medium">Stop</th>
                  <th className="px-5 py-2.5 font-medium text-right">Distance to stop</th>
                  <th className="px-5 py-2.5 font-medium">Hedged</th>
                  <th className="px-5 py-2.5 font-medium text-right">Cover</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((p) => (
                  <Row key={p.holding.symbol} p={p} money={money} open={open === p.holding.symbol} onToggle={() => setOpen(open === p.holding.symbol ? null : p.holding.symbol)}
                    canRecord={canRecord} names={names} onAdd={(kind) => setEditing({ row: null, symbol: p.holding.symbol, kind })} onEdit={(row) => setEditing({ row, symbol: row.symbol, kind: row.kind })} onEnd={setEnding} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      {ended.length > 0 && (
        <Section title="Ended records" hint="Kept permanently so past protection can be traced.">
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {ended.slice(0, 50).map((r) => (
              <div key={r.id} className="px-5 py-2.5 text-sm">
                <span className="text-slate-200">{r.symbol}</span> <span className="text-slate-400">{describe(r)}</span>
                <span className="text-xs text-slate-500 ml-2">Ended {day(r.ended_at)} by {names[r.ended_by ?? ''] ?? 'a team member'}: "{r.end_note}"</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {editing && (
        <EditModal editing={editing} price={list.find((p) => p.holding.symbol === editing.symbol)?.price ?? null} onClose={() => setEditing(null)}
          onSave={async (v) => {
            await saveProtection(tenantId, fundId, editing.row?.id ?? null, { symbol: editing.symbol, kind: editing.kind, ...v });
            setEditing(null);
            onChanged(`${editing.kind === 'stop' ? 'Stop' : 'Hedge'} recorded for ${editing.symbol}. It counts once it has been checked with the broker.`);
          }} />
      )}
      {verifying && (
        <NoteModal title={`Check ${verifying.symbol} ${verifying.kind}`} summary={describe(verifying)} label="How was it checked?" hint='Required. For example "Seen in IB open orders, screenshot in shared drive".' button="Confirm checked" onClose={() => setVerifying(null)}
          onSave={async (note) => { await verifyProtection(verifying.id, note); setVerifying(null); onChanged(`${verifying.symbol} ${verifying.kind} checked. It now counts for ${CHECK_VALID_DAYS} days.`); }} />
      )}
      {ending && (
        <NoteModal title={`End ${ending.symbol} ${ending.kind}`} summary={describe(ending)} label="Why has it ended?" hint='Required. For example "Stop filled" or "Order cancelled". The record is kept.' button="End record" danger onClose={() => setEnding(null)}
          onSave={async (note) => { await endProtection(ending.id, note); setEnding(null); onChanged(`${ending.symbol} ${ending.kind} ended.`); }} />
      )}
    </div>
  );
}

function describe(r: ProtectionRow) {
  return r.kind === 'stop' ? `stop at ${r.stop_price}` : `hedge: ${r.instrument}, ${r.cover_pct}% cover`;
}

function Row({ p, money, open, onToggle, canRecord, names, onAdd, onEdit, onEnd }: {
  p: HoldingProtection; money: (v: number) => string; open: boolean; onToggle: () => void; canRecord: boolean; names: Record<string, string>;
  onAdd: (kind: 'stop' | 'hedge') => void; onEdit: (r: ProtectionRow) => void; onEnd: (r: ProtectionRow) => void;
}) {
  const t = today();
  return (
    <>
      <tr onClick={onToggle} className={`border-b border-slate-800/60 cursor-pointer transition-colors hover:bg-slate-800/30 ${open ? 'bg-slate-800/30' : ''}`}>
        <td className="px-5 py-2.5 text-slate-100">{p.holding.symbol}{p.holding.quantity < 0 && <span className="ml-2 text-xs text-slate-500">Short</span>}</td>
        <td className="px-5 py-2.5 text-right text-slate-300 tabular-nums">{money(p.holding.marketValue)}</td>
        <td className="px-5 py-2.5"><Pill tone={TRI[p.stop].tone} title={p.stopReason}>{TRI[p.stop].label}</Pill></td>
        <td className="px-5 py-2.5 text-right tabular-nums text-slate-300">{p.stopDistancePct == null ? '-' : `${p.stopDistancePct.toFixed(1)}%`}</td>
        <td className="px-5 py-2.5"><Pill tone={TRI[p.hedge].tone} title={p.hedgeReason}>{TRI[p.hedge].label}</Pill></td>
        <td className="px-5 py-2.5 text-right tabular-nums text-slate-300">{p.hedge === 'unknown' ? 'Unknown' : `${p.coverPct.toFixed(1)}%`}</td>
      </tr>
      {open && (
        <tr className="border-b border-slate-800/60 bg-slate-900/60">
          <td colSpan={6} className="px-5 py-4 space-y-3">
            <p className="text-xs text-slate-400">Stop: {p.stopReason} Hedge: {p.hedgeReason}</p>
            {p.options.map((o) => (
              <p key={o.line.symbol} className="text-sm text-slate-300">
                <span className="text-slate-100">{o.line.symbol}</span> held in the fund{' '}
                {o.coverPct == null ? <span className="text-amber-300">could not be measured{o.line.reason ? ` (${o.line.reason})` : ''}</span> : <>covers {o.coverPct.toFixed(1)}% by delta</>}
              </p>
            ))}
            {[...p.stops, ...p.hedges].map((r) => (
              <div key={r.id} className="flex flex-col sm:flex-row sm:items-center gap-2 text-sm">
                <div className="flex-1 text-slate-300">
                  {describe(r)}{r.note ? <span className="text-slate-500"> - {r.note}</span> : null}
                  <span className="block text-xs text-slate-500">{isFresh(r, t) ? `Checked ${day(r.verified_at)} by ${names[r.verified_by ?? ''] ?? 'a team member'}: "${r.evidence}"` : r.verified_at ? `Check from ${day(r.verified_at)} is out of date` : 'Not yet checked'}</span>
                </div>
                {canRecord && <div className="flex gap-2"><Button tone="quiet" onClick={() => onEdit(r)}>Change</Button><Button tone="danger" onClick={() => onEnd(r)}>End</Button></div>}
              </div>
            ))}
            {canRecord && <div className="flex gap-2"><Button tone="quiet" onClick={() => onAdd('stop')}>Record a stop</Button><Button tone="quiet" onClick={() => onAdd('hedge')}>Record a hedge held elsewhere</Button></div>}
          </td>
        </tr>
      )}
    </>
  );
}

function EditModal({ editing, price, onClose, onSave }: {
  editing: Editing; price: number | null; onClose: () => void;
  onSave: (v: { stopPrice: number | null; coverPct: number | null; instrument: string | null; note: string }) => Promise<void>;
}) {
  const r = editing.row;
  const [stop, setStop] = useState(r?.stop_price != null ? String(r.stop_price) : '');
  const [cover, setCover] = useState(r?.cover_pct != null ? String(r.cover_pct) : '');
  const [instrument, setInstrument] = useState(r?.instrument ?? '');
  const [note, setNote] = useState(r?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const isStop = editing.kind === 'stop';
  const s = Number(stop), c = Number(cover);
  const valid = isStop ? stop.trim() !== '' && Number.isFinite(s) && s > 0 : cover.trim() !== '' && Number.isFinite(c) && c > 0 && c <= 100 && instrument.trim().length > 0;
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave({ stopPrice: isStop ? s : null, coverPct: isStop ? null : c, instrument: isStop ? null : instrument.trim(), note: note.trim() }); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title={`${r ? 'Change' : 'Record'} ${isStop ? 'stop' : 'hedge'} for ${editing.symbol}`} onClose={onClose}>
      {r?.verified_at && <p className="text-sm text-amber-200">Saving a change clears the broker check, so it will need checking again.</p>}
      {isStop ? (
        <Field label="Stop price" hint={price != null ? `In the holding's own currency. Latest statement price about ${price.toPrecision(6)}.` : "In the holding's own currency."}>
          <input className={input} inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} />
        </Field>
      ) : (
        <>
          <Field label="What is the hedge?" hint="For example a put held at another broker, or a short future."><input className={input} maxLength={120} value={instrument} onChange={(e) => setInstrument(e.target.value)} /></Field>
          <Field label="Share of the holding covered (%)" hint="Up to 100."><input className={input} inputMode="decimal" value={cover} onChange={(e) => setCover(e.target.value)} /></Field>
        </>
      )}
      <Field label="Note" hint="Optional."><textarea className={`${input} min-h-[64px]`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving} disabled={!valid}>Save</Button>
      </div>
    </Modal>
  );
}

function NoteModal({ title, summary, label, hint, button, danger, onClose, onSave }: {
  title: string; summary: string; label: string; hint: string; button: string; danger?: boolean; onClose: () => void; onSave: (note: string) => Promise<void>;
}) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(note.trim()); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <p className="text-sm text-slate-300">{summary}</p>
      <Field label={label} hint={hint}><textarea className={`${input} min-h-[80px]`} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button tone={danger ? 'danger' : 'primary'} onClick={save} loading={saving} disabled={note.trim().length < 3}>{button}</Button>
      </div>
    </Modal>
  );
}
