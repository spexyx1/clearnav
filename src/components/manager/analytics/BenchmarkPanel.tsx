import { useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Target } from 'lucide-react';
import { growthOf100, relativeStats, type BenchmarkMonth, type BenchmarkState } from '../../../lib/benchmark';
import { Empty, Section } from '../onboarding/ui';

interface Props { state: BenchmarkState; rows: BenchmarkMonth[]; currency: string }

const W = 640;
const H = 220;
const PAD = { l: 44, r: 12, t: 12, b: 24 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const label = (m: string) => (m ? `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : 'Start');

export default function BenchmarkPanel({ state, rows, currency }: Props) {
  const points = useMemo(() => growthOf100(rows), [rows]);
  const stats = useMemo(() => relativeStats(rows), [rows]);
  const [hover, setHover] = useState<number | null>(null);

  if (state.status === 'off') {
    return <Section title="Against the benchmark"><Empty>No benchmark set. Add a ticker such as ^AXJO (ASX 200) or SPY in Settings to compare returns.</Empty></Section>;
  }
  if (state.status === 'loading') {
    return <Section title="Against the benchmark"><p className="px-5 pb-5 text-sm text-slate-400 flex items-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Fetching {state.ticker} prices...</p></Section>;
  }
  if (state.status === 'error') {
    return (
      <Section title="Against the benchmark">
        <p className="px-5 pb-5 text-sm text-amber-200 flex items-start gap-2"><AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-amber-400" />{state.ticker}: {state.message} Check the ticker in Settings.</p>
      </Section>
    );
  }

  const s = state.series;
  const values = points.flatMap((p) => [p.fund, p.bench]);
  const lo = Math.min(...values, 100);
  const hi = Math.max(...values, 100);
  const span = hi - lo || 1;
  const x = (i: number) => PAD.l + (i / Math.max(1, points.length - 1)) * (W - PAD.l - PAD.r);
  const y = (v: number) => PAD.t + (1 - (v - lo) / span) * (H - PAD.t - PAD.b);
  const line = (k: 'fund' | 'bench') => points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[k]).toFixed(1)}`).join(' ');
  const ticks = [lo, lo + span / 2, hi];
  const h = hover != null ? points[hover] : points[points.length - 1];
  const sameCcy = !s.currency || s.currency.toUpperCase() === currency.toUpperCase();

  return (
    <Section title="Against the benchmark" hint={`Growth of 100 in the fund compared with ${s.name || s.ticker} (${s.ticker}), including reinvested dividends where the price source provides them.`}>
      {!sameCcy && (
        <p className="mx-5 mb-3 text-xs text-amber-200 flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
          <AlertTriangle className="w-3.5 h-3.5 mt-px shrink-0" />The benchmark is priced in {s.currency} and the fund in {currency}, so part of any difference is currency movement.
        </p>
      )}
      {points.length < 2 ? <Empty>Not enough months with both a fund return and a benchmark price yet.</Empty> : (
        <div className="px-5 pb-2">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs mb-2">
            <span className="text-slate-400">{label(h.month)}</span>
            <span className="flex items-center gap-1.5 text-slate-300"><span className="w-3 h-0.5 bg-cyan-400 rounded" />Fund <span className="tabular-nums text-white">{h.fund.toFixed(1)}</span></span>
            <span className="flex items-center gap-1.5 text-slate-300"><span className="w-3 h-0.5 bg-amber-400 rounded" />{s.ticker} <span className="tabular-nums text-white">{h.bench.toFixed(1)}</span></span>
          </div>
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto select-none" onMouseLeave={() => setHover(null)}
            onMouseMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const px = ((e.clientX - r.left) / r.width) * W;
              setHover(Math.max(0, Math.min(points.length - 1, Math.round(((px - PAD.l) / (W - PAD.l - PAD.r)) * (points.length - 1)))));
            }}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} stroke="#1e293b" strokeDasharray="3 4" />
                <text x={PAD.l - 6} y={y(t) + 3} textAnchor="end" className="fill-slate-500" fontSize="10">{t.toFixed(0)}</text>
              </g>
            ))}
            <line x1={PAD.l} x2={W - PAD.r} y1={y(100)} y2={y(100)} stroke="#334155" />
            <path d={line('bench')} fill="none" stroke="#fbbf24" strokeWidth="1.75" strokeLinejoin="round" />
            <path d={line('fund')} fill="none" stroke="#22d3ee" strokeWidth="2.25" strokeLinejoin="round" />
            <text x={PAD.l} y={H - 6} className="fill-slate-500" fontSize="10">{label(points[1]?.month ?? '')}</text>
            <text x={W - PAD.r} y={H - 6} textAnchor="end" className="fill-slate-500" fontSize="10">{label(points[points.length - 1].month)}</text>
            {hover != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="#475569" />
                <circle cx={x(hover)} cy={y(points[hover].bench)} r="3.5" fill="#fbbf24" />
                <circle cx={x(hover)} cy={y(points[hover].fund)} r="3.5" fill="#22d3ee" />
              </g>
            )}
          </svg>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-px bg-slate-800/60 border-t border-slate-700/60">
        <Cell label="Beta" value={stats.beta == null ? '—' : stats.beta.toFixed(2)} note={stats.beta == null ? `Needs 12 paired months (${stats.months} so far)` : 'How much the fund moves when the benchmark moves 1%'} />
        <Cell label="Correlation" value={stats.correlation == null ? '—' : stats.correlation.toFixed(2)} note="1 means the two move together exactly" />
        <Cell label="Tracking error" value={stats.trackingError == null ? '—' : `${(stats.trackingError * 100).toFixed(2)}%`} note="Yearly spread of the monthly difference" />
        <Cell label="Months ahead" value={stats.months ? `${stats.beatMonths} of ${stats.months}` : '—'} note="Months the fund beat the benchmark" />
      </div>
    </Section>
  );
}

function Cell({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="bg-slate-900/60 px-5 py-3">
      <p className="text-xs text-slate-500 flex items-center gap-1.5"><Target className="w-3 h-3" />{label}</p>
      <p className="text-white tabular-nums mt-0.5">{value}</p>
      <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">{note}</p>
    </div>
  );
}
