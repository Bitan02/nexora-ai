'use client';
import Link from 'next/link';
import { Badge } from './ui/card';

const ITEM_TONE = { fact: 'success', estimate: 'warning', assumption: 'warning', recommendation: 'primary' };
const ACTION_LABEL = { done: 'Done', waiting_for_approval: 'Sent for approval', refused: 'Not carried out' };

/** What an agent returned. Always rendered as plain text, so nothing a model writes can run in the page. */
export function Report({ output: out, approvalsHref }) {
  return (
    <div className="space-y-4 text-sm">
      <p className="break-words">{out.summary}</p>
      <ul className="space-y-2">
        {out.items.map((i, n) => (
          <li key={n} className="flex items-start gap-2 text-xs"><Badge tone={ITEM_TONE[i.kind]}>{i.kind}</Badge>
            <span className="min-w-0 break-words">{i.text}{i.source ? <span className="text-muted-foreground"> ({i.source.replaceAll('_', ' ')})</span> : null}</span></li>
        ))}
      </ul>
      {out.checks.relabelledFacts ? <p className="text-xs text-muted-foreground">{out.checks.relabelledFacts} claim(s) were presented as facts without a valid source, so they are shown as assumptions.</p> : null}
      {out.deliverable ? <div className="whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-4 leading-relaxed">{out.deliverable}</div> : null}
      {out.actions?.length ? (
        <div>
          <p className="mb-1 text-xs font-medium">Actions</p>
          <ul className="space-y-1 text-xs">
            {out.actions.map((a, n) => (
              <li key={n} className="break-words">{ACTION_LABEL[a.status]}: {a.tool} {a.args?.title ?? a.args?.value ?? ''}{a.detail ? ` (${a.detail})` : ''}{' '}
                {a.status === 'waiting_for_approval' ? <Link href={approvalsHref} className="text-primary hover:underline">Open approvals</Link> : null}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
