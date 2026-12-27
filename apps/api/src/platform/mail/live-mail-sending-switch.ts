import type { MarketId } from '@mondapac/shared-kernel';

/**
 * Whether a Market's mail goes out through Amazon SES, as this server holds it in memory. `settings`
 * owns the admin's switch and publishes it here; the mail adapter asks on every mail. Off until the
 * switch was read once: the mail then goes the way it went before there was a switch.
 */
export class LiveMailSendingSwitch {
  readonly #published = new Map<MarketId, boolean>();

  isOn(marketId: MarketId): boolean {
    return this.#published.get(marketId) ?? false;
  }

  publish(marketId: MarketId, on: boolean): void {
    this.#published.set(marketId, on);
  }
}
