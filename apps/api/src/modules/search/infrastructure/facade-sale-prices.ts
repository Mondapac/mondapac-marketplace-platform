import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import { MAX_SALE_UNITS, type PromotionsFacade } from '../../promotions';
import {
  saleKeyOf,
  type SalePrices,
  type SaleScopeRef,
  type SaleUnitRef,
  type ToldSales,
  type UnitSale,
} from '../application/ports/sale-prices';

/**
 * {@link SalePrices} over `promotions`' `salePrices`, called with the request's context unchanged,
 * in batches the facade accepts. A refusal or a fault is "no sale" for the units of that batch.
 * Anything but "promotions off" is logged (codes only, never a price). An answer that is not below
 * the unit's own price in its own currency is dropped: a page never shows a sale that is not one.
 */
export class FacadeSalePrices implements SalePrices {
  readonly #logger = new Logger('FacadeSalePrices');

  constructor(private readonly promotions: Pick<PromotionsFacade, 'salePrices' | 'saleScopes'>) {}

  async of(
    context: CallContext,
    units: readonly SaleUnitRef[],
  ): Promise<ReadonlyMap<string, UnitSale>> {
    return (await this.told(context, units)).sales;
  }

  async told(context: CallContext, units: readonly SaleUnitRef[]): Promise<ToldSales> {
    const unique = [...new Map(units.map((unit) => [saleKeyOf(unit), unit])).values()];
    const out = new Map<string, UnitSale>();
    for (let at = 0; at < unique.length; at += MAX_SALE_UNITS) {
      const batch = unique.slice(at, at + MAX_SALE_UNITS);
      try {
        const answer = await this.promotions.salePrices(context, batch);
        if (!answer.ok) {
          const off = answer.error.code === 'promotions.disabled';
          if (!off) this.warn(context, answer.error.code);
          return { sales: out, known: off };
        }
        for (const unit of batch) {
          const sale = answer.value.get(saleKeyOf(unit));
          if (
            sale !== undefined &&
            sale.price.currency === unit.price.currency &&
            sale.price.amount < unit.price.amount
          ) {
            out.set(saleKeyOf(unit), {
              price: sale.price,
              endsAt: sale.endsAt,
              packDate: sale.packDate,
            });
          }
        }
      } catch {
        this.warn(context, 'thrown');
        return { sales: out, known: false };
      }
    }
    return { sales: out, known: true };
  }

  async scopes(context: CallContext): Promise<readonly SaleScopeRef[] | null> {
    try {
      const answer = await this.promotions.saleScopes(context);
      if (answer.ok) return answer.value;
      if (answer.error.code === 'promotions.disabled') return [];
      this.warn(context, answer.error.code);
    } catch {
      this.warn(context, 'thrown');
    }
    return null;
  }

  private warn(context: CallContext, code: string): void {
    this.#logger.warn({
      msg: 'search.sale-prices-failed',
      code,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
