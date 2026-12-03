import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, Info, Landmark, Loader2, Lock, TrendingDown, Wallet } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import { fallToBreach, marginNow, scenario, type Ratio } from '../../../lib/margin';
import { loadUnderlyings, optionExposure, type UnderlyingSeries } from '../../../lib/optionExposure';
import { isOption } from '../../../lib/fundValuation';
import type { Balance } from '../../../lib/exposure';
import type { FundHolding } from '../../../lib/analytics';
import { Stat } from '../history/useFunds';
import { Empty, Pill, Section, day, input } from '../onboarding/ui';

interface Props {
  holdings: FundHolding[]; balance: Balance | null; limitPct: number; currency: string; canStress: boolean; provisional: boolean;
}

type Underlying = { status: 'none' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; series: UnderlyingSeries; errors: Record<string, string> };

const PRESETS = [0.1, 0.2, 0.3, 0.4, 0.5];
const pctText = (v: number, dp = 2) => `${(v * 100).toFixed(dp)}%`;

function RatioCell({ r }: { r: Ratio }) {
  if (r.value == null) return <span className="text-slate-400" title={r.reason}>Cannot be measured</span>;
  return <span className={r.breach ? 'text-red-300 font-medium' : 'text-slate-100'}>{pctText(r.value)}</span>;
}

export default function MarginTab({ holdings, balance, limitPct, currency, canStress, provisional }: Props) {
  const money = (v: number) => formatCurrency(v, currency, 0);
  const asOf = balance?.asOf ?? '';
  const optionKey = useMemo(() => holdings.filter((h) => isOption(h.assetCategory, h.symbol)).map((h) => h.symbol).sort().join('|'), [holdings]);
  const [und, setUnd] = useState<Underlying>({ status: 'none' });
  useEffect(() => {
    if (!optionKey || !asOf || !canStress) { setUnd({ status: 'none' }); return; }
    let live = true;
    setUnd({ status: 'loading' });
    loadUnderlyings(holdings, asOf)
      .then((r) => { if (live) setUnd({ status: 'ready', ...r }); })
      .catch((e: Error) => { if (live) setUnd({ status: 'error', message: e.message }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionKey, asOf, canStress]);
  const options = useMemo(() => (und.status === 'ready' ? optionExposure(holdings, und.series, und.errors) : null), [holdings, und]);
  const [custom, setCustom] = useState('');

  const now = useMemo(() => (balance ? marginNow(balance, holdings, limitPct) : null), [balance, holdings, limitPct]);
  const customFall = Number(custom);
  const customValid = custom.trim() !== '' && Number.isFinite(customFall) && customFall > 0 && customFall <= 100;
  const falls = useMemo(() => [...new Set([...PRESETS, ...(customValid ? [customFall / 100] : [])])].sort((a, b) => a - b), [customValid, customFall]);
  const rows = useMemo(() => (balance && canStress ? falls.map((f) => scenario(balance, holdings, options, limitPct, f)) : []), [balance, holdings, options, limitPct, falls, canStress]);
  const breachAt = useMemo(() => (balance && canStress ? fallToBreach(balance, holdings, options, limitPct) : null), [balance, holdings, options, limitPct, canStress]);

  if (!balance || !now) return <Section title="Borrowing"><Empty>No Interactive Brokers months yet. Load statements on the Fund Value screen first.</Empty></Section>;

  const breached = [now.toAum, now.toNlv].some((r) => r.value != null && r.breach);
  const measurable = now.toAum.value != null || now.toNlv.value != null;
  const unmeasured = rows[0]?.unmeasuredOptions ?? 0;

  return (
    <div className="space-y-4">
      {breached && (
        <div className="flex items-start gap-2 text-sm text-red-200 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-3">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />Borrowing is above the {limitPct}% limit set for this fund.
        </div>
      )}
      {provisional && (
        <div className="flex items-start gap-2 text-sm text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />The latest month is held for review on Data checks, so these figures are provisional.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={Banknote} label="Borrowed cash" value={money(now.loan)} note={`Interactive Brokers, ${day(balance.asOf)}`} warn={now.loan > 0} />
        <Stat icon={Landmark} label="Loan to assets" value={now.toAum.value == null ? 'Cannot be measured' : pctText(now.toAum.value)} note={now.toAum.value == null ? now.toAum.reason : `Of ${money(now.aum)} assets, limit ${limitPct}%`} warn={now.toAum.value != null && now.toAum.breach} />
        <Stat icon={Wallet} label="Loan to net value" value={now.toNlv.value == null ? 'Cannot be measured' : pctText(now.toNlv.value)} note={now.toNlv.value == null ? now.toNlv.reason : `Of ${money(now.nlv)} net value, limit ${limitPct}%`} warn={now.toNlv.value != null && now.toNlv.breach} />
        <Stat icon={TrendingDown} label="Fall before limit is passed"
          value={!canStress ? 'No access' : !measurable ? 'Cannot be measured' : breached ? 'Already passed' : breachAt == null ? 'Not reached' : pctText(breachAt, 1)}
          note={canStress ? 'Every holding falling by the same amount' : 'Needs "Run stress tests"'} />
      </div>

      <Section title="How these are worked out" hint="Plain definitions, so the numbers can be checked by hand.">
        <ul className="px-5 pb-5 space-y-2 text-sm text-slate-300 leading-relaxed list-disc list-inside">
          <li>Borrowed cash is the negative cash balance on the Interactive Brokers statement. Short sales and amounts owed to investors are not counted as borrowing.</li>
          <li>Assets are everything the fund owns: holdings with a positive value plus any positive cash.</li>
          <li>Net value is the account value on the statement, after borrowing and short positions.</li>
          <li>The limit is passed only when a ratio is strictly above {limitPct}%. Exactly {limitPct}% is within the limit. Owners and admins can change the limit in Settings.</li>
          <li>If the bottom number of a ratio is zero or below, or a class account is missing its latest statement, the ratio is shown as cannot be measured rather than as a misleading figure.</li>
          <li>Cash is added up across currencies as Interactive Brokers reports it, so a loan in one currency can be partly hidden by cash held in another.</li>
        </ul>
      </Section>

      <Section title="Market fall scenarios" hint="What the borrowing ratios would become if markets fell. The loan stays the same, holdings fall, short positions gain, and options move by their delta."
        action={canStress && und.status === 'loading' ? <Pill tone="slate"><Loader2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5 animate-spin" />Measuring options</Pill> : undefined}>
        {!canStress ? (
          <div className="px-5 pb-5 flex items-start gap-2 text-sm text-slate-400">
            <Lock className="w-4 h-4 mt-0.5 shrink-0" />You need the "Run stress tests" permission to see scenarios. Ask the fund owner under Team access.
          </div>
        ) : (
          <>
            <div className="px-5 pb-3 flex flex-wrap items-center gap-3">
              <label className="text-sm text-slate-300" htmlFor="custom-fall">Your own fall (%)</label>
              <input id="custom-fall" type="number" min={0.1} max={100} step={0.1} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="e.g. 35" className={`${input} w-28`} />
              {custom.trim() !== '' && !customValid && <span className="text-xs text-amber-300">Enter a number above 0 and up to 100.</span>}
            </div>
            {(unmeasured > 0 || und.status === 'error') && (
              <div className="mx-5 mb-3 flex items-start gap-2 text-xs text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                {und.status === 'error' ? `Option prices could not be looked up (${und.message}). ` : ''}
                {unmeasured} option{unmeasured === 1 ? '' : 's'} could not be measured and {unmeasured === 1 ? 'is' : 'are'} kept at today's value in every scenario.
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-y border-slate-800">
                    <th className="px-5 py-2.5 font-medium">Market fall</th>
                    <th className="px-5 py-2.5 font-medium text-right">Assets</th>
                    <th className="px-5 py-2.5 font-medium text-right">Net value</th>
                    <th className="px-5 py-2.5 font-medium text-right">Loan to assets</th>
                    <th className="px-5 py-2.5 font-medium text-right">Loan to net value</th>
                    <th className="px-5 py-2.5 font-medium text-right">Within limit</th>
                  </tr>
                </thead>
                <tbody>
                  {[{ fall: 0, view: now }, ...rows].map(({ fall, view }) => {
                    const ratios = [view.toAum, view.toNlv];
                    const over = ratios.some((r) => r.value != null && r.breach);
                    const unknown = ratios.every((r) => r.value == null);
                    return (
                      <tr key={fall} className={`border-b border-slate-800/60 transition-colors hover:bg-slate-800/30 ${customValid && fall === customFall / 100 ? 'bg-cyan-500/5' : ''}`}>
                        <td className="px-5 py-2.5 text-slate-200">{fall === 0 ? 'Today' : `${pctText(fall, 1)} fall`}</td>
                        <td className="px-5 py-2.5 text-right text-slate-300 tabular-nums">{money(view.aum)}</td>
                        <td className={`px-5 py-2.5 text-right tabular-nums ${view.nlv <= 0 ? 'text-red-300' : 'text-slate-300'}`}>{money(view.nlv)}</td>
                        <td className="px-5 py-2.5 text-right tabular-nums"><RatioCell r={view.toAum} /></td>
                        <td className="px-5 py-2.5 text-right tabular-nums"><RatioCell r={view.toNlv} /></td>
                        <td className="px-5 py-2.5 text-right">
                          {unknown ? <Pill tone="slate">Unknown</Pill> : over ? <Pill tone="red">Over limit</Pill> : <Pill tone="green"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />Yes</Pill>}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="px-5 py-3 text-xs text-slate-500 leading-relaxed">Scenarios are a simple, even fall across every holding. They do not model the broker's own margin rules, forced selling, or interest on the loan.</p>
          </>
        )}
      </Section>
    </div>
  );
}
