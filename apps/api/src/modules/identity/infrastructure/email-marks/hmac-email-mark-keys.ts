import { createHmac } from 'node:crypto';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { EmailMark, EmailMarkKeys } from '../../application/ports/email-marks';

/** Separates these hashes from any other use of the same key. */
const PURPOSE = 'identity.erased-account.email';

/**
 * {@link EmailMarkKeys}: HMAC-SHA-256 under `IDENTITY_EMAIL_MARK_HMAC_KEY_K<version>`, with the
 * purpose and the Market bound in the input, so one address has unrelated marks in two Markets.
 */
export class HmacEmailMarkKeys implements EmailMarkKeys {
  readonly versions: readonly number[];

  constructor(
    private readonly keys: Readonly<Record<number, string>>,
    private readonly currentVersion: number | null,
  ) {
    this.versions = Object.keys(keys).map(Number);
  }

  current(market: MarketContext, emailNormalized: string): EmailMark | null {
    return this.currentVersion === null
      ? null
      : this.mark(this.currentVersion, market, emailNormalized);
  }

  all(market: MarketContext, emailNormalized: string): readonly EmailMark[] {
    return this.versions.map((version) => this.mark(version, market, emailNormalized));
  }

  private mark(keyVersion: number, market: MarketContext, emailNormalized: string): EmailMark {
    const key = this.keys[keyVersion];
    if (key === undefined) throw new Error('identity.email-marks: no key of this version');
    const hmac = createHmac('sha256', key)
      .update(`${PURPOSE}\0${market.marketId}\0`)
      .update(emailNormalized, 'utf8')
      .digest();
    return { keyVersion, hmac: new Uint8Array(hmac) };
  }
}
