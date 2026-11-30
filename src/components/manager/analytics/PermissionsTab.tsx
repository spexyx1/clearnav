import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Search, ShieldCheck, UserRound } from 'lucide-react';
import { supabase } from '../../../lib/supabase';
import { PERMISSIONS, type Grant, type Permission } from '../../../lib/analytics';
import type { FundRef } from '../history/useFunds';
import { Empty, Section, Warning, card, input } from '../onboarding/ui';

interface Person { auth_user_id: string; full_name: string | null; email: string; role: string | null }

const ALL = '';

export default function PermissionsTab({ tenantId, userId, funds }: { tenantId: string; userId: string; funds: FundRef[] }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [selected, setSelected] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [p, g] = await Promise.all([
      supabase.from('staff_accounts').select('auth_user_id, full_name, email, role').eq('tenant_id', tenantId).eq('status', 'active').not('auth_user_id', 'is', null).order('full_name'),
      supabase.from('analytics_permissions').select('id, user_id, fund_id, permission, granted_at').eq('tenant_id', tenantId),
    ]);
    if (p.error || g.error) { setError('Could not load team members and their access. Please try again.'); return; }
    const list = ((p.data ?? []) as Person[]).filter((x) => x.auth_user_id !== userId);
    setPeople(list);
    setGrants((g.data ?? []) as Grant[]);
    setSelected((cur) => cur || list[0]?.auth_user_id || '');
  }, [tenantId, userId]);

  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? people.filter((p) => `${p.full_name ?? ''} ${p.email}`.toLowerCase().includes(q)) : people;
  }, [people, query]);

  const person = people.find((p) => p.auth_user_id === selected);
  const mine = grants.filter((g) => g.user_id === selected);
  const grantFor = (perm: Permission, fund: string) => mine.find((g) => g.permission === perm && (g.fund_id ?? ALL) === fund);
  const countFor = (uid: string) => new Set(grants.filter((g) => g.user_id === uid).map((g) => g.permission)).size;

  async function toggle(perm: Permission, fund: string) {
    const key = `${perm}-${fund}`;
    setBusy(key);
    setError('');
    const existing = grantFor(perm, fund);
    const { error: e } = existing
      ? await supabase.from('analytics_permissions').delete().eq('id', existing.id)
      : await supabase.from('analytics_permissions').insert({ tenant_id: tenantId, user_id: selected, fund_id: fund || null, permission: perm, granted_by: userId });
    if (e) setError('That change was not saved. Only the fund owner or an admin can change access.');
    await load();
    setBusy(null);
  }

  const columns = [{ id: ALL, fund_name: 'All funds' }, ...funds];

  return (
    <div className="space-y-4">
      <div className={`${card} p-4 flex items-start gap-3`}>
        <ShieldCheck className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
        <p className="text-sm text-slate-300 leading-relaxed">
          You and other owners or admins always have full access. Tick what each team member may do, either across all funds or for a single fund.
          Every change is recorded in the change history.
        </p>
      </div>
      {error && <Warning>{error}</Warning>}

      <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-4">
        <Section title="Team members">
          <div className="px-5 pb-3">
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people" className={`${input} pl-9`} />
            </div>
          </div>
          {!filtered.length ? <Empty>No active team members with a login yet. Add them under Staff first.</Empty> : (
            <ul className="pb-3 max-h-[480px] overflow-y-auto">
              {filtered.map((p) => {
                const n = countFor(p.auth_user_id);
                const active = p.auth_user_id === selected;
                return (
                  <li key={p.auth_user_id}>
                    <button onClick={() => setSelected(p.auth_user_id)}
                      className={`w-full flex items-center gap-3 px-5 py-2.5 text-left transition-colors ${active ? 'bg-cyan-500/10 border-l-2 border-cyan-400' : 'border-l-2 border-transparent hover:bg-slate-800/60'}`}>
                      <span className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center shrink-0"><UserRound className="w-4 h-4 text-slate-300" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm text-white truncate">{p.full_name || p.email}</span>
                        <span className="block text-xs text-slate-500 truncate">{n ? `${n} permission${n === 1 ? '' : 's'}` : 'No analytics access'}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Section>

        <Section title={person ? person.full_name || person.email : 'Choose a person'} hint={person ? `${person.email}${person.role ? ` · ${person.role.replace(/_/g, ' ')}` : ''}` : undefined}>
          {!person ? <Empty>Pick a team member on the left to set their access.</Empty> : (
            <div className="overflow-x-auto pb-4">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-xs uppercase tracking-wider text-slate-500 border-b border-slate-700/60">
                    <th className="text-left font-medium px-5 py-2">Permission</th>
                    {columns.map((c) => <th key={c.id || 'all'} className="font-medium px-3 py-2 text-center whitespace-nowrap">{c.fund_name}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {PERMISSIONS.map((p) => {
                    const allOn = !!grantFor(p.key, ALL);
                    return (
                      <tr key={p.key} className="border-b border-slate-800/60 last:border-0 hover:bg-slate-800/30">
                        <td className="px-5 py-3">
                          <p className="text-white">{p.label}</p>
                          <p className="text-xs text-slate-500 mt-0.5">{p.hint}</p>
                        </td>
                        {columns.map((c) => {
                          const on = !!grantFor(p.key, c.id);
                          const inherited = !on && c.id !== ALL && allOn;
                          const key = `${p.key}-${c.id}`;
                          return (
                            <td key={c.id || 'all'} className="px-3 py-3 text-center">
                              <button onClick={() => toggle(p.key, c.id)} disabled={!!busy || inherited}
                                title={inherited ? 'Already allowed through "All funds"' : on ? 'Remove' : 'Allow'}
                                aria-label={`${on ? 'Remove' : 'Allow'} ${p.label} for ${c.fund_name}`}
                                className={`w-6 h-6 rounded-md border inline-flex items-center justify-center transition-all ${busy === key ? 'animate-pulse' : ''}
                                  ${on ? 'bg-cyan-500 border-cyan-400 text-slate-950 hover:bg-cyan-400' : inherited ? 'bg-cyan-500/20 border-cyan-500/40 text-cyan-300 cursor-not-allowed' : 'border-slate-600 hover:border-cyan-400'}`}>
                                {(on || inherited) && <Check className="w-4 h-4" />}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {!grantFor('view_analytics', ALL) && !mine.some((g) => g.permission === 'view_analytics') && mine.length > 0 && (
                <div className="px-5 pt-4"><Warning>This person also needs "View analytics" to open the analytics screens.</Warning></div>
              )}
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}
