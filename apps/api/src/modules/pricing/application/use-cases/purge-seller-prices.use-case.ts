import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerDraftPrices } from '../ports/seller-draft-prices';
import { runSerializable } from '../serializable-unit';

export interface PurgeSellerPricesInput {
  readonly sellerId: Id<'Seller'>;
  /** The event the purge comes from, for tracing. */
  readonly causeEventId: string;
}

export interface PurgeSellerPricesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly draftPrices: SellerDraftPrices;
  readonly clock: Clock;
}

export type PurgeSellerPricesOutput =
  { readonly code: 'purged'; readonly series: number } | { readonly code: 'beyond-draft' };

/**
 * The handler `pricing.purge-seller-prices` (pricing design 2.4; seller sign-up PR 0.6b). Rule
 * `system`, from the subscription on `sellers.seller-file-purged.v1`: deletes the draft prices of a
 * seller whose application was purged, in one `serializable` unit. The only use case that deletes a
 * price record. A seller with a special price or a cost was selling: nothing is deleted and it is
 * logged as an error for a person (`sellers` purges no such seller, and the database refuses too).
 * Safe to repeat, and in either order with the retirement of the seller's deleted Offers.
 */
export class PurgeSellerPrices extends UseCase<
  PurgeSellerPricesInput,
  PurgeSellerPricesOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'pricing.purge-seller-prices',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('PurgeSellerPrices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PurgeSellerPricesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { sellerId, causeEventId }: PurgeSellerPricesInput,
  ): Promise<Result<PurgeSellerPricesOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { draftPrices, unitOfWork, clock } = this.deps;
    const unit = await runSerializable<number, 'beyond-draft'>(unitOfWork, market, async () => {
      const work = (await draftPrices.workOf(market, [sellerId])).get(sellerId);
      if (work?.beyondDraft === true) return err('beyond-draft');
      return ok(await draftPrices.purge(market, sellerId, { at: clock.now(), causeEventId }));
    });
    const output: PurgeSellerPricesOutput = unit.ok
      ? { code: 'purged', series: unit.value }
      : { code: 'beyond-draft' };
    this.#logger[unit.ok ? 'log' : 'error']({
      msg: `pricing.purge-seller-prices.${output.code}`,
      sellerId,
      ...(unit.ok ? { series: unit.value } : {}),
      eventId: causeEventId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
