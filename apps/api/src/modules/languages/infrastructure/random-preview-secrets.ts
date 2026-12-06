import { createHash, randomBytes } from 'node:crypto';
import type { MintedPreviewSecret, PreviewSecrets } from '../application/ports/preview-secrets';

/** The prefixes that name a preview secret, so scanners and log filters recognise one. */
export const PREVIEW_LINK_PREFIX = 'mlp1_';
export const PREVIEW_COOKIE_PREFIX = 'mlc1_';
const SECRET_BYTES = 32;
const SHAPE = {
  link: /^mlp1_[A-Za-z0-9_-]{43}$/u,
  cookie: /^mlc1_[A-Za-z0-9_-]{43}$/u,
} as const;
const PREFIX = { link: PREVIEW_LINK_PREFIX, cookie: PREVIEW_COOKIE_PREFIX } as const;

const sha256 = (text: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

/**
 * {@link PreviewSecrets}: 32 bytes from the system random source, base64url, with a prefix per
 * kind. 256 bits of entropy, so the unkeyed SHA-256 kept in the database is enough (as for sessions).
 */
export class RandomPreviewSecrets implements PreviewSecrets {
  mint(kind: 'link' | 'cookie'): MintedPreviewSecret {
    const secret = `${PREFIX[kind]}${randomBytes(SECRET_BYTES).toString('base64url')}`;
    return { secret, hash: sha256(secret) };
  }

  hashOf(kind: 'link' | 'cookie', presented: unknown): Uint8Array | null {
    return typeof presented === 'string' && SHAPE[kind].test(presented) ? sha256(presented) : null;
  }
}
