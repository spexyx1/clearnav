import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Camera, CheckCircle2, Coins, History, KeyRound, Landmark, Gavel, Layers, LineChart, Loader2, Lock, PieChart, RefreshCw, Scale, Shield, ShieldAlert, SlidersHorizontal } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../lib/auth';
import { useTenantId } from '../../../lib/useTenantId';
import { loadFundData, valueFund, type ClassValuation, type FundData } from '../../../lib/fundValuation';
import { buildLots, loadLotPicks, type LotPick } from '../../../lib/lots';
import { benchmarkDates, loadBenchmark, type BenchmarkState } from '../../../lib/benchmark';
import { fundMonths } from '../../../lib/portfolioReturns';
import { fundBalance } from '../../../lib/exposure';
import { convertBalance, convertHoldings, convertMonths, loadFxRates, type FxState } from '../../../lib/fxConvert';
import { fundHoldings, loadAccess, loadAnalyticsSetup, type Access, type FundHolding } from '../../../lib/analytics';
import { FundSelect, PageHeader, useFunds } from '../history/useFunds';
import TenantNotice from '../TenantNotice';
import AllocationTab from './AllocationTab';
import SettingsTab from './SettingsTab';
import PermissionsTab from './PermissionsTab';
import AuditTab from './AuditTab';
import PerformanceTab from './PerformanceTab';
import ExposureTab from './ExposureTab';
import GainsTab from './GainsTab';
import DataChecksTab from './DataChecksTab';
import SnapshotsTab from './SnapshotsTab';
import MarginTab from './MarginTab';
import RulesTab from './RulesTab';
import ProtectionTab from './ProtectionTab';
import AlertBell from './AlertBell';
import { recordReadings, sendPendingEmails } from '../../../lib/alerts';
import { useOptionExposure } from '../../../lib/useOptionExposure';
import { assessProtection, loadProtections, protectionFigures, type ProtectionRow } from '../../../lib/protection';
import { builtinRules, liveRules, loadRules, register, runRules, type BreachReview, type RuleRow } from '../../../lib/rules';
import { today } from '../onboarding/ui';
import { applyHolds, detectIssues, heldMonths, loadReviews, statusOf, type Review } from '../../../lib/dataQuality';
import { buildFigures, loadSnapshots, type Snapshot } from '../../../lib/snapshots';

type Tab = 'performance' | 'gains' | 'exposure' | 'margin' | 'rules' | 'protection' | 'checks' | 'snapshots' | 'allocation' | 'settings' | 'access' | 'history';
type Setup = Awaited<ReturnType<typeof loadAnalyticsSetup>>;

export default function PortfolioAnalytics() {
  const { user } = useAuth();
  const { tenantId, state: tenantState, retry } = useTenantId();
  const { funds, fundId, setFundId, error: fundsError } = useFunds(tenantId);
  const [tab, setTab] = useState<Tab>('performance');
  const [access, setAccess] = useState<Access | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [holdings, setHoldings] = useState<FundHolding[]>([]);
  const [valuations, setValuations] = useState<ClassValuation[]>([]);
  const [fundData, setFundData] = useState<FundData | null>(null);
  const [picks, setPicks] = useState<LotPick[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [ruleRows, setRuleRows] = useState<RuleRow[]>([]);
  const [breachReviews, setBreachReviews] = useState<BreachReview[]>([]);
  const [protections, setProtections] = useState<ProtectionRow[]>([]);
  const [currency, setCurrency] = useState('USD');
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState('');
  const [alertTick, setAlertTick] = useState(0);
  const recorded = useRef('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const can = (p: Access['permissions'][number]) => !!access && (access.isAdmin || access.permissions.includes(p));

  const refreshSetup = useCallback(async () => {
    if (!fundId) return;
    setSetup(await loadAnalyticsSetup(fundId));
  }, [fundId]);

  const load = useCallback(async () => {
    if (!tenantId || !fundId) return;
    setLoading(true);
    setLoadedFor('');
    setError('');
    try {
      const a = await loadAccess(tenantId, fundId);
      setAccess(a);
      if (!a.isAdmin && !a.permissions.includes('view_analytics')) { setSetup(null); setHoldings([]); setValuations([]); setFundData(null); setPicks([]); setReviews([]); setSnapshots([]); setRuleRows([]); setBreachReviews([]); setProtections([]); return; }
      const [s, d, staff, fund, p, rv, sn, rl, pr] = await Promise.all([
        loadAnalyticsSetup(fundId),
        loadFundData(fundId),
        supabase.from('staff_accounts').select('auth_user_id, full_name, email').eq('tenant_id', tenantId).not('auth_user_id', 'is', null),
        supabase.from('funds').select('base_currency').eq('id', fundId).maybeSingle(),
        loadLotPicks(fundId),
        loadReviews(fundId),
        loadSnapshots(fundId),
        loadRules(fundId),
        loadProtections(fundId),
      ]);
      setProtections(pr);
      setRuleRows(rl.rules);
      setBreachReviews(rl.reviews);
      setReviews(rv);
      setSnapshots(sn);
      const v = valueFund(d);
      setSetup(s);
      setFundData(d);
      setPicks(p);
      setValuations(v);
      setHoldings(fundHoldings(v));
      setCurrency(fund.data?.base_currency || 'USD');
      setNames(Object.fromEntries((staff.data ?? []).map((p) => [p.auth_user_id, p.full_name || p.email])));
      setLoadedFor(fundId);
    } catch (e) {
      console.error('portfolio analytics load failed', e);
      setError('Could not load portfolio analytics. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [tenantId, fundId]);

  useEffect(() => { load(); }, [load]);

  const changed = async (msg: string) => {
    setMessage(msg);
    try { await refreshSetup(); } catch (e) { console.error('analytics refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const rawMonths = useMemo(() => fundMonths(valuations), [valuations]);
  const classNames = useMemo(() => Object.fromEntries((fundData?.classes ?? []).map((c) => [c.id, c.class_name || c.class_code])), [fundData]);
  const issues = useMemo(() => detectIssues(valuations, rawMonths, classNames), [valuations, rawMonths, classNames]);
  const reviewMap = useMemo(() => new Map(reviews.map((r) => [r.issue_key, r])), [reviews]);
  const held = useMemo(() => heldMonths(issues, reviewMap), [issues, reviewMap]);
  const months = useMemo(() => applyHolds(rawMonths, held), [rawMonths, held]);
  const balance = useMemo(() => fundBalance(valuations), [valuations]);
  const lotMethod = setup?.settings?.lot_method ?? 'FIFO';

  const statementCcy = currency.toUpperCase();
  const reportCcy = (setup?.settings?.base_currency || currency).toUpperCase();
  const needsFx = reportCcy !== statementCcy;
  const [showIn, setShowIn] = useState<'report' | 'statement'>('report');
  const firstDate = useMemo(() => {
    const dates = [months[0]?.start, ...(fundData?.items.map((i) => i.trade_date) ?? []), ...(fundData?.uploads.map((u) => u.statement_data.opening?.as_of) ?? [])];
    return dates.filter((d): d is string => !!d).sort()[0] ?? '';
  }, [months, fundData]);
  const [fxState, setFxState] = useState<FxState>({ status: 'same' });
  useEffect(() => {
    if (!needsFx || !firstDate) { setFxState({ status: 'same' }); return; }
    let live = true;
    setFxState({ status: 'loading' });
    loadFxRates(statementCcy, reportCcy, firstDate)
      .then((fx) => { if (live) setFxState({ status: 'ready', fx }); })
      .catch((e) => {
        console.error('fx load failed', e);
        if (live) setFxState({ status: 'error', message: e instanceof Error ? e.message : 'Exchange rates could not be looked up.' });
      });
    return () => { live = false; };
  }, [needsFx, statementCcy, reportCcy, firstDate]);
  const rate = fxState.status === 'ready' && showIn === 'report' ? fxState.fx.rate : null;
  const shownCcy = rate ? reportCcy : statementCcy;
  const shownMonths = useMemo(() => (rate ? convertMonths(months, rate) : months), [months, rate]);
  const shownHoldings = useMemo(() => (rate ? convertHoldings(holdings, rate) : holdings), [holdings, rate]);
  const shownBalance = useMemo(() => (rate ? convertBalance(balance, rate) : balance), [balance, rate]);
  const book = useMemo(() => (fundData ? buildLots(fundData, valuations, lotMethod, picks, rate ?? undefined) : null), [fundData, valuations, lotMethod, picks, rate]);

  const benchTicker = setup?.settings?.benchmark_symbol?.trim() || '';
  const benchDatesKey = useMemo(() => benchmarkDates(months).join(','), [months]);
  const [benchmark, setBenchmark] = useState<BenchmarkState>({ status: 'off' });
  useEffect(() => {
    if (!benchTicker || !benchDatesKey) { setBenchmark({ status: 'off' }); return; }
    let live = true;
    setBenchmark({ status: 'loading', ticker: benchTicker });
    loadBenchmark(benchTicker, benchDatesKey.split(','))
      .then((series) => { if (live) setBenchmark({ status: 'ready', series }); })
      .catch((e) => {
        console.error('benchmark load failed', e);
        if (live) setBenchmark({ status: 'error', ticker: benchTicker, message: e instanceof Error ? e.message : 'The benchmark could not be looked up.' });
      });
    return () => { live = false; };
  }, [benchTicker, benchDatesKey]);

  const fiscalStart = setup?.settings?.fiscal_year_start_month ?? 7;
  const currentFigures = useMemo(() => buildFigures(shownMonths, fiscalStart, shownBalance, shownHoldings, {
    released: issues.filter((i) => statusOf(i, reviewMap) === 'released').length,
    notices: issues.filter((i) => i.severity === 'notice').length,
  }), [shownMonths, fiscalStart, shownBalance, shownHoldings, issues, reviewMap]);

  const reviewsChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { setReviews(await loadReviews(fundId)); } catch (e) { console.error('reviews refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const snapshotsChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { setSnapshots(await loadSnapshots(fundId)); } catch (e) { console.error('snapshots refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const builtins = useMemo(() => (setup?.settings ? builtinRules(setup.settings) : []), [setup?.settings]);
  const optionState = useOptionExposure(shownHoldings, shownBalance?.asOf ?? '');
  const protectionList = useMemo(() => assessProtection(shownHoldings, protections, optionState.status === 'ready' ? optionState.totals : null, optionState.status === 'loading', today()), [shownHoldings, protections, optionState]);
  const protection = useMemo(() => protectionFigures(protectionList), [protectionList]);
  const optionDeltaPct = useMemo(() => {
    if (optionState.status === 'none') return 0;
    if (optionState.status !== 'ready' || optionState.totals.unknown > 0 || !shownBalance || shownBalance.nav <= 0.01) return null;
    return (Math.abs(optionState.totals.delta) / shownBalance.nav) * 100;
  }, [optionState, shownBalance]);
  const live = useMemo(() => liveRules(ruleRows, setup?.settings?.warn_at_pct ?? 80), [ruleRows, setup?.settings?.warn_at_pct]);
  const ruleResults = useMemo(() => (balance && setup ? runRules([...builtins, ...live], {
    balance, holdings, allocations: setup.allocations, strategies: setup.strategies, groupings: setup.groupings,
    borrowingLimitPct: setup.settings?.borrowing_limit_pct ?? 25, protection, optionDeltaPct,
  }) : []), [balance, holdings, setup, builtins, live, protection, optionDeltaPct]);
  const breachEntries = useMemo(() => register(ruleResults, breachReviews, balance?.asOf ?? today(), today()), [ruleResults, breachReviews, balance?.asOf]);
  const latestHeld = !!months.length && held.has(months[months.length - 1].month);
  useEffect(() => {
    const asOf = balance?.asOf;
    if (!tenantId || !fundId || loadedFor !== fundId || !asOf || latestHeld || !ruleResults.length || optionState.status === 'loading') return;
    const sig = `${fundId}|${asOf}|${ruleResults.map((r) => `${r.key}:${r.state}`).join(',')}`;
    if (recorded.current === sig) return;
    recorded.current = sig;
    recordReadings(tenantId, fundId, asOf, ruleResults)
      .then(async (created) => {
        setAlertTick((t) => t + 1);
        if (created > 0) { await sendPendingEmails(tenantId); setAlertTick((t) => t + 1); }
      })
      .catch((e) => { console.error('mandate readings failed', e); recorded.current = ''; });
  }, [tenantId, fundId, loadedFor, balance?.asOf, latestHeld, ruleResults, optionState.status]);
  const openBreaches = breachEntries.filter((e) => e.flag !== 'cleared' && (e.status === 'new' || e.status === 'acknowledged' || e.status === 'investigating')).length;

  const rulesChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { const r = await loadRules(fundId); setRuleRows(r.rules); setBreachReviews(r.reviews); } catch (e) { console.error('rules refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const protectionChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { setProtections(await loadProtections(fundId)); } catch (e) { console.error('protection refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };
  const unprotected = protectionList.filter((p) => p.stop === 'no' && p.hedge === 'no').length;

  const picksChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { setPicks(await loadLotPicks(fundId)); } catch (e) { console.error('lot picks refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const tabs = useMemo(() => [
    { id: 'performance' as const, label: 'Performance', icon: LineChart },
    { id: 'gains' as const, label: 'Gains & lots', icon: Layers },
    { id: 'exposure' as const, label: 'Allocation & exposure', icon: Scale },
    { id: 'margin' as const, label: 'Margin & stress', icon: Landmark },
    { id: 'rules' as const, label: openBreaches ? `Rules & breaches (${openBreaches})` : 'Rules & breaches', icon: Gavel },
    { id: 'protection' as const, label: unprotected ? `Stops & hedges (${unprotected} bare)` : 'Stops & hedges', icon: Shield },
    { id: 'checks' as const, label: held.size ? `Data checks (${held.size} held)` : 'Data checks', icon: ShieldAlert },
    { id: 'snapshots' as const, label: 'Snapshots', icon: Camera },
    { id: 'allocation' as const, label: 'Strategies & splits', icon: PieChart },
    { id: 'settings' as const, label: 'Settings', icon: SlidersHorizontal },
    ...(access?.isAdmin ? [{ id: 'access' as const, label: 'Team access', icon: KeyRound }] : []),
    { id: 'history' as const, label: 'Change history', icon: History },
  ], [access?.isAdmin, held.size, openBreaches, unprotected]);

  const locked = access && !access.isAdmin && !access.permissions.includes('view_analytics');

  return (
    <div className="space-y-6">
      <PageHeader title="Portfolio" strong="Analytics" intro="Returns, gains, allocation and exposure for each fund, worked out from your Interactive Brokers statements, plus the strategy splits, limits and team access behind them.">
        <FundSelect funds={funds} value={fundId} onChange={(id) => { setFundId(id); setMessage(''); }} />
        {needsFx && (
          <div role="group" aria-label="Currency shown" className="flex rounded-lg border border-slate-700 p-0.5 text-xs">
            {([['report', reportCcy], ['statement', statementCcy]] as const).map(([k, label]) => (
              <button key={k} onClick={() => setShowIn(k)} disabled={k === 'report' && fxState.status !== 'ready'}
                className={`px-3 py-1.5 rounded-md transition-colors disabled:opacity-40 ${showIn === k && (k === 'statement' || fxState.status === 'ready') ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-400 hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
        {tenantId && user && <AlertBell tenantId={tenantId} userId={user.id} funds={funds} refreshKey={alertTick} onOpenFund={(id) => { setFundId(id); setTab('rules'); setMessage(''); }} />}
        <button onClick={load} disabled={loading} title="Reload" aria-label="Reload" className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </PageHeader>

      <TenantNotice state={tenantState} retry={retry} />
      {(error || fundsError) && <div className="flex items-start gap-2 text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-3"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{error || fundsError}</div>}
      {message && <div className="flex items-start gap-2 text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-3"><CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />{message}</div>}
      {needsFx && months.length > 0 && (
        <div className={`flex items-start gap-2 text-sm rounded-lg px-4 py-3 border ${fxState.status === 'error' ? 'text-amber-200 bg-amber-500/10 border-amber-500/20' : 'text-slate-300 bg-slate-800/40 border-slate-700'}`}>
          {fxState.status === 'loading' ? <Loader2 className="w-4 h-4 mt-0.5 shrink-0 animate-spin text-cyan-400" /> : <Coins className="w-4 h-4 mt-0.5 shrink-0 text-cyan-400" />}
          <span>
            {fxState.status === 'loading' && `Looking up daily ${statementCcy} to ${reportCcy} exchange rates. Figures are in ${statementCcy} until they arrive.`}
            {fxState.status === 'error' && `${fxState.message} Figures are shown in ${statementCcy}, the currency of your statements.`}
            {fxState.status === 'ready' && (rate
              ? `Shown in ${reportCcy}. Balances use the rate on their own date, money in and out the rate on the day it moved, trades the rate on the trade date, and income and costs the month-end rate. Currency movement is part of investment gains. Latest rate ${fxState.fx.latest.toFixed(4)} on ${fxState.fx.latestDate}.`
              : `Shown in ${statementCcy}, the currency your Interactive Brokers statements are valued in.`)}
          </span>
        </div>
      )}

      {held.size > 0 && tab !== 'checks' && (
        <button onClick={() => setTab('checks')} className="w-full flex items-start gap-2 text-left text-sm text-amber-200 bg-amber-500/10 border border-amber-500/20 rounded-lg px-4 py-3 hover:bg-amber-500/15 transition-colors">
          <ShieldAlert className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{held.size === 1 ? `${[...held][0]} is` : `${held.size} months are`} held for review because the statement data failed a check. Those figures are shown as provisional. Open Data checks to review.</span>
        </button>
      )}

      {tenantId && !fundsError && !funds.length && !loading ? (
        <div className="text-center py-16 bg-slate-900 border border-slate-800 rounded-xl">
          <p className="text-white font-medium">No active funds yet</p>
          <p className="text-sm text-slate-400 mt-1">Create a fund first, then come back to set up analytics.</p>
        </div>
      ) : locked ? (
        <div className="text-center py-16 bg-slate-900 border border-slate-800 rounded-xl">
          <Lock className="w-8 h-8 text-slate-500 mx-auto" />
          <p className="text-white font-medium mt-3">You do not have analytics access for this fund</p>
          <p className="text-sm text-slate-400 mt-1">Ask the fund owner to give you "View analytics" under Team access.</p>
        </div>
      ) : !setup || !access || !tenantId || !user ? (
        <div className="flex justify-center py-20"><Loader2 className="w-6 h-6 animate-spin text-slate-500" /></div>
      ) : (
        <>
          <div className="flex gap-1 border-b border-slate-800 overflow-x-auto">
            {tabs.map((t) => (
              <button key={t.id} onClick={() => setTab(t.id)}
                className={`flex items-center gap-2 px-4 py-2.5 text-sm whitespace-nowrap border-b-2 -mb-px transition-colors ${tab === t.id ? 'border-cyan-400 text-white' : 'border-transparent text-slate-400 hover:text-slate-200'}`}>
                <t.icon className="w-4 h-4" />{t.label}
              </button>
            ))}
          </div>
          <div key={`${tab}-${fundId}`} className="animate-fadeIn">
            {tab === 'performance' && (
              <PerformanceTab months={shownMonths} fiscalStart={setup.settings?.fiscal_year_start_month ?? 7} currency={shownCcy} benchmark={benchmark} riskFreePct={Number(setup.settings?.risk_free_rate_pct ?? 0)} />
            )}
            {tab === 'gains' && book && (
              <GainsTab book={book} months={shownMonths} fiscalStart={setup.settings?.fiscal_year_start_month ?? 7} currency={shownCcy}
                canEdit={can('edit_allocations')} tenantId={tenantId} fundId={fundId} picks={picks} onPicksChanged={picksChanged} />
            )}
            {tab === 'exposure' && (
              <ExposureTab holdings={shownHoldings} balance={shownBalance} allocations={setup.allocations} strategies={setup.strategies} groupings={setup.groupings} currency={shownCcy} />
            )}
            {tab === 'margin' && (
              <MarginTab holdings={shownHoldings} balance={shownBalance} limitPct={setup.settings?.borrowing_limit_pct ?? 25} currency={shownCcy}
                canStress={can('run_stress_tests')} provisional={!!months.length && held.has(months[months.length - 1].month)} optionState={optionState} />
            )}
            {tab === 'protection' && (
              <ProtectionTab list={protectionList} rows={protections} optionState={optionState} currency={shownCcy} asOf={balance?.asOf ?? ''}
                tenantId={tenantId} fundId={fundId} userId={user.id} fourEyes={!!setup.settings?.four_eyes}
                canRecord={can('edit_rules')} canVerify={can('approve_rules_limits')} names={names} onChanged={protectionChanged} />
            )}
            {tab === 'rules' && setup.settings && (
              <RulesTab rules={ruleRows} builtins={builtins} live={live} settings={setup.settings} results={ruleResults} entries={breachEntries} tenantId={tenantId} fundId={fundId} userId={user.id}
                asOf={balance?.asOf ?? ''} provisional={latestHeld} isAdmin={access.isAdmin} alertTick={alertTick}
                can={{ editRules: can('edit_rules'), approveRules: can('approve_rules_limits'), approveExceptions: can('approve_exceptions') }} names={names} onChanged={rulesChanged} />
            )}
            {tab === 'checks' && (
              <DataChecksTab issues={issues} reviews={reviews} tenantId={tenantId} fundId={fundId} canApprove={can('approve_data_fixes')} names={names} onChanged={reviewsChanged} />
            )}
            {tab === 'snapshots' && (
              <SnapshotsTab snapshots={snapshots} current={currentFigures} currency={shownCcy} asOfMonth={months[months.length - 1]?.month ?? ''}
                heldMonths={[...held].sort()} canTake={can('export_reports')} tenantId={tenantId} fundId={fundId} names={names} onChanged={snapshotsChanged} />
            )}
            {tab === 'allocation' && (
              <AllocationTab tenantId={tenantId} fundId={fundId} holdings={holdings} strategies={setup.strategies}
                allocations={setup.allocations} groupings={setup.groupings} canEdit={can('edit_allocations')} onChanged={changed} />
            )}
            {tab === 'settings' && (setup.settings ? (
              <SettingsTab tenantId={tenantId} fundId={fundId} settings={setup.settings} strategies={setup.strategies}
                canEditSettings={access.isAdmin} canEditStrategies={can('edit_allocations')} onChanged={changed} />
            ) : <p className="text-sm text-slate-400">Settings are not available for this fund yet.</p>)}
            {tab === 'access' && access.isAdmin && <PermissionsTab tenantId={tenantId} userId={user.id} funds={funds} />}
            {tab === 'history' && <AuditTab tenantId={tenantId} fundId={fundId} strategies={setup.strategies} names={names} />}
          </div>
        </>
      )}
    </div>
  );
}
