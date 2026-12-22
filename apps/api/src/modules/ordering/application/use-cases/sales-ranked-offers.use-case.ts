import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_SALES_RANKED_PAGE,
  type RankingFailure,
  type SalesRankedOffers,
} from '../../contracts';
import {
  MAX_SALES_RANKS_PER_PERIOD,
  SALES_RANK_PERIODS,
  type SalesRankPeriod,
} from '../../domain/offer-sales-ranks';
import type { OfferSalesRankStore } from '../ports/offer-sales-ranks.store';

export interface SalesRankedOffersInput {
  readonly period: SalesRankPeriod;
  readonly afterRank: number;
  readonly limit: number;
}

export interface SalesRankedOffersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ranks: OfferSalesRankStore;
}

/**
 * `ordering.sales-ranked-offers` (showcases phase 1): one page of a period's stored sales ranking,
 * Offer ids in rank order. Rule `anonymous` (ranked lists are public): ids only, never a count, a
 * buyer or a seller figure. Reads only the table the 15-minute job rebuilds, never the orders. One
 * read-only unit.
 */
export class SalesRankedOffersQuery extends UseCase<
  SalesRankedOffersInput,
  SalesRankedOffers,
  RankingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.sales-ranked-offers',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SalesRankedOffersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: SalesRankedOffersInput,
  ): Promise<Result<SalesRankedOffers, RankingFailure>> {
    return readSalesRankedOffers(this.deps, context, input);
  }
}

/** The read behind `ordering.sales-ranked-offers` and its `-system` twin. */
export async function readSalesRankedOffers(
  deps: SalesRankedOffersDependencies,
  context: CallContext,
  input: SalesRankedOffersInput,
): Promise<Result<SalesRankedOffers, RankingFailure>> {
  const fields: { path: string; code: string }[] = [];
  if (!(SALES_RANK_PERIODS as readonly unknown[]).includes(input?.period)) {
    fields.push({ path: 'period', code: 'invalid' });
  }
  const afterRank = input?.afterRank;
  if (!Number.isSafeInteger(afterRank) || afterRank < 0 || afterRank > MAX_SALES_RANKS_PER_PERIOD) {
    fields.push({ path: 'afterRank', code: 'range' });
  }
  const limit = input?.limit;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_SALES_RANKED_PAGE) {
    fields.push({ path: 'limit', code: 'range' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  return deps.unitOfWork.run<SalesRankedOffers, RankingFailure>(
    context.market,
    async () => ok(await deps.ranks.rankedOffers(context.market, input.period, afterRank, limit)),
    { readOnly: true },
  );
}
