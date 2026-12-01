import { useMemo, useState } from 'react';
import { Camera, History, Lock } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import { pct } from '../../../lib/portfolioReturns';
import { compareFigures, takeSnapshot, type Figures, type Snapshot } from '../../../lib/snapshots';
import { Button, Empty, Field, Modal, Pill, Section, Warning, day, input } from '../onboarding/ui';

interface Props {
  snapshots: Snapshot[]; current: Figures; currency: string; asOfMonth: string; heldMonths: string[];
  canTake: boolean; tenantId: string; fundId: string; names: Record<string, string>; onChanged: (msg: string) => void;
}

export default function SnapshotsTab({ snapshots, current, currency, asOfMonth, heldMonths, canTake, tenantId, fundId, names, onChanged }: Props) {
  const [taking, setTaking] = useState(false);
  const [open, setOpen] = useState<Snapshot | null>(null);
  const blocked = heldMonths.length > 0;

  return (
    <div className="space-y-4">
      <Section title="Snapshots" hint="A snapshot freezes the fund's results as they stand: monthly figures, period returns, fund value, exposure and holdings. Snapshots can never be changed or deleted, so you can see later if a past month was restated."
        action={canTake && asOfMonth ? <Button onClick={() => setTaking(true)} disabled={blocked} title={blocked ? 'Some months are held for review' : undefined}><Camera className="w-4 h-4 inline mr-1.5 -mt-0.5" />Take snapshot</Button> : undefined}>
        {blocked && (
          <div className="px-5 pb-3"><Warning>A snapshot cannot be taken while {heldMonths.length === 1 ? `${heldMonths[0]} is` : `${heldMonths.length} months are`} held for review. Release or fix the checks on the Data checks tab first.</Warning></div>
        )}
        {!canTake && <p className="px-5 pb-3 text-xs text-slate-400">Taking a snapshot needs the "Export reports" permission.</p>}
        {!snapshots.length ? (
          <div className="px-5 pb-5"><Empty>No snapshots yet.</Empty></div>
        ) : (
          <div className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {snapshots.map((s) => {
              const last = s.figures.months[s.figures.months.length - 1];
              return (
                <button key={s.id} onClick={() => setOpen(s)} className="w-full text-left px-5 py-3 flex items-center gap-4 hover:bg-slate-800/30 transition-colors">
                  <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white">Up to {s.as_of_month}{s.note ? <span className="text-slate-400"> · {s.note}</span> : null}</p>
                    <p className="text-xs text-slate-500">Taken {day(s.created_at)} by {names[s.created_by] ?? 'a team member'}</p>
                  </div>
                  <span className="text-right tabular-nums text-sm text-slate-200">
                    {last ? formatCurrency(last.closing, s.currency, 0) : '—'}
                    <span className="block text-xs text-slate-500">{s.currency}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Section>

      {taking && (
        <TakeModal asOfMonth={asOfMonth} currency={currency} onClose={() => setTaking(false)}
          onSave={async (note) => {
            await takeSnapshot(tenantId, fundId, asOfMonth, currency, current, note);
            setTaking(false);
            onChanged(`Snapshot of results up to ${asOfMonth} saved.`);
          }} />
      )}
      {open && <SnapshotModal snap={open} current={current} currency={currency} onClose={() => setOpen(null)} />}
    </div>
  );
}

function TakeModal({ asOfMonth, currency, onClose, onSave }: { asOfMonth: string; currency: string; onClose: () => void; onSave: (note: string) => Promise<void> }) {
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setSaving(true);
    setError('');
    try { await onSave(note); }
    catch (e) { console.error('take snapshot failed', e); setError('Could not save the snapshot. Please try again.'); setSaving(false); }
  };
  return (
    <Modal title="Take snapshot" onClose={onClose}>
      <p className="text-sm text-slate-400 leading-relaxed">This freezes the results up to <span className="text-white">{asOfMonth}</span> in <span className="text-white">{currency}</span>, as currently shown. It cannot be changed or deleted afterwards.</p>
      <Field label="Label (optional)" hint='For example "June quarter investor report".'>
        <input className={input} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      {error && <p className="text-sm text-red-300">{error}</p>}
      <div className="flex justify-end gap-2">
        <Button tone="quiet" onClick={onClose}>Cancel</Button>
        <Button onClick={save} loading={saving}>Save snapshot</Button>
      </div>
    </Modal>
  );
}

function SnapshotModal({ snap, current, currency, onClose }: { snap: Snapshot; current: Figures; currency: string; onClose: () => void }) {
  const money = (v: number) => formatCurrency(v, snap.currency, 0);
  const sameCcy = snap.currency === currency;
  const changes = useMemo(() => (sameCcy ? compareFigures(snap.figures, current, money, (v) => pct(v)) : []), [snap, current, sameCcy]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = snap.figures;
  return (
    <Modal title={`Snapshot up to ${snap.as_of_month}`} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3">
        {f.periods.map((p) => (
          <div key={p.key} className="rounded-lg border border-slate-700 bg-slate-900/50 px-3 py-2">
            <p className="text-xs text-slate-500">{p.label}</p>
            <p className="text-sm text-white tabular-nums">{pct(p.twr)}</p>
          </div>
        ))}
      </div>
      {f.balance && (
        <div className="text-sm text-slate-300 flex justify-between"><span>Fund value {day(f.balance.asOf)}</span><span className="tabular-nums text-white">{money(f.balance.nav)}</span></div>
      )}
      <div className="text-sm text-slate-300 flex justify-between"><span>Gross / net exposure</span><span className="tabular-nums text-white">{money(f.exposure.gross)} / {money(f.exposure.net)}</span></div>
      <div>
        <p className="text-sm text-white flex items-center gap-2 mb-2"><History className="w-4 h-4 text-cyan-400" />Changes since this snapshot</p>
        {!sameCcy ? (
          <p className="text-sm text-slate-400">This snapshot is in {snap.currency}. Switch the currency at the top to {snap.currency} to compare it with today's figures.</p>
        ) : !changes.length ? (
          <Pill tone="green">No past figures have changed</Pill>
        ) : (
          <div className="rounded-lg border border-amber-500/20 divide-y divide-slate-800/60 max-h-64 overflow-y-auto">
            {changes.map((c) => (
              <div key={c.label} className="px-3 py-2 text-sm flex justify-between gap-3">
                <span className="text-amber-200">{c.label}</span>
                <span className="tabular-nums text-slate-400 text-right">{c.then} <span className="text-slate-600">to</span> <span className="text-white">{c.now}</span></span>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="text-xs text-slate-500">{f.checks.released} released check{f.checks.released === 1 ? '' : 's'} and {f.checks.notices} notice{f.checks.notices === 1 ? '' : 's'} applied when taken.</p>
    </Modal>
  );
}
