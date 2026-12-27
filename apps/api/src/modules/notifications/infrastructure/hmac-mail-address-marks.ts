import { createHmac } from 'node:crypto';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { MailSesConfig } from '../../../platform/config/app-config';
import type { MailAddressMark, MailAddressMarks } from '../application/ports/mail-block.repository';
import { normalizedAddress } from '../domain/mail-block';

/** Separates these marks from any other use of the same key. */
const PURPOSE = 'notifications.mail-block';

/**
 * {@link MailAddressMarks}: HMAC-SHA-256 under `MAIL_BLOCK_HMAC_KEY_K<version>` of the purpose, the
 * Market and the normalised address as one JSON list, so no two of them can be mistaken for others.
 */
export class HmacMailAddressMarks implements MailAddressMarks {
  constructor(private readonly keys: MailSesConfig['blockKeys'] | null) {}

  current(market: MarketContext, address: string): MailAddressMark | null {
    return this.keys === null ? null : this.#mark(this.keys.currentVersion, market, address);
  }

  all(market: MarketContext, address: string): readonly MailAddressMark[] {
    return Object.keys(this.keys?.keys ?? {}).map((version) =>
      this.#mark(Number(version), market, address),
    );
  }

  #mark(keyVersion: number, { marketId }: MarketContext, address: string): MailAddressMark {
    const key = this.keys?.keys[keyVersion];
    if (key === undefined) throw new Error('notifications.mail-blocks: no key of this version');
    const mark = createHmac('sha256', Buffer.from(key, 'base64'))
      .update(JSON.stringify([PURPOSE, marketId, normalizedAddress(address)]))
      .digest();
    return { keyVersion, mark: new Uint8Array(mark) };
  }
}
