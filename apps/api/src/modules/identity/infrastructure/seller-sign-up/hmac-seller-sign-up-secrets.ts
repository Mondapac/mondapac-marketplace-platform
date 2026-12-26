import { createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  IssuedBrowserToken,
  MintedEmailCode,
} from '../../application/ports/email-code-secrets';
import type {
  IssuedReference,
  SellerSignUpSecrets,
} from '../../application/ports/seller-sign-up-secrets';
import { EMAIL_CODE_DIGITS } from '../../domain/email-sign-in-code';

const TOKEN_BYTES = 32;
const SECRET_BYTES = 32;
const REFERENCE = /^sr1_[A-Za-z0-9_-]{43}$/;
const BROWSER_TOKEN = /^sc1_[A-Za-z0-9_-]{43}$/;

const sha256 = (value: string): Uint8Array =>
  new Uint8Array(createHash('sha256').update(value, 'utf8').digest());
const random = (prefix: string): string =>
  `${prefix}${randomBytes(TOKEN_BYTES).toString('base64url')}`;

/**
 * {@link SellerSignUpSecrets}: the primitives of the buyer's `HmacEmailCodes`, with prefixes and an
 * HMAC domain of their own, so no value of one flow is accepted by the other.
 */
export class HmacSellerSignUpSecrets implements SellerSignUpSecrets {
  readonly #secret: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) {
      throw new TypeError('The seller sign-up secret is 32 bytes');
    }
    this.#secret = Buffer.from(secret);
  }

  issueReference(): IssuedReference {
    const reference = random('sr1_');
    return { reference, referenceHash: sha256(reference) };
  }

  referenceHashOf(reference: string): Uint8Array | null {
    return REFERENCE.test(reference) ? sha256(reference) : null;
  }

  issueBrowserToken(): IssuedBrowserToken {
    const token = random('sc1_');
    return { token, tokenHash: sha256(token) };
  }

  browserTokenHashOf(token: string): Uint8Array | null {
    return BROWSER_TOKEN.test(token) ? sha256(token) : null;
  }

  mint(market: MarketContext, id: Id<'SellerSignUpRequest'>): MintedEmailCode {
    const code = String(randomInt(0, 10 ** EMAIL_CODE_DIGITS)).padStart(EMAIL_CODE_DIGITS, '0');
    return { code, codeHash: this.hashOf(market, id, code) };
  }

  hashOf(market: MarketContext, id: Id<'SellerSignUpRequest'>, code: string): Uint8Array {
    return new Uint8Array(
      createHmac('sha256', this.#secret)
        .update(JSON.stringify(['seller-sign-up-code.v1', market.marketId, id, code]))
        .digest(),
    );
  }
}
