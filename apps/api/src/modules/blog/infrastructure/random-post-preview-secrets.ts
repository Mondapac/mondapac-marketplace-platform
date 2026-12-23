import { createHash, randomBytes } from 'node:crypto';
import type { MintedSecret, PostPreviewSecrets } from '../application/ports/post-preview';

/** The prefixes that name a post preview token and a preview picture key, for scanners and filters. */
export const POST_PREVIEW_TOKEN_PREFIX = 'mbp1_';
export const POST_PREVIEW_IMAGE_KEY_PREFIX = 'mbi1_';
const TOKEN = /^mbp1_[A-Za-z0-9_-]{43}$/u;
const IMAGE_KEY = /^mbi1_[A-Za-z0-9_-]{43}$/u;

const sha256 = (text: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

function mint(prefix: string): MintedSecret {
  const value = `${prefix}${randomBytes(32).toString('base64url')}`;
  return { value, hash: sha256(value) };
}

/**
 * {@link PostPreviewSecrets}: 32 bytes from the system random source, base64url, with a prefix.
 * 256 bits of entropy, so the unkeyed SHA-256 kept in the database is enough (as for sessions).
 */
export class RandomPostPreviewSecrets implements PostPreviewSecrets {
  mintToken(): MintedSecret {
    return mint(POST_PREVIEW_TOKEN_PREFIX);
  }

  tokenHashOf(presented: unknown): Uint8Array | null {
    return typeof presented === 'string' && TOKEN.test(presented) ? sha256(presented) : null;
  }

  mintImageKey(): MintedSecret {
    return mint(POST_PREVIEW_IMAGE_KEY_PREFIX);
  }

  imageKeyHashOf(presented: unknown): Uint8Array | null {
    return typeof presented === 'string' && IMAGE_KEY.test(presented) ? sha256(presented) : null;
  }
}
