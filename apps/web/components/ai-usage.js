'use client';
import { useEffect, useState } from 'react';
import { CircleCheck, CircleAlert, CircleDashed } from 'lucide-react';
import { api } from '@/lib/api';
import { Button } from './ui/button';
import { Input, Field } from './ui/input';
import { Card, CardHeader, CardTitle, CardDescription, CardContent, Badge, EmptyState } from './ui/card';

const money = (n, digits = 2) => `$${Number(n).toFixed(digits)}`;
const compact = (n) => new Intl.NumberFormat('en', { notation: 'compact' }).format(n);

/** Overview card: month-to-date spend vs budget plus 30-day totals. Data comes only from recorded calls. */
export function AiUsageCard({ basePath }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api(`${basePath}/ai/usage?days=30`).then((r) => setData(r.data), (e) => setError(e.message));
  }, [basePath]);

  return (
    <Card>
      <CardHeader>
        <div><CardTitle>AI usage & cost</CardTitle><CardDescription>This month, estimated from model prices</CardDescription></div>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? <p className="text-xs text-destructive">{error}</p> : !data ? <p className="text-xs text-muted-foreground">Loading…</p> : (
          <>
            <BudgetBar budget={data.budget} />
            {data.totals.calls === 0 ? (
              <EmptyState title="No AI calls yet">Calls are recorded here as soon as agents work.</EmptyState>
            ) : (
              <dl className="grid grid-cols-3 gap-2 text-center">
                <Stat k="Calls (30d)" v={compact(data.totals.calls)} />
                <Stat k="Tokens (30d)" v={compact(data.totals.inputTokens + data.totals.outputTokens)} />
                <Stat k="Errors (30d)" v={compact(data.totals.errors)} />
              </dl>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function BudgetBar({ budget }) {
  const pct = budget.limitUsd > 0 ? Math.min(100, (budget.spentUsd / budget.limitUsd) * 100) : 100;
  const tone = pct >= 90 ? 'bg-destructive' : pct >= 70 ? 'bg-amber-500' : 'bg-primary';
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between text-xs">
        <span><span className="text-base font-semibold">{money(budget.spentUsd)}</span> <span className="text-muted-foreground">of {money(budget.limitUsd)}</span></span>
        <span className="text-muted-foreground">{budget.source === 'platform_default' ? 'default limit' : budget.hardLimit ? 'hard limit' : 'soft limit'}</span>
      </div>
      <div className="h-1.5 rounded-full bg-muted"><div className={`h-1.5 rounded-full ${tone}`} style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

const Stat = ({ k, v }) => (
  <div className="rounded-lg bg-muted/50 px-2 py-2"><dd className="text-sm font-semibold">{v}</dd><dt className="text-[11px] text-muted-foreground">{k}</dt></div>
);

/** Settings section: monthly budget (admins) and provider configuration status. */
export function AiSettings({ basePath, workspaceId, canEdit }) {
  const [usage, setUsage] = useState(null);
  const [providers, setProviders] = useState(null);
  const [limit, setLimit] = useState('');
  const [hard, setHard] = useState(true);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    api(`${basePath}/ai/usage?days=30`).then((r) => {
      setUsage(r.data);
      setLimit(String(r.data.budget.limitUsd));
      setHard(r.data.budget.hardLimit);
    });
    api(`/workspaces/${workspaceId}/ai/providers`).then((r) => setProviders(r.data));
  }, [basePath, workspaceId]);

  const save = async (e) => {
    e.preventDefault();
    setMsg(null);
    try {
      const value = Math.round(Number(limit) * 100) / 100;
      await api(`${basePath}/ai/budget`, { method: 'PUT', body: { monthlyLimitUsd: value, hardLimit: hard } });
      setMsg({ ok: true, text: 'Budget saved.' });
    } catch (err) {
      setMsg({ ok: false, text: err.message });
    }
  };

  return (
    <section className="max-w-2xl space-y-4">
      <h2 className="text-sm font-semibold">AI spending</h2>
      <Card>
        <CardContent className="space-y-3 pt-5">
          {usage ? <p className="text-xs text-muted-foreground">Spent this month: <span className="font-medium text-foreground">{money(usage.budget.spentUsd, 4)}</span> (estimated)</p> : null}
          {canEdit ? (
            <form onSubmit={save} className="space-y-3">
              <Field label="Monthly limit (USD)" htmlFor="limit" hint="Calls that could push spend over a hard limit are refused before they are made.">
                <Input id="limit" type="number" min="0" max="100000" step="0.01" value={limit} onChange={(e) => setLimit(e.target.value)} className="w-40" />
              </Field>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={hard} onChange={(e) => setHard(e.target.checked)} /> Hard limit (block calls at the limit)
              </label>
              <div className="flex items-center gap-3">
                <Button type="submit" variant="secondary" size="sm">Save budget</Button>
                {msg ? <span className={`text-xs ${msg.ok ? 'text-emerald-500' : 'text-destructive'}`}>{msg.text}</span> : null}
              </div>
            </form>
          ) : <p className="text-xs text-muted-foreground">Only admins can change the budget.</p>}
        </CardContent>
      </Card>

      <h2 className="pt-4 text-sm font-semibold">AI providers</h2>
      <Card>
        <CardContent className="divide-y divide-border p-0">
          {(providers ?? []).map((p) => <ProviderRow key={p.provider} p={p} />)}
          {!providers ? <p className="p-4 text-xs text-muted-foreground">Loading…</p> : null}
        </CardContent>
      </Card>
      <p className="text-xs text-muted-foreground">Keys are set by the platform administrator in the server environment, never in the browser. Prices are estimates until verified.</p>
    </section>
  );
}

const REASONS = {
  local_only: 'Off (local-only mode)', cloud_mode: 'Off (cloud mode)', auth_failed: 'Key rejected',
  not_running: 'Ollama not running', model_not_installed: 'Model not downloaded',
};
export const PROVIDER_NAMES = { ollama: 'Ollama (this computer)', groq: 'Groq', gemini: 'Google Gemini', xai: 'xAI Grok', mistral: 'Mistral AI' };

function ProviderRow({ p }) {
  const state = !p.configured ? [REASONS[p.reason] ?? 'Not configured', 'default', CircleDashed]
    : p.available ? ['Available', 'success', CircleCheck]
    : [REASONS[p.reason] ?? 'Temporarily unavailable', 'warning', CircleAlert];
  const [label, tone, Icon] = state;
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3">
      <div className="min-w-0">
        <p className="flex items-center gap-2 text-sm font-medium"><Icon className="size-4 text-muted-foreground" />{PROVIDER_NAMES[p.provider] ?? p.provider}</p>
        <p className="mt-1 truncate text-xs text-muted-foreground">{p.models.map((m) => m.id).join(' · ')}</p>
      </div>
      <Badge tone={tone}>{label}</Badge>
    </div>
  );
}
