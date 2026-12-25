import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { PromotionsFacade } from '../../promotions';
import type { WasAsk, WasPriceCheck } from '../application/ports/was-price-check';

/**
 * {@link WasPriceCheck} over `promotions`' `wasPricesEligible`, one call for the whole list with the request's
 * context unchanged. A refusal (promotions off or unavailable in the Market, a validation failure, an
 * access denial) or a fault is `false` for every ask: the list shows its prices without a struck-through one.
 * Anything but "promotions off" is logged (codes only, never a price), so a broken read that hides
 * every was price is seen (Hassan L, was price).
 */
export class FacadeWasPriceCheck implements WasPriceCheck {
  readonly #logger = new Logger('FacadeWasPriceCheck');

  constructor(private readonly promotions: PromotionsFacade) {}

  async eligible(context: CallContext, asks: readonly WasAsk[]): Promise<readonly boolean[]> {
    const no = asks.map(() => false);
    if (asks.length === 0) return no;
    try {
      const answer = await this.promotions.wasPricesEligible(context, asks);
      if (answer.ok) return asks.map((_, index) => answer.value[index] === true);
      if (answer.error.code !== 'promotions.disabled') this.warn(context, answer.error.code);
      return no;
    } catch {
      this.warn(context, 'thrown');
      return no;
    }
  }

  private warn(context: CallContext, code: string): void {
    this.#logger.warn({
      msg: 'search.was-price-check-failed',
      code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
