import { useEffect, useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Gauge, Info, Loader2, Scale, Wallet } from 'lucide-react';
import { formatCurrency } from '../../../lib/format';
import { byGrouping, byStrategy, exposureOf, type Balance, type Bucket } from '../../../lib/exposure';
import { loadUnderlyings, optionExposure, type UnderlyingSeries } from '../../../lib/optionExposure';
import { isOption } from '../../../lib/fundValuation';
import type { Allocation, FundHolding, Grouping, Strategy } from '../../../lib/analytics';
import { Stat } from '../history/useFunds';
import { Empty, Pill, Section, day } from '../onboarding/ui';

interface Props {
  holdings: FundHolding[]; balance: Balance | null; allocations: Allocation[]; strategies: Strategy[]; groupings: Grouping[]; currency: string;
}

type View = 'strategy' | 'asset_class' | 'risk_level' | 'investment_type';
const VIEWS: { id: View; label: string }[] = [
  { id: 'strategy', label: 'Strategy' },
  { id: 'asset_class', label: 'Asset class' },
  { id: 'risk_level', label: 'Risk level' },
  { id: 'investment_type', label: 'Investment type' },
];

type Underlying = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; series: UnderlyingSeries; errors: Record<string, string> };

export default function ExposureTab({ holdings, balance, allocations, strategies, groupings, currency }: Props) {
  const [view, setView] = useState<View>('strategy');
  const [showOptions, setShowOptions] = useState(false);
  const exposure = useMemo(() => exposureOf(holdings), [holdings]);
  const asOf = balance?.asOf ?? '';
  const optionKey = useMemo(() => holdings.filter((h) => isOption(h.assetCategory, h.symbol)).map((h) => h.symbol).sort().join('|'), [holdings]);
  const [und, setUnd] = useState<Underlying>({ status: 'loading' });
  useEffect(() => {
    if (!optionKey || !asOf) return;
    let live = true;
    setUnd({ status: 'loading' });
    loadUnderlyings(holdings, asOf)
      .then((r) => { if (live) setUnd({ status: 'ready', ...r }); })
      .catch((e: Error) => { if (live) setUnd({ status: 'error', message: e.message }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionKey, asOf]);
  const options = useMemo(() => (und.status === 'ready' ? optionExposure(holdings, und.series, und.errors) : null), [holdings, und]);
  const buckets = useMemo(() => {
    if (!balance) return [];
    return view === 'strategy' ? byStrategy(holdings, allocations, strategies, balance) : byGrouping(holdings, groupings, balance, view);
  }, [view, holdings, allocations, strategies, groupings, balance]);
  const money = (v: number) => formatCurrency(v, currency, 0);

  if (!balance) return <Section title="Exposure"><Empty>No Interactive Brokers months yet. Load statements on the Fund Value screen first.</Empty></Section>;

  const nav = balance.nav;
  const valid = nav > 0.01;
  const ofNav = (v: number) => (valid ? `${((v / nav) * 100).toFixed(2)}%` : 'Cannot be measured');
  const total = buckets.reduce((s, b) => s + b.net, 0);
  const addsUp = Math.abs(total - nav) < 1;
  const borrowed = balance.cash < 0 ? -balance.cash : 0;

  return (
    <div className="space-y-4">
      {!valid && (
        <div className="flex items-start gap-2 text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />The fund value is zero or below, so percentages of fund value cannot be measured. They are shown as such rather than as a misleading number.
        </div>
      )}
      {balance.classesMissing > 0 && (
        <div className="flex items-start gap-2 text-sm text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3">
          <Info className="w-4 h-4 mt-0.5 shrink-0" />{balance.classesMissing} class account{balance.classesMissing === 1 ? ' has' : 's have'} no statement for the latest month yet, so {balance.classesMissing === 1 ? 'it is' : 'they are'} left out of the fund value below.
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat icon={Wallet} label="Fund value" value={money(nav)} note={`Interactive Brokers, ${day(balance.asOf)}`} />
        <Stat icon={Scale} label="Gross exposure" value={ofNav(exposure.gross)} note={`${money(exposure.gross)} long plus short`} />
        <Stat icon={Gauge} label="Net exposure" value={ofNav(exposure.net)} note={`${money(exposure.net)} long minus short`} />
        <Stat icon={Banknote} label={borrowed ? 'Borrowed cash' : 'Cash'} value={ofNav(balance.cash)} note={money(balance.cash)} warn={borrowed > 0} />
      </div>

      <div className="grid lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3">
          <Section title="Allocation" hint="Every dollar of fund value lands in exactly one bucket, including cash and anything not yet classified, so the buckets add up to the fund value."
            action={addsUp ? <Pill tone="green"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />Adds up to fund value</Pill> : <Pill tone="red">Off by {money(total - nav)}</Pill>}>
            <div className="px-5 pb-3 flex flex-wrap gap-1">
              {VIEWS.map((v) => (
                <button key={v.id} onClick={() => setView(v.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs transition-colors ${view === v.id ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-500/30' : 'text-slate-400 border border-transparent hover:text-white hover:bg-slate-800'}`}>
                  {v.label}
                </button>
              ))}
            </div>
            <div key={view} className="px-5 pb-5 space-y-3 animate-fadeIn">
              {buckets.map((b) => <BucketRow key={b.key} b={b} nav={nav} valid={valid} money={money} />)}
            </div>
          </Section>
        </div>

        <div className="lg:col-span-2 space-y-4">
          <Section title="Exposure" hint="Gross, net and option exposure are kept separate. None is offset against another.">
            <div className="divide-y divide-slate-800/60 border-t border-slate-700/60 text-sm">
              <Line label="Long positions" value={money(exposure.long)} pctText={ofNav(exposure.long)} />
              <Line label="Short positions" value={money(exposure.short)} pctText={ofNav(exposure.short)} />
              <Line label="Options held (market value)" value={money(exposure.optionsLong)} pctText={ofNav(exposure.optionsLong)} />
              <Line label="Options written (market value)" value={money(exposure.optionsShort)} pctText={ofNav(exposure.optionsShort)} />
              <Line label="Gross" value={money(exposure.gross)} pctText={ofNav(exposure.gross)} strong />
              <Line label="Net" value={money(exposure.net)} pctText={ofNav(exposure.net)} strong />
              {exposure.optionCount > 0 && options && (
                <>
                  <Line label="Option notional (gross)" value={money(options.notionalGross)} pctText={ofNav(options.notionalGross)} />
                  <Line label="Option notional (net)" value={money(options.notionalNet)} pctText={ofNav(options.notionalNet)} />
                  <Line label="Option delta exposure (estimated)" value={money(options.delta)} pctText={ofNav(options.delta)} />
                  <Line label="Shares plus option delta" value={money(exposure.long + exposure.short + options.delta)} pctText={ofNav(exposure.long + exposure.short + options.delta)} strong />
                </>
              )}
            </div>
            {exposure.optionCount > 0 && und.status === 'loading' && (
              <p className="px-5 py-3 text-xs text-slate-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Looking up underlying share prices for option notional and delta.</p>
            )}
            {exposure.optionCount > 0 && und.status === 'error' && (
              <p className="px-5 py-3 text-xs text-amber-300">{und.message} Option notional and delta are shown as unknown until then.</p>
            )}
            {options && (
              <div className="px-5 py-3 space-y-2">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Notional is underlying price times contract size times contracts. Delta is estimated from the underlying's past 12 months of price moves, with no interest or dividend assumed, so treat it as a guide.
                  {options.unknown > 0 && <span className="text-amber-300"> {options.unknown} of {options.lines.length} option position{options.lines.length === 1 ? '' : 's'} could not be measured and {options.unknown === 1 ? 'is' : 'are'} left out of the totals.</span>}
                </p>
                <button onClick={() => setShowOptions((s) => !s)} className="text-xs text-cyan-300 hover:text-cyan-200 transition-colors">
                  {showOptions ? 'Hide' : 'Show'} each option
                </button>
                {showOptions && (
                  <div className="space-y-2 animate-fadeIn">
                    {options.lines.map((l) => (
                      <div key={l.symbol} className="rounded-lg border border-slate-800 bg-slate-900/40 px-3 py-2 text-xs">
                        <div className="flex justify-between gap-3">
                          <span className="text-slate-200">{l.symbol}</span>
                          <span className="text-slate-400 tabular-nums">{l.quantity} x {l.multiplier}</span>
                        </div>
                        {l.reason ? <p className={l.deltaExposure == null ? 'text-amber-300 mt-1' : 'text-slate-500 mt-1'}>{l.reason}{l.notional != null && l.deltaExposure == null ? ` Notional ${money(l.notional)}.` : ''}</p> : (
                          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 mt-1 text-slate-400 tabular-nums">
                            <span>Underlying {l.spot?.toFixed(2)}</span><span>Strike {l.terms?.strike}</span>
                            <span>Volatility {((l.vol ?? 0) * 100).toFixed(1)}%</span><span>Delta {l.delta?.toFixed(3)}</span>
                            <span>Notional {money(l.notional ?? 0)}</span><span>Delta exp. {money(l.deltaExposure ?? 0)}</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Section>

          <Section title="Owed by the fund" hint="Amounts the fund owes. They are listed so nothing is hidden inside the fund value.">
            <div className="divide-y divide-slate-800/60 border-t border-slate-700/60 text-sm">
              <Line label="Borrowed cash (margin loan)" value={money(borrowed)} pctText={ofNav(borrowed)} />
              <Line label="Withdrawals dealt, not yet paid" value={money(balance.redemptionsPayable)} pctText={ofNav(balance.redemptionsPayable)} />
              <Line label="Hand-entered charges, not yet paid" value={money(balance.chargesPayable)} pctText={ofNav(balance.chargesPayable)} />
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value, pctText, strong }: { label: string; value: string; pctText: string; strong?: boolean }) {
  return (
    <div className={`flex items-center justify-between gap-4 px-5 py-2.5 ${strong ? 'bg-slate-900/50' : ''}`}>
      <span className={strong ? 'text-white font-medium' : 'text-slate-300'}>{label}</span>
      <span className="text-right tabular-nums">
        <span className={strong ? 'text-white' : 'text-slate-200'}>{value}</span>
        <span className="block text-xs text-slate-500">{pctText}</span>
      </span>
    </div>
  );
}

function BucketRow({ b, nav, valid, money }: { b: Bucket; nav: number; valid: boolean; money: (v: number) => string }) {
  const pctNum = valid ? (b.net / nav) * 100 : 0;
  const width = valid ? Math.min(Math.abs(pctNum), 100) : 0;
  const bar = b.tone === 'cash' ? 'bg-sky-400' : b.tone === 'warn' ? 'bg-amber-400/70' : b.tone === 'muted' ? 'bg-slate-500' : 'bg-cyan-500';
  const labelTone = b.tone === 'warn' ? 'text-amber-300' : 'text-slate-200';
  const grossDiffers = Math.abs(b.gross - Math.abs(b.net)) >= 0.5;
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-sm mb-1.5">
        <span className={labelTone}>{b.label}</span>
        <span className="tabular-nums text-slate-400 text-right">
          {money(b.net)}
          <span className="text-white ml-2">{valid ? `${pctNum.toFixed(2)}%` : '—'}</span>
          {b.target != null && <span className="text-slate-500 ml-2">target {b.target}%</span>}
        </span>
      </div>
      <div className="relative h-2 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full transition-all duration-500 ${bar} ${pctNum < 0 ? 'opacity-50' : ''}`} style={{ width: `${width}%` }} />
        {b.target != null && valid && <div className="absolute top-0 h-full w-0.5 bg-white/70" style={{ left: `${Math.min(b.target, 100)}%` }} />}
      </div>
      {grossDiffers && <p className="text-xs text-slate-500 mt-1">Includes short positions; gross {money(b.gross)} ({valid ? `${((b.gross / nav) * 100).toFixed(2)}%` : '—'} of fund value)</p>}
    </div>
  );
}
