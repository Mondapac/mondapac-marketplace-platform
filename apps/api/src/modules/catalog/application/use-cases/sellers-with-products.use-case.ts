import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_FACADE_BATCH } from '../../contracts/catalog.facade';
import type { OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type { SellersWithProductsReader } from '../ports/sellers-with-products.reader';

export interface SellersWithProductsInput {
  readonly sellerIds: readonly string[];
}

export interface SellersWithProductsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly sellersWithProductsReader: SellersWithProductsReader;
}

/** The distinct ids of a request for at most 200 sellers, checked whole before any read. */
export function requestedSellers(
  sellerIds: readonly string[],
): Result<readonly Id<'Seller'>[], OfferSellUnitsFailure> {
  if (!Array.isArray(sellerIds)) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'type' }] });
  }
  if (sellerIds.length > MAX_FACADE_BATCH) return err({ code: 'batch.too-large' });
  const requested = new Set<Id<'Seller'>>();
  for (const value of sellerIds as readonly unknown[]) {
    const id = typeof value === 'string' ? parseId<'Seller'>(value) : null;
    if (id === null || !id.ok) {
      return err({ code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'format' }] });
    }
    requested.add(id.value);
  }
  return ok([...requested]);
}

/**
 * `sellersWithProducts`: which of at most 200 sellers have a product or an Offer, a draft included.
 * Rule `system`: for the reminder to a newly approved seller (seller sign-up PR 3.4). Ids only. The
 * request is checked whole before any read.
 */
export class SellersWithProductsQuery extends UseCase<
  SellersWithProductsInput,
  ReadonlySet<Id<'Seller'>>,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.sellers-with-products',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellersWithProductsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SellersWithProductsInput,
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, OfferSellUnitsFailure>> {
    const requested = requestedSellers(input.sellerIds);
    if (!requested.ok) return requested;
    if (requested.value.length === 0) return ok(new Set());
    return this.deps.unitOfWork.run<ReadonlySet<Id<'Seller'>>, OfferSellUnitsFailure>(
      context.market,
      async () =>
        ok(await this.deps.sellersWithProductsReader.read(context.market, requested.value)),
      { readOnly: true },
    );
  }
}
