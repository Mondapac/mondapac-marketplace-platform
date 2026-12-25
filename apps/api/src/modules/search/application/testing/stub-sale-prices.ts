import type { CallContext, Money, Temporal } from '@mondapac/shared-kernel';
import {
  saleKeyOf,
  type PackDate,
  type SalePrices,
  type SaleScopeRef,
  type SaleUnitRef,
  type ToldSales,
  type UnitSale,
} from '../ports/sale-prices';
import type { WasPriceCheck } from '../ports/was-price-check';

/** The sale prices as promotions would answer them: none until a test puts one on. */
export class StubSalePrices implements SalePrices {
  readonly on = new Map<string, UnitSale>();
  /** The units of each question, with the actor who asked. */
  readonly asked: { readonly actor: string; readonly units: readonly SaleUnitRef[] }[] = [];
  failing = false;
  /** Where the sales may apply; null: promotions could not answer. */
  scopes_: readonly SaleScopeRef[] | null = [];

  set(
    unit: Pick<SaleUnitRef, 'offerId' | 'variantId'>,
    price: Money,
    endsAt: Temporal.Instant | null = null,
    packDate: PackDate | null = null,
  ): void {
    this.on.set(saleKeyOf(unit), { price, endsAt, packDate });
  }

  scopes(): Promise<readonly SaleScopeRef[] | null> {
    return Promise.resolve(this.scopes_);
  }

  async told(context: CallContext, units: readonly SaleUnitRef[]): Promise<ToldSales> {
    try {
      return { sales: await this.of(context, units), known: true };
    } catch {
      return { sales: new Map(), known: false };
    }
  }

  of(context: CallContext, units: readonly SaleUnitRef[]): Promise<ReadonlyMap<string, UnitSale>> {
    this.asked.push({ actor: context.actor.kind, units });
    return this.failing ? Promise.reject(new Error('promotions down')) : Promise.resolve(this.on);
  }
}

/** The was-price rule when no test asks for it: nothing may be struck through. */
export const NO_WAS_PRICE: WasPriceCheck = {
  eligible: (_context, asks) => Promise.resolve(asks.map(() => false)),
};
