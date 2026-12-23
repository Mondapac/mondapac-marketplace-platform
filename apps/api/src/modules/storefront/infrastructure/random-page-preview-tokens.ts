import { createHash, randomBytes } from 'node:crypto';
import type {
  MintedPagePreviewToken,
  PagePreviewTokens,
} from '../application/ports/page-preview.repository';

/** The prefix that names a page preview token, so scanners and log filters recognise one. */
export const PAGE_PREVIEW_TOKEN_PREFIX = 'mpp1_';
const SHAPE = /^mpp1_[A-Za-z0-9_-]{43}$/u;

const sha256 = (text: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(text, 'utf8').digest());

/**
 * {@link PagePreviewTokens}: 32 bytes from the system random source, base64url, with a prefix.
 * 256 bits of entropy, so the unkeyed SHA-256 kept in the database is enough (as for sessions).
 */
export class RandomPagePreviewTokens implements PagePreviewTokens {
  mint(): MintedPagePreviewToken {
    const token = `${PAGE_PREVIEW_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`;
    return { token, hash: sha256(token) };
  }

  hashOf(presented: unknown): Uint8Array | null {
    return typeof presented === 'string' && SHAPE.test(presented) ? sha256(presented) : null;
  }
}
