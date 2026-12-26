import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_VIEW } from '../../../sellers';
import type { CatalogBatchTooLarge, CatalogValidationFailed } from '../../contracts/catalog.facade';
import {
  MAX_ACTIVE_OFFER_SELLER_IDS,
  type ActiveOfferCounts,
} from '../../contracts/catalog-seller-offers.facade';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import type { ActiveOfferCountsReader } from '../ports/active-offer-counts.reader';

export interface ActiveOfferCountsInput {
  readonly sellerIds: readonly string[];
}

export type ActiveOfferCountsFailure = CatalogValidationFailed | CatalogBatchTooLarge;

export interface ActiveOfferCountsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activeOfferCounts: ActiveOfferCountsReader;
}

/**
 * `activeOfferCounts` (seller map PR 3): how many active Offers each requested seller has, for the
 * admin reports. Rule `permissions [sellers.seller.view, catalog.product.view]`: the keys of the
 * admin Sellers list and Products list. The answer holds numbers only. The request is checked whole
 * before any read, and the Market comes from the context only. Not exposed over HTTP.
 */
export class ActiveOfferCountsQuery extends UseCase<
  ActiveOfferCountsInput,
  ActiveOfferCounts,
  ActiveOfferCountsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.active-offer-counts',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key, CATALOG_PRODUCT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ActiveOfferCountsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ActiveOfferCountsInput,
  ): Promise<Result<ActiveOfferCounts, ActiveOfferCountsFailure>> {
    const parsed = parseSellerIds(input?.sellerIds);
    if (!parsed.ok) return parsed;
    const sellerIds = [...parsed.value];
    if (sellerIds.length === 0) return ok(new Map());
    return this.deps.unitOfWork.run<ActiveOfferCounts, ActiveOfferCountsFailure>(
      context.market,
      async () => {
        const counts = await this.deps.activeOfferCounts.read(context.market, sellerIds);
        return ok(new Map(sellerIds.map((id) => [id, counts.get(id) ?? 0] as const)));
      },
      { readOnly: true },
    );
  }
}

function parseSellerIds(
  sellerIds: readonly string[],
): Result<ReadonlySet<Id<'Seller'>>, ActiveOfferCountsFailure> {
  const refused = (code: string) =>
    err({ code: 'validation.failed' as const, fields: [{ path: 'sellerIds', code }] });
  if (!Array.isArray(sellerIds)) return refused('type');
  if (sellerIds.length > MAX_ACTIVE_OFFER_SELLER_IDS) return err({ code: 'batch.too-large' });
  const ids = new Set<Id<'Seller'>>();
  for (const value of sellerIds as readonly unknown[]) {
    const parsed = typeof value === 'string' ? parseId<'Seller'>(value) : null;
    if (parsed === null || !parsed.ok) return refused('format');
    ids.add(parsed.value);
  }
  return ok(ids);
}
