/**
 * Every service NEXORA can connect to, and exactly what it does there. Shown to the user before connecting.
 *  read: comes into NEXORA when a person asks · create/update/execute: leaves NEXORA, only after an approval
 */
export const PROVIDERS = {
  google: {
    name: 'Gmail', auth: 'oauth', signIn: 'Google', keys: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', does: [{ kind: 'execute', text: 'Send emails you approved, from your address' }],
    never: 'It cannot read, change or delete your emails.',
  },
  instagram: {
    name: 'Instagram', auth: 'oauth', signIn: 'Facebook', keys: 'META_APP_ID and META_APP_SECRET', does: [{ kind: 'read', text: 'Read the name of your account' }, { kind: 'execute', text: 'Videos you approved, as public Reels on your account' }],
    never: 'It never reads messages, and never deletes posts, follows, likes or comments.',
  },
  hubspot: {
    name: 'HubSpot', auth: 'token', does: [{ kind: 'read', text: 'Import contacts as leads when you ask' }, { kind: 'create', text: 'Add leads you approved as contacts' }, { kind: 'update', text: 'Update contacts with the same email address' }],
    never: 'It never deletes contacts and never contacts anyone.',
  },
  github: {
    name: 'GitHub', auth: 'token', does: [{ kind: 'read', text: 'Read the repositories you list' }, { kind: 'create', text: 'Open a pull request with a project version you approved' }],
    never: 'It never merges, deletes or changes your main branch.',
  },
};
