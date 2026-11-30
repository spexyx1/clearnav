import { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, Layers, ListChecks, Scale, TrendingUp } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import { periodsOf, type FundMonth, type PeriodKey } from '../../../lib/portfolioReturns';
import { gainsFor, SOURCE_LABELS, type LotBook, type LotPick, type Sale } from '../../../lib/lots';
import { qty } from '../../../lib/analytics';
import { Stat } from '../history/useFunds';
import { Empty, Pill, Section, day } from '../onboarding/ui';
import LotPicker from './LotPicker';

interface Props {
  book: LotBook;
  months: FundMonth[];
  fiscalStart: number;
  currency: string;
  canEdit: boolean;
  tenantId: string;
  fundId: string;
  picks: LotPick[];
  onPicksChanged: (msg: string) => void;
}

const METHOD_LABELS = { FIFO: 'first in, first out', FILO: 'first in, last out', SPECIFIC: 'specific lots you choose' };
const tone = (v: number | null) => (v == null ? 'text-slate-500' : v > 0.005 ? 'text-emerald-300' : v < -0.005 ? 'text-red-300' : 'text-slate-300');
const CHECK_PILL: Record<Sale['check'], { tone: 'green' | 'red' | 'slate'; label: string }> = {
  match: { tone: 'green', label: 'Matches broker' },
  differs: { tone: 'red', label: 'Differs from broker' },
  not_comparable: { tone: 'slate', label: 'Not comparable' },
  no_broker: { tone: 'slate', label: 'No broker figure' },
};
const PAGE = 50;

export default function GainsTab({ book, months, fiscalStart, currency, canEdit, tenantId, fundId, picks, onPicksChanged }: Props) {
  const money = (v: number | null) => (v == null ? '—' : formatCurrency(v, currency, 0));
  const periods = useMemo(() => periodsOf(months, fiscalStart), [months, fiscalStart]);
  const rows = useMemo(() => periods.map((p) => {
    const g = gainsFor(book, p.months.map((m) => m.month));
    const change = g.unrealisedStart != null && g.unrealisedEnd != null ? g.unrealisedEnd - g.unrealisedStart : null;
    const total = p.bridge?.gain ?? null;
    return { p, g, change, total, other: change == null || total == null ? null : total - g.realised - change };
  }), [periods, book]);
  const [salesPeriod, setSalesPeriod] = useState<PeriodKey | 'ALL'>('FYTD');
  const [shown, setShown] = useState(PAGE);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [picking, setPicking] = useState<Sale | null>(null);

  const holdings = useMemo(() => {
    const map = new Map<string, { symbol: string; quantity: number; cost: number; value: number | null; lots: LotBook['open'] }>();
    book.open.forEach((l) => {
      const h = map.get(l.symbol) ?? { symbol: l.symbol, quantity: 0, cost: 0, value: 0, lots: [] };
      h.quantity += l.quantity;
      h.cost += l.cost;
      h.value = h.value == null || l.value == null ? null : h.value + l.value;
      h.lots.push(l);
      map.set(l.symbol, h);
    });
    return [...map.values()].sort((a, b) => Math.abs(b.value ?? b.cost) - Math.abs(a.value ?? a.cost));
  }, [book.open]);

  const sales = useMemo(() => {
    const p = periods.find((x) => x.key === salesPeriod);
    const set = p ? new Set(p.months.map((m) => m.month)) : null;
    return book.sales.filter((s) => !set || set.has(s.date.slice(0, 7))).sort((a, b) => b.date.localeCompare(a.date));
  }, [book.sales, periods, salesPeriod]);

  if (!months.length) return <Section title="Gains & lots"><Empty>No Interactive Brokers months yet. Load statements on the Fund Value screen first.</Empty></Section>;

  const fytd = rows.find((r) => r.p.key === 'FYTD');
  const itd = rows.find((r) => r.p.key === 'ITD');
  const latest = book.monthEnds[book.monthEnds.length - 1];
  const comparable = book.sales.filter((s) => s.check === 'match' || s.check === 'differs');
  const matched = comparable.filter((s) => s.check === 'match').length;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-2 text-sm text-slate-300 bg-slate-800/40 border border-slate-700 rounded-lg px-4 py-3">
        <Layers className="w-4 h-4 mt-0.5 shrink-0 text-cyan-400" />
        <span>Every purchase is tracked as its own lot. Sales are matched to lots using <span className="text-white">{METHOD_LABELS[book.method]}</span>, which you can change in Settings. Moving shares between your own classes, or receiving shares from an investor, never creates a gain.</span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={TrendingUp} label="Realised, this financial year" value={money(fytd?.g.realised ?? 0)} note={fytd ? `${money(fytd.g.longTerm)} from lots held over 12 months` : undefined} />
        <Stat icon={TrendingUp} label="Realised, since inception" value={money(itd?.g.realised ?? 0)} note={`${book.sales.length} closing trade${book.sales.length === 1 ? '' : 's'}`} />
        <Stat icon={Scale} label="Unrealised now" value={money(latest?.unrealised ?? null)} note={latest ? `Balance at ${day(latest.date)}` : undefined} warn={!!latest?.unpriced.length} />
        <Stat icon={ListChecks} label="Agrees with broker" value={comparable.length ? `${matched} of ${comparable.length}` : '—'}
          note={comparable.length ? (matched === comparable.length ? 'Every comparable sale matches' : `${comparable.length - matched} to look at`) : 'No comparable sales yet'} warn={matched < comparable.length} />
      </div>

      <Section title="Gains by period" hint="Realised gains are added up over the period. Unrealised gains are a balance at a date, so the table shows the balance at the start and end and the change between them; they are never added across months.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                {['Period', 'Realised', 'Unrealised at start', 'Unrealised at end', 'Change in unrealised', 'Other gains', 'Investment gains'].map((h, i) => (
                  <th key={h} className={`font-medium px-4 py-2 ${i ? 'text-right' : 'text-left pl-5'}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, g, change, total, other }) => (
                <tr key={p.key} className="border-b border-slate-800/60">
                  <td className="pl-5 px-4 py-3 text-white">{p.label}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${tone(g.realised)}`}>
                    {money(g.realised)}
                    {Math.abs(g.longTerm) > 0.5 && <span className="block text-xs text-slate-500">{money(g.longTerm)} held 12m+</span>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-300">{money(g.unrealisedStart)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-300">{money(g.unrealisedEnd)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${tone(change)}`}>{money(change)}</td>
                  <td className="px-4 py-3 text-right tabular-nums text-slate-400">{money(other)}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${tone(total)}`}>{money(total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-xs text-slate-500 px-5 py-3">Investment gains match the Performance tab. Other gains are the part not explained by lots, mostly currency moves on cash and anything the broker valued differently.</p>
      </Section>

      <Section title="Open lots" hint={`Closing balance at ${latest ? day(latest.date) : 'the latest statement'}. Click a holding to see each lot.`}>
        {!holdings.length ? <Empty>No open lots.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                  {['Holding', 'Quantity', 'Cost', 'Value', 'Unrealised', 'Lots'].map((h, i) => (
                    <th key={h} className={`font-medium px-4 py-2 ${i ? 'text-right' : 'text-left pl-5'}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {holdings.map((h) => {
                  const open = expanded === h.symbol;
                  const unreal = h.value == null ? null : h.value - h.cost;
                  return [
                    <tr key={h.symbol} onClick={() => setExpanded(open ? null : h.symbol)} className="border-b border-slate-800/60 cursor-pointer hover:bg-slate-800/40 transition-colors">
                      <td className="pl-5 px-4 py-3 text-white">
                        <span className="inline-flex items-center gap-1.5">{open ? <ChevronDown className="w-4 h-4 text-slate-500" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}{h.symbol}</span>
                        {h.quantity < 0 && <span className="ml-2"><Pill tone="amber">Short</Pill></span>}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300">{qty(h.quantity)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300">{money(h.cost)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-300">{h.value == null ? <Pill tone="amber">Not priced</Pill> : money(h.value)}</td>
                      <td className={`px-4 py-3 text-right tabular-nums ${tone(unreal)}`}>{money(unreal)}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-400">{h.lots.length}</td>
                    </tr>,
                    open && (
                      <tr key={`${h.symbol}-lots`} className="bg-slate-900/40 border-b border-slate-800/60">
                        <td colSpan={6} className="px-5 py-3">
                          <div className="space-y-1.5">
                            {[...h.lots].sort((a, b) => a.opened.localeCompare(b.opened)).map((l) => {
                              const days = latest ? Math.round((Date.parse(latest.date) - Date.parse(l.opened)) / 86_400_000) : 0;
                              const u = l.value == null ? null : l.value - l.cost;
                              return (
                                <div key={l.key} className="grid grid-cols-2 md:grid-cols-6 gap-2 items-center text-xs text-slate-400">
                                  <span className="text-slate-300">{day(l.opened)}</span>
                                  <span className="tabular-nums">{qty(l.quantity)} at {formatCurrency(l.cost / l.quantity, currency, 2)}</span>
                                  <span className="tabular-nums">Cost {money(l.cost)}</span>
                                  <span className={`tabular-nums ${tone(u)}`}>Unrealised {money(u)}</span>
                                  <span><Pill tone="slate">{SOURCE_LABELS[l.source]}</Pill></span>
                                  <span>{days > 365 ? <Pill tone="green">Held over 12 months</Pill> : <span>{days} days held</span>}</span>
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    ),
                  ];
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Realised sales" hint="Each sale or short cover, with the lots it closed. Where possible it is checked against the realised gain Interactive Brokers reports."
        action={(
          <div className="flex flex-wrap gap-1">
            {(['MTD', 'QTD', 'FYTD', 'ITD'] as const).map((k) => periods.find((p) => p.key === k)).filter(Boolean).map((p) => (
              <button key={p!.key} onClick={() => { setSalesPeriod(p!.key); setShown(PAGE); }}
                className={`px-2.5 py-1 rounded-md text-xs transition-colors ${salesPeriod === p!.key ? 'bg-cyan-500/15 text-cyan-300' : 'text-slate-400 hover:text-white hover:bg-slate-800'}`}>{p!.key === 'ITD' ? 'All' : p!.key === 'FYTD' ? 'This year' : p!.key === 'QTD' ? 'Quarter' : 'Month'}</button>
            ))}
          </div>
        )}>
        {!sales.length ? <Empty>No sales in this period.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                  {['Date', 'Holding', 'Quantity', 'Sold for', 'Cost', 'Gain', 'Check'].map((h, i) => (
                    <th key={h} className={`font-medium px-4 py-2 ${i >= 2 && i <= 5 ? 'text-right' : 'text-left'} ${i === 0 ? 'pl-5' : ''}`}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sales.slice(0, shown).map((s) => (
                  <tr key={s.key} className="border-b border-slate-800/60 hover:bg-slate-800/30 transition-colors">
                    <td className="pl-5 px-4 py-3 text-slate-400 whitespace-nowrap">{day(s.date)}</td>
                    <td className="px-4 py-3 text-white">
                      {s.symbol}
                      {s.short && <span className="ml-2"><Pill tone="amber">Short cover</Pill></span>}
                      {s.corporate && <span className="ml-2"><Pill tone="slate">Corporate action</Pill></span>}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-300">{qty(s.quantity)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-300">{money(s.proceeds)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-300">{money(s.cost)}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${tone(s.gain)}`}>{money(s.gain)}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Pill tone={CHECK_PILL[s.check].tone} title={s.checkReason}>{CHECK_PILL[s.check].label}</Pill>
                        {book.method === 'SPECIFIC' && (s.unchosen > 1e-8 ? <Pill tone="amber">Lots not chosen</Pill> : <Pill tone="cyan">Lots chosen</Pill>)}
                        {book.method === 'SPECIFIC' && canEdit && !s.corporate && (
                          <button onClick={() => setPicking(s)} className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors">Choose lots</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {sales.length > shown && (
              <div className="px-5 py-3 text-center">
                <button onClick={() => setShown((n) => n + PAGE)} className="text-sm text-cyan-400 hover:text-cyan-300 transition-colors">Show {Math.min(PAGE, sales.length - shown)} more of {sales.length - shown}</button>
              </div>
            )}
          </div>
        )}
      </Section>

      {book.transfersOut.length > 0 && (
        <Section title="Shares sent out" hint="Shares transferred to another fund or back to an investor. They leave at their cost, so no gain is recorded.">
          <div className="divide-y divide-slate-800/60">
            {book.transfersOut.map((t, i) => (
              <div key={i} className="flex flex-wrap justify-between gap-2 px-5 py-2.5 text-sm">
                <span className="text-white">{t.symbol} <span className="text-slate-500">on {day(t.date)}</span></span>
                <span className="text-slate-300 tabular-nums">{qty(t.quantity)} at cost {money(t.cost)}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {book.issues.length > 0 && (
        <Section title="Things to check" hint="Points where the lot records could not be built exactly from the statements.">
          <ul className="px-5 pb-5 space-y-2">
            {book.issues.map((m) => (
              <li key={m} className="flex items-start gap-2 text-sm text-amber-200"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />{m}</li>
            ))}
          </ul>
        </Section>
      )}

      {picking && (
        <LotPicker sale={picking} picks={picks.filter((p) => p.sale_key === picking.key)} tenantId={tenantId} fundId={fundId} currency={currency}
          onClose={() => setPicking(null)} onSaved={(msg) => { setPicking(null); onPicksChanged(msg); }} />
      )}
    </div>
  );
}
