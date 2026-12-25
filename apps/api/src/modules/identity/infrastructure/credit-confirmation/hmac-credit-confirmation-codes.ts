import { createHmac, randomInt } from 'node:crypto';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { CreditConfirmationCodes } from '../../application/ports/credit-confirmation-secrets';
import type { MintedEmailCode } from '../../application/ports/email-code-secrets';
import { EMAIL_CODE_DIGITS } from '../../domain/email-sign-in-code';

const SECRET_BYTES = 32;

/** {@link CreditConfirmationCodes}: `randomInt` digits and an HMAC under the stack's secret. */
export class HmacCreditConfirmationCodes implements CreditConfirmationCodes {
  readonly #secret: Buffer;

  constructor(secret: Uint8Array) {
    if (secret.length !== SECRET_BYTES) {
      throw new TypeError('The credit confirmation secret is 32 bytes');
    }
    this.#secret = Buffer.from(secret);
  }

  mint(market: MarketContext, id: Id<'CreditConfirmationCode'>): MintedEmailCode {
    const code = String(randomInt(0, 10 ** EMAIL_CODE_DIGITS)).padStart(EMAIL_CODE_DIGITS, '0');
    return { code, codeHash: this.hashOf(market, id, code) };
  }

  hashOf(market: MarketContext, id: Id<'CreditConfirmationCode'>, code: string): Uint8Array {
    return new Uint8Array(
      createHmac('sha256', this.#secret)
        .update(JSON.stringify(['credit-confirmation-code.v1', market.marketId, id, code]))
        .digest(),
    );
  }
}
