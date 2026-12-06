import { useEffect, useMemo, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, CheckCircle2, HelpCircle as CircleHelp, Gauge, Lock, ShieldAlert } from 'lucide-react';
import { conditionText, fmtMetric, type LiveRule, type Result } from '../../../lib/rules';
import { loadPreviousReadings, trendOf, type Trend } from '../../../lib/alerts';
import { Pill, Section, Empty } from '../onboarding/ui';
import { Stat } from '../history/useFunds';

type State = Result['state'];
const ORDER: Record<State, number> = { breach: 0, approaching: 1, unknown: 2, clear: 3 };
const LOOK: Record<State, { label: string; tone: 'red' | 'amber' | 'slate' | 'green' }> = {
  breach: { label: 'Breach', tone: 'red' }, approaching: { label: 'Approaching', tone: 'amber' }, unknown: { label: 'Could not check', tone: 'slate' }, clear: { label: 'Within', tone: 'green' },
};

interface Props { rules: LiveRule[]; results: Result[]; borrowingNote: string; asOf: string; fundId: string; provisional: boolean; refreshKey: number }

const TREND: Record<Trend, { label: string; icon: typeof Gauge; cls: string }> = {
  closer: { label: 'Moving closer', icon: ArrowUpRight, cls: 'text-amber-300' },
  steady: { label: 'Steady', icon: ArrowRight, cls: 'text-slate-400' },
  away: { label: 'Moving away', icon: ArrowDownRight, cls: 'text-emerald-300' },
};

export default function MandateView({ rules, results, borrowingNote, asOf, fundId, provisional, refreshKey }: Props) {
  const [filter, setFilter] = useState<'all' | 'attention'>('all');
  const [previous, setPrevious] = useState<Map<string, number | null>>(new Map());
  useEffect(() => {
    if (!asOf) return;
    let live = true;
    loadPreviousReadings(fundId, asOf).then((m) => { if (live) setPrevious(m); }).catch((e) => console.error('previous readings failed', e));
    return () => { live = false; };
  }, [fundId, asOf, refreshKey]);
  const trend = (r: Result) => trendOf(r, previous.get(r.key));
  const rows = useMemo(() => rules.map((rule) => {
    const mine = results.filter((r) => r.rule.key === rule.key).sort((a, b) => ORDER[a.state] - ORDER[b.state]);
    const state: State = mine[0]?.state ?? 'unknown';
    const closer = mine.filter((r) => r.state !== 'clear' && trendOf(r, previous.get(r.key)) === 'closer').length;
    return { rule, state, closer, worst: mine.filter((r) => r.state === state).slice(0, 3), count: mine.filter((r) => r.state === state).length };
  }).sort((a, b) => ORDER[a.state] - ORDER[b.state]), [rules, results, previous]);
  const tally = (s: State) => rows.filter((r) => r.state === s).length;
  const shown = filter === 'all' ? rows : rows.filter((r) => r.state !== 'clear');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat icon={CheckCircle2} label="Within mandate" value={String(tally('clear'))} />
        <Stat icon={Gauge} label="Approaching a limit" value={String(tally('approaching'))} warn={tally('approaching') > 0} />
        <Stat icon={ShieldAlert} label="In breach" value={String(tally('breach'))} warn={tally('breach') > 0} />
        <Stat icon={CircleHelp} label="Could not check" value={String(tally('unknown'))} />
      </div>

      <Section title="Fund mandate" hint={`Every limit and guideline this fund follows, checked against holdings on ${asOf || 'the latest statement'}. ${borrowingNote} Trades are checked once they appear in a statement; the broker does not stop orders that would break the mandate. Arrows compare each reading with the previous statement.${provisional ? ' The latest month is held for review, so no alerts are sent for it yet.' : ''}`}
        action={
          <div role="group" aria-label="Show" className="inline-flex rounded-lg border border-slate-700 p-0.5 text-xs">
            {([['all', 'All'], ['attention', 'Needs attention']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)} className={`px-3 py-1 rounded-md transition-colors ${filter === k ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-400 hover:text-white'}`}>{label}</button>
            ))}
          </div>
        }>
        {!shown.length ? (
          <div className="px-5 pb-5"><Empty>{filter === 'all' ? 'No guidelines yet.' : 'Everything is within the mandate.'}</Empty></div>
        ) : (
          <ul className="divide-y divide-slate-800/60 border-t border-slate-700/60">
            {shown.map(({ rule, state, worst, count, closer }) => (
              <li key={rule.key} className="px-5 py-4 flex flex-col sm:flex-row sm:items-start gap-3 hover:bg-slate-800/20 transition-colors">
                <StateIcon state={state} />
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm text-white">{rule.name}</span>
                    {rule.builtin && <Lock className="w-3.5 h-3.5 text-slate-500" aria-label="Set on the Settings tab" />}
                    <Pill tone={rule.severity === 'breach' ? 'red' : 'amber'}>{rule.severity === 'breach' ? 'Hard limit' : 'Guideline'}</Pill>
                    {closer > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-amber-300"><ArrowUpRight className="w-3.5 h-3.5" />Drifting closer</span>}
                  </div>
                  <p className="text-sm text-slate-400 mt-0.5">{rule.conditions.map(conditionText).join(' and ')}</p>
                  <p className="text-xs text-slate-500 mt-0.5">Early warning at {rule.warnAt}% of the limit</p>
                  {state !== 'clear' && worst.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {worst.map((r) => (
                        <li key={r.key} className="text-xs text-slate-300">
                          <span className="text-slate-200">{r.subjectLabel}</span>
                          <span className="text-slate-500">: </span>
                          {r.checks.map((c, i) => <span key={i}>{i > 0 && ', '}{fmtMetric(c.metric, c.value)}{c.met ? ' (over)' : c.near ? ' (close)' : ''}</span>)}
                          <TrendMark trend={trend(r)} />
                        </li>
                      ))}
                      {count > worst.length && <li className="text-xs text-slate-500">and {count - worst.length} more</li>}
                    </ul>
                  )}
                </div>
                <Pill tone={LOOK[state].tone}>{LOOK[state].label}{count > 1 && state !== 'clear' ? ` (${count})` : ''}</Pill>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}

function TrendMark({ trend }: { trend: Trend | null }) {
  if (!trend) return null;
  const t = TREND[trend];
  return <span className={`inline-flex items-center gap-0.5 ml-2 ${t.cls}`} title={`${t.label} since the previous statement`}><t.icon className="w-3 h-3" />{t.label}</span>;
}

function StateIcon({ state }: { state: State }) {
  const cls = 'w-5 h-5 shrink-0 mt-0.5';
  if (state === 'breach') return <ShieldAlert className={`${cls} text-red-400`} />;
  if (state === 'approaching') return <Gauge className={`${cls} text-amber-400`} />;
  if (state === 'unknown') return <CircleHelp className={`${cls} text-slate-500`} />;
  return <CheckCircle2 className={`${cls} text-emerald-400`} />;
}
