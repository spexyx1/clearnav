import { useState } from 'react';
import BreachRegister from './BreachRegister';
import RuleBook from './RuleBook';
import type { LiveRule, RegisterEntry, Result, RuleRow } from '../../../lib/rules';

interface Props {
  rules: RuleRow[]; builtins: LiveRule[]; results: Result[]; entries: RegisterEntry[];
  tenantId: string; fundId: string; userId: string; asOf: string; provisional: boolean; fourEyes: boolean;
  can: { editRules: boolean; approveRules: boolean; approveExceptions: boolean };
  names: Record<string, string>; onChanged: (msg: string) => void;
}

export default function RulesTab({ rules, builtins, results, entries, tenantId, fundId, userId, asOf, provisional, fourEyes, can, names, onChanged }: Props) {
  const [view, setView] = useState<'register' | 'rules'>('register');
  return (
    <div className="space-y-4">
      <div role="group" aria-label="View" className="inline-flex rounded-lg border border-slate-700 p-0.5 text-sm">
        {([['register', 'Breach register'], ['rules', 'Rules']] as const).map(([k, label]) => (
          <button key={k} onClick={() => setView(k)}
            className={`px-4 py-1.5 rounded-md transition-colors ${view === k ? 'bg-cyan-500/15 text-cyan-200' : 'text-slate-400 hover:text-white'}`}>{label}</button>
        ))}
      </div>
      {view === 'register' ? (
        <BreachRegister entries={entries} unknown={results.filter((r) => r.state === 'unknown')} tenantId={tenantId} fundId={fundId} asOf={asOf} provisional={provisional}
          canReview={can.editRules || can.approveExceptions} canException={can.approveExceptions} names={names} onChanged={onChanged} />
      ) : (
        <RuleBook rules={rules} builtins={builtins} results={results} tenantId={tenantId} fundId={fundId} userId={userId} fourEyes={fourEyes}
          canEdit={can.editRules} canApprove={can.approveRules} names={names} onChanged={onChanged} />
      )}
    </div>
  );
}
