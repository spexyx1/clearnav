import { useState } from 'react';
import AlertLog from './AlertLog';
import BreachRegister from './BreachRegister';
import MandateView from './MandateView';
import RuleBook from './RuleBook';
import type { LiveRule, RegisterEntry, Result, RuleRow } from '../../../lib/rules';
import type { Settings } from '../../../lib/analytics';

interface Props {
  rules: RuleRow[]; builtins: LiveRule[]; live: LiveRule[]; results: Result[]; entries: RegisterEntry[]; settings: Settings;
  tenantId: string; fundId: string; userId: string; asOf: string; provisional: boolean; isAdmin: boolean; alertTick: number;
  can: { editRules: boolean; approveRules: boolean; approveExceptions: boolean };
  names: Record<string, string>; onChanged: (msg: string) => void;
}

const MEASURE_NOTE: Record<Settings['borrowing_measure'], string> = {
  both: 'The borrowing limit is checked against both net value and total assets.',
  nlv: 'The borrowing limit is checked against net value only.',
  aum: 'The borrowing limit is checked against total assets only.',
};

export default function RulesTab({ rules, builtins, live, results, entries, settings, tenantId, fundId, userId, asOf, provisional, isAdmin, alertTick, can, names, onChanged }: Props) {
  const [view, setView] = useState<'mandate' | 'register' | 'rules' | 'alerts'>('mandate');
  return (
    <div className="space-y-4">
      <div role="group" aria-label="View" className="inline-flex rounded-lg border border-slate-700 p-0.5 text-sm">
        {([['mandate', 'Mandate'], ['register', 'Breach register'], ['rules', 'Rules'], ['alerts', 'Alert log']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`px-4 py-1.5 rounded-md transition-colors ${view === k ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-400 hover:text-white'}`}>{label}</button>
        ))}
      </div>
      {view === 'mandate' ? (
        <MandateView rules={[...builtins, ...live]} results={results} borrowingNote={MEASURE_NOTE[settings.borrowing_measure]} asOf={asOf} fundId={fundId} provisional={provisional} refreshKey={alertTick} />
      ) : view === 'alerts' ? (
        <AlertLog fundId={fundId} userId={userId} isAdmin={isAdmin} names={names} refreshKey={alertTick} />
      ) : view === 'register' ? (
        <BreachRegister entries={entries} unknown={results.filter((r) => r.state === 'unknown')} tenantId={tenantId} fundId={fundId} asOf={asOf} provisional={provisional}
          canReview={can.editRules || can.approveExceptions} canException={can.approveExceptions} names={names} onChanged={onChanged} />
      ) : (
        <RuleBook rules={rules} builtins={builtins} results={results} tenantId={tenantId} fundId={fundId} userId={userId} fourEyes={settings.four_eyes}
          canEdit={can.editRules} canApprove={can.approveRules} defaultWarnAt={settings.warn_at_pct} names={names} onChanged={onChanged} />
      )}
    </div>
  );
}
