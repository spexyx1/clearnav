import { useEffect, useMemo, useState } from 'react';
import { isOption } from './fundValuation';
import { loadUnderlyings, optionExposure, type OptionTotals } from './optionExposure';
import type { FundHolding } from './analytics';

export type OptionState =
  | { status: 'none' } | { status: 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; totals: OptionTotals };

type Series = { status: 'none' } | { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; series: Awaited<ReturnType<typeof loadUnderlyings>> };

export function useOptionExposure(holdings: FundHolding[], asOf: string): OptionState {
  const optionKey = useMemo(() => holdings.filter((h) => isOption(h.assetCategory, h.symbol)).map((h) => h.symbol).sort().join('|'), [holdings]);
  const [s, setS] = useState<Series>({ status: 'none' });
  useEffect(() => {
    if (!optionKey || !asOf) { setS({ status: 'none' }); return; }
    let live = true;
    setS({ status: 'loading' });
    loadUnderlyings(holdings, asOf)
      .then((series) => { if (live) setS({ status: 'ready', series }); })
      .catch((e: Error) => { if (live) setS({ status: 'error', message: e.message }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [optionKey, asOf]);
  return useMemo<OptionState>(() => (s.status === 'ready' ? { status: 'ready', totals: optionExposure(holdings, s.series.series, s.series.errors) } : s), [s, holdings]);
}
