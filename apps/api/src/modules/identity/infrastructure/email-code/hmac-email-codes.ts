import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  EmailCodes,
  IssuedBrowserToken,
  MintedEmailCode,
} from '../../application/ports/email-code-secrets';
import { EMAIL_CODE_DIGITS } from '../../domain/email-sign-in-code';

export const BROWSER_TOKEN_PREFIX = 'mc1_';
const TOKEN_BYTES = 32;
const TOKEN = /^mc1_[A-Za-z0-9_-]{43}$/;
const SECRET_BYTES = 32;

/**
 * {@link EmailCodes}: `crypto.randomInt` for the digits (uniform, no modulo bias), HMAC-SHA-256
 * under a 32-byte server secret for the stored code, SHA-256 for the browser token. The key is
 * domain-separated from every other use of the same secret by its first part.
 */
export class HmacEmailCodes implements EmailCodes {
  readonly #secret: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) throw new TypeError('The email-code secret is 32 bytes');
    this.#secret = Buffer.from(secret);
  }

  mint(market: MarketContext, id: Id<'EmailSignInCode'>): MintedEmailCode {
    const code = String(randomInt(0, 10 ** EMAIL_CODE_DIGITS)).padStart(EMAIL_CODE_DIGITS, '0');
    return { code, codeHash: this.hashOf(market, id, code) };
  }

  hashOf(market: MarketContext, id: Id<'EmailSignInCode'>, code: string): Uint8Array {
    return new Uint8Array(
      createHmac('sha256', this.#secret)
        .update(JSON.stringify(['email-sign-in-code.v1', market.marketId, id, code]))
        .digest(),
    );
  }

  issueBrowserToken(): IssuedBrowserToken {
    const token = `${BROWSER_TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`;
    return { token, tokenHash: sha256(token) };
  }

  browserTokenHashOf(token: string): Uint8Array | null {
    return TOKEN.test(token) ? sha256(token) : null;
  }
}

const sha256 = (token: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(token, 'utf8').digest());
