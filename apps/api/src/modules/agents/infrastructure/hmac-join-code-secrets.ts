import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { JoinCodeSecrets } from '../application/ports/join-code-secrets';
import { JOIN_CODE_ALPHABET, JOIN_CODE_LENGTH } from '../domain/join-code';

/** Separates each hash from any other use of the same key. */
const CODE_PURPOSE = 'agents.join-code.code';
const EMAIL_PURPOSE = 'agents.join-code.email';
const IDENTIFIER_PURPOSE = 'agents.agent.identifier';

/**
 * HMAC-SHA256 under the agents key ring (`AGENTS_HMAC_KEY_K<version>`, current version
 * `AGENTS_HMAC_CURRENT_VERSION`), with the purpose and the Market id bound in the input. A
 * version without a key answers null and is never replaced by another key. Codes are drawn
 * character by character with `crypto.randomInt` (uniform over the 32 letters: 60 bits).
 */
export class HmacJoinCodeSecrets implements JoinCodeSecrets {
  constructor(
    private readonly keys: Readonly<Record<number, string>>,
    private readonly current: number | null,
  ) {}

  newCode(): string {
    let code = '';
    for (let index = 0; index < JOIN_CODE_LENGTH; index += 1) {
      code += JOIN_CODE_ALPHABET[randomInt(JOIN_CODE_ALPHABET.length)];
    }
    return code;
  }

  currentKeyId(): string | null {
    return this.current !== null && this.keys[this.current] !== undefined
      ? `k${this.current}`
      : null;
  }

  keyIds(): readonly string[] {
    const current = this.currentKeyId();
    const others = Object.keys(this.keys)
      .map((version) => `k${version}`)
      .filter((id) => id !== current)
      .sort();
    return current === null ? others : [current, ...others];
  }

  codeHmac(keyId: string, market: MarketContext, canonicalCode: string): Uint8Array | null {
    return this.hmac(keyId, CODE_PURPOSE, market, canonicalCode);
  }

  emailHmac(keyId: string, market: MarketContext, normalisedEmail: string): Uint8Array | null {
    return this.hmac(keyId, EMAIL_PURPOSE, market, normalisedEmail);
  }

  codeMatches(
    keyId: string,
    market: MarketContext,
    canonicalCode: string,
    stored: Uint8Array,
  ): boolean {
    return equalInConstantTime(this.codeHmac(keyId, market, canonicalCode), stored);
  }

  emailMatches(
    keyId: string,
    market: MarketContext,
    normalisedEmail: string,
    stored: Uint8Array,
  ): boolean {
    return equalInConstantTime(this.emailHmac(keyId, market, normalisedEmail), stored);
  }

  identifierHmac(
    keyId: string,
    market: MarketContext,
    scheme: string,
    normalisedValue: string,
  ): Uint8Array | null {
    // The scheme is bound in the input with a separator no scheme code holds (`^[a-z0-9-]+$`).
    return this.hmac(keyId, IDENTIFIER_PURPOSE, market, `${scheme}\0${normalisedValue}`);
  }

  private hmac(
    keyId: string,
    purpose: string,
    market: MarketContext,
    value: string,
  ): Uint8Array | null {
    const match = /^k([1-9][0-9]{0,2})$/u.exec(keyId);
    const key = match === null ? undefined : this.keys[Number(match[1])];
    if (key === undefined) return null;
    return new Uint8Array(
      createHmac('sha256', key)
        .update(`${purpose}\0${market.marketId}\0`)
        .update(value, 'utf8')
        .digest(),
    );
  }
}

/** Whether two HMACs are equal, compared in constant time; false for a missing or short one. */
function equalInConstantTime(computed: Uint8Array | null, stored: Uint8Array): boolean {
  if (computed === null || computed.length !== stored.length) return false;
  return timingSafeEqual(computed, stored);
}
