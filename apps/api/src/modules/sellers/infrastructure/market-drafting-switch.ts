import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { DraftingSwitch } from '../application/ports/drafting-switch';

/**
 * {@link DraftingSwitch}: open in a Market whose purge of abandoned applications is on
 * (`sellers.applicationRetention.purge`), because without it nothing would ever delete what a seller
 * that is never approved saved. `SELLER_DRAFTING_BEFORE_APPROVAL=off` closes it on the whole stack.
 */
export class MarketDraftingSwitch implements DraftingSwitch {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly stackAllows: boolean,
  ) {}

  isOpenIn(marketId: MarketId): boolean {
    return (
      this.stackAllows && this.markets.get(marketId).sellers?.applicationRetention?.purge === true
    );
  }
}
