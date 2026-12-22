import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_OFFERS_ON_SPECIAL } from '../../contracts/pricing-specials.facade';
import type { SpecialsInForceReader } from '../ports/specials-in-force.reader';

export interface OffersOnSpecialDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly specials: SpecialsInForceReader;
  readonly clock: Clock;
}

/** Special records read per statement. */
export const ON_SPECIAL_PAGE_SIZE = 1000;

/**
 * `pricing.offers-on-special` (storefront sellers page, phase 3): the Offers of the Market with a
 * Variant whose effective price is a special at the Clock's now (the special in force is below the
 * regular price in force, pricing design 4.1). Rule `anonymous`: a running special is a public
 * price. Offer ids only: no amount, no Cost, no history. Read page by page in one read-only unit, at
 * most {@link MAX_OFFERS_ON_SPECIAL} special records (the cap is logged).
 */
export class OffersOnSpecialQuery extends UseCase<
  Record<string, never>,
  ReadonlySet<Id<'Offer'>>,
  never
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.offers-on-special',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('OffersOnSpecialQuery');

  constructor(
    gate: UseCaseGate,
    private readonly deps: OffersOnSpecialDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<ReadonlySet<Id<'Offer'>>, never>> {
    const { market } = context;
    const now = this.deps.clock.now();
    return this.deps.unitOfWork.run<ReadonlySet<Id<'Offer'>>, never>(
      market,
      async () => {
        const found = new Set<Id<'Offer'>>();
        let after: string | null = null;
        for (let read = 0; ;) {
          const page = await this.deps.specials.onSpecial(market, now, after, ON_SPECIAL_PAGE_SIZE);
          for (const offerId of page.offerIds) found.add(offerId);
          read += ON_SPECIAL_PAGE_SIZE;
          if (page.next === null) return ok(found);
          if (read >= MAX_OFFERS_ON_SPECIAL) {
            this.#logger.warn({
              msg: 'pricing.offers-on-special.capped',
              marketId: market.marketId,
              correlationId: context.correlationId,
            });
            return ok(found);
          }
          after = page.next;
        }
      },
      { readOnly: true },
    );
  }
}
