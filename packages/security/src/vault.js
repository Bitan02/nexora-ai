import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { conflict } from '@nexora/shared';

const encrypt = (key, data, context) => {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv).setAAD(Buffer.from(context));
  const body = Buffer.concat([c.update(data), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]);
};
const decrypt = (key, data, context) => {
  const d = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(context)).setAuthTag(data.subarray(12, 28));
  return Buffer.concat([d.update(data.subarray(28)), d.final()]);
};

/**
 * Encrypts access keys of connected services. Every value has its own random key, which is encrypted with the master key.
 * `context` (whose value it is) is part of the encryption, so a value copied to another business can't be opened there.
 * @param {string} [masterKey] 32 bytes in base64, from NEXORA_MASTER_KEY
 */
export function createVault(masterKey = process.env.NEXORA_MASTER_KEY) {
  const bytes = Buffer.from(masterKey?.trim() ?? '', 'base64');
  const master = bytes.length === 32 ? bytes : null;
  const need = () => { if (!master) throw conflict('Connections need an encryption key. Run "npm run setup:key" once and restart NEXORA.'); return master; };
  return {
    ready: Boolean(master),
    /** Explains what is missing, before a key is sent anywhere. */
    check: () => { need(); },
    seal(value, context) {
      const key = randomBytes(32);
      return `v1.${encrypt(need(), key, context).toString('base64url')}.${encrypt(key, JSON.stringify(value), context).toString('base64url')}`;
    },
    open(sealed, context) {
      need();
      try {
        const [version, key, body] = sealed.split('.');
        if (version !== 'v1') throw new Error('unknown version');
        return JSON.parse(decrypt(decrypt(master, Buffer.from(key, 'base64url'), context), Buffer.from(body, 'base64url'), context).toString());
      } catch { throw conflict('The saved key can no longer be opened. Connect this service again.'); }
    },
  };
}
