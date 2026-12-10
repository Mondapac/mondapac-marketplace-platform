import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { parseOfferIds, type OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type {
  OfferShippingSafety,
  OfferShippingSafetyReader,
} from '../ports/offer-shipping-safety.reader';

export interface OfferShippingSafetyInput {
  readonly offerIds: readonly string[];
}

export interface OfferShippingSafetyDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly shippingSafetyReader: OfferShippingSafetyReader;
}

/**
 * `offerShippingSafety` (core group plan, phase 1): the storage temperature and dangerous-goods
 * class of the PUBLISHED revision of each requested Offer's product, at most 200 ids, duplicates
 * collapsed. For shipping's fleet choice (a later phase wires it). Rule `anonymous`: the fields are
 * public product content and the answer carries no price, stock, Cost or seller data. The request
 * is checked whole before any read; the Market comes from the context only.
 */
export class OfferShippingSafetyQuery extends UseCase<
  OfferShippingSafetyInput,
  ReadonlyMap<Id<'Offer'>, OfferShippingSafety>,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.offer-shipping-safety',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OfferShippingSafetyDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: OfferShippingSafetyInput,
  ): Promise<Result<ReadonlyMap<Id<'Offer'>, OfferShippingSafety>, OfferSellUnitsFailure>> {
    const ids = parseOfferIds(input.offerIds);
    if (!ids.ok) return ids;
    if (ids.value.size === 0) return ok(new Map());
    const requested = [...ids.value];
    return this.deps.unitOfWork.run<
      ReadonlyMap<Id<'Offer'>, OfferShippingSafety>,
      OfferSellUnitsFailure
    >(
      context.market,
      async () => ok(await this.deps.shippingSafetyReader.read(context.market, requested)),
      { readOnly: true },
    );
  }
}
