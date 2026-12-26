import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { GuestSignUpForms } from '../application/ports/guest-sign-up-forms';

/** {@link GuestSignUpForms} from the Market's config: on only where it says `enabled: true`. */
export class ConfigGuestSignUpForms implements GuestSignUpForms {
  constructor(private readonly markets: MarketRegistry) {}

  enabledIn(market: MarketId): boolean {
    return this.markets.get(market).guestSignUpForms?.enabled === true;
  }
}
