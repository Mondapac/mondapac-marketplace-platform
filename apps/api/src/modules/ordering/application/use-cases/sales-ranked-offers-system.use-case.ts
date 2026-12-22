import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { RankingFailure, SalesRankedOffers } from '../../contracts';
import {
  readSalesRankedOffers,
  type SalesRankedOffersDependencies,
  type SalesRankedOffersInput,
} from './sales-ranked-offers.use-case';

/**
 * `ordering.sales-ranked-offers-system`: the same ranking page for the system actor (search's
 * showcase health job; the `anonymous` rule never admits the system actor). Same read, same answer:
 * ids only. In-process only.
 */
export class SalesRankedOffersSystemQuery extends UseCase<
  SalesRankedOffersInput,
  SalesRankedOffers,
  RankingFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.sales-ranked-offers-system',
    rule: { kind: 'system' },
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
