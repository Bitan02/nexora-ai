'use client';
import { useState } from 'react';
import { Button } from './ui/button';
import { Select } from './ui/input';

const AREAS = { finance: 'Finance', support: 'Customer tickets', sales: 'Leads' };

/** What one member or viewer may see and do in each business. */
export function MemberAccess({ member, businesses, mayMakeAdmin, onSave }) {
  const [all, setAll] = useState(member.allBusinesses);
  const [rows, setRows] = useState(() => Object.fromEntries(businesses.map((b) => {
    const a = member.access.find((x) => x.businessId === b.id);
    return [b.id, { role: a?.role ?? '', areas: a?.areas ?? [] }];
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const locked = !mayMakeAdmin && member.access.some((a) => a.role === 'admin');
  const set = (id, change) => setRows((r) => ({ ...r, [id]: { ...r[id], ...change } }));
  const usual = all ? member.role : 'none';

  const save = async () => {
    setBusy(true); setError(null);
    // A business without an entry follows the setting for all. An opened area needs an entry, with the usual role.
    const list = Object.entries(rows).filter(([, r]) => r.role || (r.areas.length && usual !== 'none'))
      .map(([businessId, r]) => ({ businessId, role: r.role || usual, areas: ['none', 'admin'].includes(r.role) ? [] : r.areas }));
    try { await onSave({ allBusinesses: all, businesses: list }); } catch (e) { setError(e.message); setBusy(false); }
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-muted/40 p-3 text-xs">
      {locked ? <p>This person is admin of a business, so only an owner can change this.</p> : null}
      <label className="flex items-center gap-2"><input type="checkbox" checked={all} disabled={locked} onChange={(e) => setAll(e.target.checked)} />May open every business, also new ones</label>
      <ul className="space-y-3">
        {businesses.map((b) => {
          const r = rows[b.id];
          const role = r.role || usual;
          return (
            <li key={b.id} className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="w-full truncate font-medium">{b.name}</span>
              <Select value={r.role} disabled={locked} aria-label={`Role in ${b.name}`} className="h-7 w-44 py-0 text-xs" onChange={(e) => set(b.id, { role: e.target.value })}>
                <option value="">{usual === 'none' ? 'No access' : `As usual (${usual})`}</option>
                {usual === 'none' ? null : <option value="none">No access</option>}
                <option value="viewer">viewer: only look</option>
                <option value="member">member: also work</option>
                {mayMakeAdmin || r.role === 'admin' ? <option value="admin">admin: also decide</option> : null}
              </Select>
              {role === 'none' ? null : role === 'admin' ? <span className="text-muted-foreground">Sees everything in this business and decides about approvals</span> : Object.entries(AREAS).map(([key, label]) => (
                <label key={key} className="flex items-center gap-1.5">
                  <input type="checkbox" disabled={locked} checked={r.areas.includes(key)} onChange={(e) => set(b.id, { areas: e.target.checked ? [...r.areas, key] : r.areas.filter((x) => x !== key) })} />{label}
                </label>
              ))}
            </li>
          );
        })}
      </ul>
      {error ? <p role="alert" className="text-destructive">{error}</p> : null}
      <Button size="sm" disabled={busy || locked} onClick={save}>Save access</Button>
    </div>
  );
}
