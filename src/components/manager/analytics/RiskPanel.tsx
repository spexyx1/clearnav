import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import { pct, type FundMonth } from '../../../lib/portfolioReturns';
import { MIN_MONTHS, riskMetrics, type Metric } from '../../../lib/riskMetrics';
import { Pill, Section } from '../onboarding/ui';

const WINDOWS = [
  { id: 12, label: '12 months' },
  { id: 36, label: '3 years' },
  { id: 0, label: 'Since inception' },
] as const;

const ratio = (v: number) => v.toFixed(2);
const loss = (v: number) => `${(v * 100).toFixed(2)}%`;

export default function RiskPanel({ months, riskFreePct }: { months: FundMonth[]; riskFreePct: number }) {
  const [win, setWin] = useState<number>(12);
  const m = useMemo(() => riskMetrics(months, riskFreePct, win || null), [months, riskFreePct, win]);
  const ready = m.meanMonthly.value != null;

  return (
    <Section title="Risk" hint={`Worked out from monthly time-weighted returns over an unbroken run of months. Ratios are always recalculated from the returns, never added or averaged across funds or periods. Cash rate used: ${riskFreePct}% a year (change it in Settings).`}
      action={
        <div role="group" aria-label="Risk window" className="flex rounded-lg border border-slate-700 p-0.5 text-xs">
          {WINDOWS.map((w) => (
            <button key={w.id} onClick={() => setWin(w.id)}
              className={`px-3 py-1.5 rounded-md transition-colors ${win === w.id ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-400 hover:text-white'}`}>{w.label}</button>
          ))}
        </div>
      }>
      <div className="px-5 pb-3 flex flex-wrap items-center gap-2 text-xs text-slate-400">
        {m.from ? <span>{m.from} to {m.to}, {m.months} month{m.months === 1 ? '' : 's'}</span> : <span>No unbroken run of monthly returns yet</span>}
        {win > 0 && ready && m.months < win && <Pill tone="amber">Only {m.months} of {win} months available</Pill>}
        {m.provisional && <Pill tone="amber">Includes months not yet final</Pill>}
      </div>
      {!ready && (
        <p className="mx-5 mb-5 flex items-start gap-2 text-sm text-slate-400 rounded-lg border border-slate-700 bg-slate-900/40 px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0 text-cyan-400" />
          These figures are shown as not available rather than guessed. They need at least {MIN_MONTHS} months of returns in a row, and there are {m.months}.
        </p>
      )}
      {ready && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 border-t border-slate-700/60">
          <Cell label="Volatility" metric={m.volatility} fmt={loss} explain="How much returns swing, as a yearly figure." />
          <Cell label="Downside deviation" metric={m.downsideDeviation} fmt={loss} explain="Swings below the cash rate only, as a yearly figure." />
          <Cell label="Largest fall" metric={m.maxDrawdown} fmt={(v) => pct(v)} explain="Biggest drop from a high point within this window." />
          <Cell label="Sharpe ratio" metric={m.sharpe} fmt={ratio} explain="Return above cash per unit of total swing. Above 1 is generally good." />
          <Cell label="Sortino ratio" metric={m.sortino} fmt={ratio} explain="Return above cash per unit of downside swing only." />
          <Cell label="Average month" metric={m.meanMonthly} fmt={(v) => pct(v)} explain="Simple average of the monthly returns." />
          <Cell label="Value at risk, 95%, from history" metric={m.varHistorical} fmt={loss} explain="A one-month loss this size or worse happened in about 1 month in 20." />
          <Cell label="Value at risk, 95%, bell curve" metric={m.varParametric} fmt={loss} explain="The same 1-in-20 monthly loss, estimated from the average and swing." />
          <Cell label="Average loss in the worst 5%" metric={m.expectedShortfall} fmt={loss} explain="When a 1-in-20 month happens, the typical loss." />
        </div>
      )}
    </Section>
  );
}

function Cell({ label, metric, fmt, explain }: { label: string; metric: Metric; fmt: (v: number) => string; explain: string }) {
  return (
    <div className="px-5 py-4 border-b border-slate-800/60 sm:[&:nth-child(odd)]:border-r lg:[&:nth-child(odd)]:border-r-0 lg:[&:not(:nth-child(3n))]:border-r border-slate-800/60">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-lg text-white tabular-nums mt-0.5">{metric.value == null ? 'Not available' : fmt(metric.value)}</p>
      <p className="text-xs text-slate-400 mt-1 leading-relaxed">{metric.value == null ? metric.reason : explain}</p>
      {metric.value != null && metric.note && <p className="text-xs text-amber-200/80 mt-1 leading-relaxed">{metric.note}</p>}
    </div>
  );
}
