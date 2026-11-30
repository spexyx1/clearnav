import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, History, KeyRound, Layers, LineChart, Loader2, Lock, PieChart, RefreshCw, Scale, SlidersHorizontal } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { useAuth } from '../../../lib/auth';
import { useTenantId } from '../../../lib/useTenantId';
import { loadFundData, valueFund, type ClassValuation, type FundData } from '../../../lib/fundValuation';
import { buildLots, loadLotPicks, type LotPick } from '../../../lib/lots';
import { benchmarkDates, loadBenchmark, type BenchmarkState } from '../../../lib/benchmark';
import { fundMonths } from '../../../lib/portfolioReturns';
import { fundBalance } from '../../../lib/exposure';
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

type Tab = 'performance' | 'gains' | 'exposure' | 'allocation' | 'settings' | 'access' | 'history';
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
  const [currency, setCurrency] = useState('USD');
  const [names, setNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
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
    setError('');
    try {
      const a = await loadAccess(tenantId, fundId);
      setAccess(a);
      if (!a.isAdmin && !a.permissions.includes('view_analytics')) { setSetup(null); setHoldings([]); setValuations([]); setFundData(null); setPicks([]); return; }
      const [s, d, staff, fund, p] = await Promise.all([
        loadAnalyticsSetup(fundId),
        loadFundData(fundId),
        supabase.from('staff_accounts').select('auth_user_id, full_name, email').eq('tenant_id', tenantId).not('auth_user_id', 'is', null),
        supabase.from('funds').select('base_currency').eq('id', fundId).maybeSingle(),
        loadLotPicks(fundId),
      ]);
      const v = valueFund(d);
      setSetup(s);
      setFundData(d);
      setPicks(p);
      setValuations(v);
      setHoldings(fundHoldings(v));
      setCurrency(fund.data?.base_currency || 'USD');
      setNames(Object.fromEntries((staff.data ?? []).map((p) => [p.auth_user_id, p.full_name || p.email])));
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

  const months = useMemo(() => fundMonths(valuations), [valuations]);
  const balance = useMemo(() => fundBalance(valuations), [valuations]);
  const lotMethod = setup?.settings?.lot_method ?? 'FIFO';
  const book = useMemo(() => (fundData ? buildLots(fundData, valuations, lotMethod, picks) : null), [fundData, valuations, lotMethod, picks]);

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

  const picksChanged = async (msg: string) => {
    setMessage(msg);
    if (!fundId) return;
    try { setPicks(await loadLotPicks(fundId)); } catch (e) { console.error('lot picks refresh failed', e); setError('Saved, but the screen could not refresh. Please reload.'); }
  };

  const tabs = useMemo(() => [
    { id: 'performance' as const, label: 'Performance', icon: LineChart },
    { id: 'gains' as const, label: 'Gains & lots', icon: Layers },
    { id: 'exposure' as const, label: 'Allocation & exposure', icon: Scale },
    { id: 'allocation' as const, label: 'Strategies & splits', icon: PieChart },
    { id: 'settings' as const, label: 'Settings', icon: SlidersHorizontal },
    ...(access?.isAdmin ? [{ id: 'access' as const, label: 'Team access', icon: KeyRound }] : []),
    { id: 'history' as const, label: 'Change history', icon: History },
  ], [access?.isAdmin]);

  const locked = access && !access.isAdmin && !access.permissions.includes('view_analytics');

  return (
    <div className="space-y-6">
      <PageHeader title="Portfolio" strong="Analytics" intro="Returns, gains, allocation and exposure for each fund, worked out from your Interactive Brokers statements, plus the strategy splits, limits and team access behind them.">
        <FundSelect funds={funds} value={fundId} onChange={(id) => { setFundId(id); setMessage(''); }} />
        <button onClick={load} disabled={loading} title="Reload" aria-label="Reload" className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition">
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </PageHeader>

      <TenantNotice state={tenantState} retry={retry} />
      {(error || fundsError) && <div className="flex items-start gap-2 text-sm text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-4 py-3"><AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />{error || fundsError}</div>}
      {message && <div className="flex items-start gap-2 text-sm text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-4 py-3"><CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />{message}</div>}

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
              <PerformanceTab months={months} fiscalStart={setup.settings?.fiscal_year_start_month ?? 7} currency={currency} settingsCurrency={setup.settings?.base_currency ?? currency} benchmark={benchmark} />
            )}
            {tab === 'gains' && book && (
              <GainsTab book={book} months={months} fiscalStart={setup.settings?.fiscal_year_start_month ?? 7} currency={currency}
                canEdit={can('edit_allocations')} tenantId={tenantId} fundId={fundId} picks={picks} onPicksChanged={picksChanged} />
            )}
            {tab === 'exposure' && (
              <ExposureTab holdings={holdings} balance={balance} allocations={setup.allocations} strategies={setup.strategies} groupings={setup.groupings} currency={currency} />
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
