'use client';
import Link from 'next/link';
import { Badge } from './ui/card';

const ITEM_TONE = { fact: 'success', estimate: 'warning', assumption: 'warning', recommendation: 'primary' };
const ACTION_LABEL = { done: 'Done', waiting_for_approval: 'Sent for approval', refused: 'Not carried out' };

const isWeb = (s) => /^https?:\/\//i.test(s ?? '') && URL.canParse(s);

/** The address stays visible, because a page's own title can claim anything. */
function WebLink({ url, children }) {
  return <a href={url} target="_blank" rel="noopener noreferrer nofollow" title={url} className="text-primary hover:underline">{children ?? new URL(url).hostname}</a>;
}
const Source = ({ value, documents }) => (value ? <span className="text-muted-foreground"> ({isWeb(value) ? <WebLink url={value} /> : documents?.find((d) => d.source === value)?.title ?? value.replaceAll('_', ' ')})</span> : null);

/** What an agent returned. Always rendered as plain text, so nothing a model writes can run in the page. */
export function Report({ output: out, approvalsHref }) {
  return (
    <div className="space-y-4 text-sm">
      <p className="break-words">{out.summary}</p>
      <ul className="space-y-2">
        {out.items.map((i, n) => (
          <li key={n} className="flex items-start gap-2 text-xs"><Badge tone={ITEM_TONE[i.kind]}>{i.kind}</Badge>
            <span className="min-w-0 break-words">{i.text}<Source value={i.source} documents={out.documents} /></span></li>
        ))}
      </ul>
      {out.checks.relabelledFacts ? <p className="text-xs text-muted-foreground">{out.checks.relabelledFacts} claim(s) were presented as facts without a valid source, so they are shown as assumptions.</p> : null}
      {out.checks.unknownLinks?.length ? <p className="break-words text-xs text-muted-foreground">The agent was never shown these links, so they may be invented: {out.checks.unknownLinks.join(', ')}</p> : null}
      {out.deliverable ? <div className="whitespace-pre-wrap break-words rounded-lg border border-border bg-background p-4 leading-relaxed">{out.deliverable}</div> : null}
      {out.web ? (
        <div className="text-xs">
          <p className="mb-1 font-medium">Web research</p>
          {out.web.queries.length ? <p className="break-words text-muted-foreground">Searched for: {out.web.queries.join('; ')}</p> : null}
          <ul className="space-y-1">
            {out.web.pages.filter((p) => isWeb(p.url)).map((p) => <li key={p.url} className="break-words">Opened <WebLink url={p.url} />{p.title ? <span className="text-muted-foreground">: {p.title}</span> : null}</li>)}
          </ul>
        </div>
      ) : null}
      {out.actions?.length ? (
        <div>
          <p className="mb-1 text-xs font-medium">Actions</p>
          <ul className="space-y-1 text-xs">
            {out.actions.map((a, n) => (
              <li key={n} className="break-words">{a.automatic ? 'Done by a rule, without asking' : ACTION_LABEL[a.status]}: {a.tool} {a.args?.title ?? a.args?.value ?? a.args?.content ?? ''}{a.detail ? ` (${a.detail})` : ''}{' '}
                {a.status === 'waiting_for_approval' ? <Link href={approvalsHref} className="text-primary hover:underline">Open approvals</Link> : null}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
