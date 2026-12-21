'use client';
import { useState } from 'react';
import { inviteLink } from '@/lib/invite';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Badge } from './ui/card';

/** The link of a new invitation. It is shown this one time, because only its fingerprint is stored. */
export function NewLink({ invitation, onClose }) {
  const [copied, setCopied] = useState(false);
  const link = inviteLink(invitation.token);
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); } catch { setCopied(false); } };
  return (
    <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3 text-xs" role="status">
      <p>{invitation.email} has no account yet. Send them this link yourself: NEXORA sends no emails for this. It works once, until {new Date(invitation.expiresAt).toLocaleDateString()}, and only for this address. You see it only now.</p>
      <div className="flex flex-wrap gap-2">
        <Input readOnly value={link} aria-label="Invitation link" onFocus={(e) => e.target.select()} className="h-8 min-w-0 flex-1 basis-48 font-mono text-xs" />
        <Button size="sm" type="button" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button><Button size="sm" type="button" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      <p className="text-muted-foreground">Email addresses are not checked, so give the link only to that person.</p>
    </div>
  );
}

export function OpenInvitations({ items, onWithdraw }) {
  if (!items.length) return null;
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-medium text-muted-foreground">Open invitations</h4>
      <ul className="divide-y divide-border rounded-lg border border-border">
        {items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-3 py-2.5">
            <span className="min-w-0"><span className="block truncate text-sm">{i.email}</span><span className="block text-xs text-muted-foreground">Invited by {i.invitedBy ?? 'a former member'}, until {new Date(i.expiresAt).toLocaleDateString()}</span></span>
            <span className="flex items-center gap-2"><Badge>{i.role}</Badge><Button size="sm" variant="ghost" onClick={() => onWithdraw(i.id)}>Withdraw</Button></span>
          </li>
        ))}
      </ul>
    </div>
  );
}
