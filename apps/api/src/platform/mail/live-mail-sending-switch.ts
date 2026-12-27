import type { MarketId } from '@mondapac/shared-kernel';

/**
 * Whether a Market's mail goes out through Amazon SES, as this server holds it in memory. `settings`
 * owns the admin's switch and publishes it here; the mail adapter asks on every mail. Null until
 * the switch was read once, which is not the same as off.
 */
export class LiveMailSendingSwitch {
  readonly #published = new Map<MarketId, boolean>();

  isOn(marketId: MarketId): boolean {
    return this.#published.get(marketId) ?? false;
  }

  stateOf(marketId: MarketId): boolean | null {
    return this.#published.get(marketId) ?? null;
  }

  publish(marketId: MarketId, on: boolean): void {
    this.#published.set(marketId, on);
  }
}
