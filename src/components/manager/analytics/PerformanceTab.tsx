import { useMemo, useState } from 'react';
import { Activity, CheckCircle2, ChevronDown, ChevronRight, Info, LineChart, TrendingDown, TrendingUp } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import {
  COST_LABELS, fiscalYearLabel, groupReturns, pct, periodsOf, riskStats,
  type CostKey, type FundMonth, type Period, type PeriodKey,
} from '../../../lib/portfolioReturns';
import { Stat } from '../history/useFunds';
import { Empty, Pill, Section, day } from '../onboarding/ui';
import { benchmarkMonths, comparePeriod, type BenchmarkState, type PeriodComparison } from '../../../lib/benchmark';
import BenchmarkPanel from './BenchmarkPanel';

interface Props { months: FundMonth[]; fiscalStart: number; currency: string; settingsCurrency: string; benchmark: BenchmarkState }

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const tone = (v: number | null) => (v == null ? 'text-slate-500' : v > 0 ? 'text-emerald-300' : v < 0 ? 'text-red-300' : 'text-slate-300');

export default function PerformanceTab({ months, fiscalStart, currency, settingsCurrency, benchmark }: Props) {
  const periods = useMemo(() => periodsOf(months, fiscalStart), [months, fiscalStart]);
  const stats = useMemo(() => riskStats(months), [months]);
  const quarters = useMemo(() => groupReturns(months, fiscalStart, 'quarter'), [months, fiscalStart]);
  const years = useMemo(() => groupReturns(months, fiscalStart, 'year'), [months, fiscalStart]);
  const [selected, setSelected] = useState<PeriodKey>('FYTD');
  const benchRows = useMemo(() => (benchmark.status === 'ready' ? benchmarkMonths(months, benchmark.series) : []), [months, benchmark]);
  const vs = useMemo(() => (benchmark.status === 'ready' ? new Map(periods.map((p) => [p.key, comparePeriod(p, benchRows)])) : null), [benchmark.status, periods, benchRows]);
  const benchLabel = benchmark.status === 'off' ? null : benchmark.status === 'ready' ? benchmark.series.ticker : benchmark.ticker;
  const money = (v: number) => formatCurrency(v, currency, 0);

  if (!months.length) return <Section title="Performance"><Empty>No Interactive Brokers months yet. Load statements on the Fund Value screen first.</Empty></Section>;

  const get = (k: PeriodKey) => periods.find((p) => p.key === k) as Period;
  const itd = get('ITD');
  const active = get(selected);
  const fiscalOrder = Array.from({ length: 12 }, (_, i) => ((fiscalStart - 1 + i) % 12) + 1);

  return (
    <div className="space-y-4">
      {currency !== settingsCurrency && (
        <div className="flex items-start gap-2 text-sm text-slate-300 bg-slate-800/40 border border-slate-700 rounded-lg px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-cyan-400" />
          Figures are shown in {currency}, the currency your Interactive Brokers statements are valued in. Showing them in {settingsCurrency} needs daily exchange rates, which arrive with the market data stage.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={LineChart} label="Since inception" value={pct(itd.twr)} note={itd.twrAnnualised != null ? `${pct(itd.twrAnnualised)} a year` : `${months.length} month${months.length === 1 ? '' : 's'} of history`} />
        <Stat icon={TrendingUp} label={`Year to date (${fiscalYearLabel(months[months.length - 1].month, fiscalStart)})`} value={pct(get('FYTD').twr)} note={get('FYTD').provisional ? 'Includes months not yet final' : 'All months final'} warn={get('FYTD').provisional} />
        <Stat icon={Activity} label="Volatility, 12 months" value={stats.volatility12m == null ? '—' : `${(stats.volatility12m * 100).toFixed(2)}%`} note={stats.volatility12m == null ? 'Needs 12 months of returns' : 'Yearly, from monthly returns'} />
        <Stat icon={TrendingDown} label="Largest fall" value={stats.maxDrawdown == null ? '—' : pct(stats.maxDrawdown)} note={stats.monthsWithReturn ? `${stats.positiveMonths} of ${stats.monthsWithReturn} months were up` : 'No returns yet'} />
      </div>

      <Section title="Returns by period" hint="Time-weighted return shows how the portfolio performed, ignoring the timing of money in and out. Money-weighted return (IRR) shows the result investors actually got, including that timing. They are kept separate and never mixed.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                {['Period', 'Dates', 'Time-weighted', 'Money-weighted', ...(benchLabel ? [benchLabel, 'Difference'] : []), 'Status'].map((h, i, all) => (
                  <th key={h} className={`font-medium px-4 py-2 ${i >= 2 && i < all.length - 1 ? 'text-right' : 'text-left'} ${i === 0 ? 'pl-5' : ''}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {periods.map((p) => (
                <tr key={p.key} onClick={() => setSelected(p.key)}
                  className={`border-b border-slate-800/60 cursor-pointer transition-colors ${selected === p.key ? 'bg-cyan-500/5' : 'hover:bg-slate-800/40'}`}>
                  <td className="pl-5 px-4 py-3">
                    <span className={`inline-block w-1.5 h-1.5 rounded-full mr-2 align-middle ${selected === p.key ? 'bg-cyan-400' : 'bg-transparent'}`} />
                    <span className="text-white">{p.label}</span>
                  </td>
                  <td className="px-4 py-3 text-slate-400 whitespace-nowrap">{p.from ? `${day(p.from)} to ${day(p.to)}` : '—'}</td>
                  <td className={`px-4 py-3 text-right tabular-nums ${tone(p.twr)}`}>
                    {pct(p.twr)}
                    {p.twrAnnualised != null && <span className="block text-xs text-slate-500">{pct(p.twrAnnualised)} a year</span>}
                  </td>
                  <td className={`px-4 py-3 text-right tabular-nums ${tone(p.mwr)}`}>
                    {pct(p.mwr)}
                    {p.mwr != null && <span className="block text-xs text-slate-500">{p.mwrAnnualised ? 'a year' : 'for the period'}</span>}
                  </td>
                  {benchLabel && <BenchCells c={vs?.get(p.key) ?? null} loading={benchmark.status === 'loading'} />}
                  <td className="px-4 py-3">
                    {p.reason ? <span className="text-xs text-amber-300">{p.reason}</span>
                      : p.provisional ? <Pill tone="amber">Not yet final</Pill> : <Pill tone="green">Final</Pill>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 text-xs text-slate-500 leading-relaxed">Each month is measured from Interactive Brokers' month-end values, weighting money in and out by the day it arrived, then months are linked together. Moves between your own classes are not counted as money in or out.</p>
      </Section>

      <BenchmarkPanel state={benchmark} rows={benchRows} currency={currency} />

      {active.bridge && <BridgeView period={active} money={money} />}

      <Section title="Monthly returns" hint={`Time-weighted return for each month, arranged by financial year. A dot marks a month that is not final yet.`}>
        <div className="overflow-x-auto pb-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-wider text-slate-500 border-y border-slate-700/60">
                <th className="font-medium px-4 py-2 pl-5 text-left">Year</th>
                {fiscalOrder.map((m) => <th key={m} className="font-medium px-2 py-2 text-right">{MONTH_NAMES[m - 1]}</th>)}
                <th className="font-medium px-4 py-2 text-right">Year</th>
              </tr>
            </thead>
            <tbody>
              {years.map((y) => (
                <tr key={y.label} className="border-b border-slate-800/60">
                  <td className="pl-5 px-4 py-2.5 text-white whitespace-nowrap">{y.label}</td>
                  {fiscalOrder.map((mo) => {
                    const m = y.months.find((x) => Number(x.month.slice(5, 7)) === mo);
                    return (
                      <td key={mo} className="px-1 py-1.5 text-right">
                        {m ? (
                          <span title={m.final ? undefined : 'Not final yet'} className={`relative inline-block min-w-[4rem] rounded-md px-2 py-1 tabular-nums text-xs ${heat(m.ret)}`}>
                            {pct(m.ret, 1)}
                            {!m.final && <span className="absolute top-0.5 right-0.5 w-1 h-1 rounded-full bg-amber-300" />}
                          </span>
                        ) : <span className="text-slate-700">·</span>}
                      </td>
                    );
                  })}
                  <td className={`px-4 py-2.5 text-right tabular-nums font-medium ${tone(y.ret)}`}>
                    {pct(y.ret)}{!y.complete && <span className="block text-[10px] font-normal text-slate-500">part year</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-5 pb-5">
          <p className="text-xs uppercase tracking-wider text-slate-500 mb-2">Quarters</p>
          <div className="flex flex-wrap gap-2">
            {quarters.map((q) => (
              <div key={q.label} className="rounded-lg border border-slate-700 bg-slate-900/40 px-3 py-2">
                <p className="text-xs text-slate-400">{q.label}{!q.complete && ' (part)'}</p>
                <p className={`text-sm tabular-nums ${tone(q.ret)}`}>{pct(q.ret)}</p>
              </div>
            ))}
          </div>
        </div>
      </Section>
    </div>
  );
}

function BenchCells({ c, loading }: { c: PeriodComparison | null; loading: boolean }) {
  if (!c) return <><td className="px-4 py-3 text-right text-slate-600">{loading ? '…' : '—'}</td><td className="px-4 py-3 text-right text-slate-600">—</td></>;
  return (
    <>
      <td className={`px-4 py-3 text-right tabular-nums ${tone(c.bench)}`} title={c.reason ?? undefined}>
        {pct(c.bench)}
        {c.benchAnnualised != null && <span className="block text-xs text-slate-500">{pct(c.benchAnnualised)} a year</span>}
        {c.reason && <span className="block text-[11px] text-slate-500 max-w-[10rem] ml-auto">{c.reason}</span>}
      </td>
      <td className={`px-4 py-3 text-right tabular-nums ${tone(c.excess)}`}>
        {pct(c.excess)}
        {c.excessAnnualised != null && <span className="block text-xs text-slate-500">{pct(c.excessAnnualised)} a year</span>}
      </td>
    </>
  );
}

function heat(v: number | null) {
  if (v == null) return 'bg-slate-800 text-slate-500';
  const a = Math.abs(v);
  if (v >= 0) return a > 0.05 ? 'bg-emerald-500/30 text-emerald-100' : a > 0.02 ? 'bg-emerald-500/20 text-emerald-200' : 'bg-emerald-500/10 text-emerald-300';
  return a > 0.05 ? 'bg-red-500/30 text-red-100' : a > 0.02 ? 'bg-red-500/20 text-red-200' : 'bg-red-500/10 text-red-300';
}

function BridgeView({ period, money }: { period: Period; money: (v: number) => string }) {
  const [openCosts, setOpenCosts] = useState(false);
  const b = period.bridge!;
  const income = b.dividends + b.interest;
  const costLines = (Object.keys(COST_LABELS) as CostKey[]).filter((k) => Math.abs(b.costs[k]) >= 0.005);
  const reconciled = Math.abs(b.difference) < 1;

  const Row = ({ label, value, sub, strong, onClick, open }: { label: string; value: number; sub?: string; strong?: boolean; onClick?: () => void; open?: boolean }) => (
    <div onClick={onClick} className={`flex items-center justify-between gap-4 px-5 py-2.5 ${strong ? 'bg-slate-900/50' : ''} ${onClick ? 'cursor-pointer hover:bg-slate-800/40' : ''}`}>
      <div className="flex items-center gap-2">
        {onClick && (open ? <ChevronDown className="w-3.5 h-3.5 text-slate-500" /> : <ChevronRight className="w-3.5 h-3.5 text-slate-500" />)}
        <div>
          <p className={strong ? 'text-white font-medium' : 'text-slate-300'}>{label}</p>
          {sub && <p className="text-xs text-slate-500">{sub}</p>}
        </div>
      </div>
      <span className={`tabular-nums ${strong ? 'text-white font-medium' : value < 0 ? 'text-red-300' : 'text-slate-200'}`}>{money(value)}</span>
    </div>
  );

  return (
    <Section title={`Where the value came from: ${period.label.toLowerCase()}`} hint="Opening value to closing value, step by step. Income and costs are shown on their own lines, not folded into gains."
      action={reconciled ? <Pill tone="green"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />Adds up exactly</Pill> : <Pill tone="red">Off by {money(b.difference)}</Pill>}>
      <div className="divide-y divide-slate-800/60 border-t border-slate-700/60 text-sm">
        <Row label="Opening value" value={b.opening} sub={day(period.from)} strong />
        <Row label="Money in from investors" value={b.moneyIn} />
        <Row label="Money paid out to investors" value={b.moneyOut} />
        <Row label="Dividends received" value={b.dividends} />
        <Row label="Interest" value={b.interest} sub={b.interest < 0 ? 'Net interest paid, for example on borrowing' : undefined} />
        <Row label="Costs" value={-b.totalCosts} onClick={costLines.length ? () => setOpenCosts((o) => !o) : undefined} open={openCosts} />
        {openCosts && costLines.map((k) => (
          <div key={k} className="flex justify-between px-5 pl-12 py-2 text-xs bg-slate-900/30">
            <span className="text-slate-400">{COST_LABELS[k]}</span>
            <span className="tabular-nums text-slate-300">{money(-b.costs[k])}</span>
          </div>
        ))}
        <Row label="Investment gains and losses" value={b.gain} sub="Price moves on holdings, sold and still held. The Gains & lots tab splits this into realised and unrealised." />
        {Math.abs(b.continuityGap) >= 0.5 && <Row label="Gap between months" value={b.continuityGap} sub="A month opened at a different value than the previous month closed. Check the Fund Value screen." />}
        <Row label="Closing value" value={b.closing} sub={day(period.to)} strong />
      </div>
      <div className="px-5 py-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
        <span>Income in total: <span className="text-slate-300 tabular-nums">{money(income)}</span></span>
        <span>Net money in: <span className="text-slate-300 tabular-nums">{money(b.moneyIn + b.moneyOut)}</span></span>
        {Math.abs(b.unexplained) >= 0.5 && <span className="text-amber-300">Our rebuild from trades differed from IBKR's value by {money(b.unexplained)}; IBKR's value is used.</span>}
      </div>
    </Section>
  );
}
