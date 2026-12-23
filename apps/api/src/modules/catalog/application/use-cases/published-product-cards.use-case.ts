import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { MAX_FACADE_BATCH, type PublishedProductCard } from '../../contracts/catalog.facade';
import type { OfferSellUnitsFailure } from '../offers/offer-sell-units-request';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { PublishedProductCardsReader } from '../ports/published-product-cards.reader';

export interface PublishedProductCardsInput {
  readonly productIds: readonly string[];
  /** The buyer's language; without one, or one the Market does not support, its default. */
  readonly locale?: string | undefined;
}

export interface PublishedProductCardsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly productCardsReader: PublishedProductCardsReader;
  readonly policy: CatalogMarketPolicy;
}

type Cards = ReadonlyMap<Id<'Product'>, PublishedProductCard>;

/**
 * `publishedProductCards` (mega menu PR 1.3): what a link to each requested product shows, for the
 * products a buyer can open now, at most 200, refused whole above. Rule `anonymous`: the published
 * name, a category id and a photo id only, no price, stock, tag or seller. An unknown product,
 * another Market's, one that is not published and a paused one are absent. The request is checked
 * whole before any read. Seller-entered text: callers escape it.
 */
export class PublishedProductCardsQuery extends UseCase<
  PublishedProductCardsInput,
  Cards,
  OfferSellUnitsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.published-product-cards',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PublishedProductCardsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: PublishedProductCardsInput,
  ): Promise<Result<Cards, OfferSellUnitsFailure>> {
    if (!Array.isArray(input.productIds)) {
      return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'type' }] });
    }
    if (input.productIds.length > MAX_FACADE_BATCH) return err({ code: 'batch.too-large' });
    const requested = new Set<Id<'Product'>>();
    for (const value of input.productIds as readonly unknown[]) {
      const id = typeof value === 'string' ? parseId<'Product'>(value) : null;
      if (id === null || !id.ok) {
        return err({ code: 'validation.failed', fields: [{ path: 'productIds', code: 'format' }] });
      }
      requested.add(id.value);
    }
    if (requested.size === 0) return ok(new Map());
    const { default: fallback, supported } = this.deps.policy.locales(context.market);
    const locale = supported.find((entry) => entry === input.locale) ?? fallback;
    return this.deps.unitOfWork.run<Cards, OfferSellUnitsFailure>(
      context.market,
      async () =>
        ok(
          await this.deps.productCardsReader.read(context.market, [...requested], {
            requested: locale,
            fallback,
          }),
        ),
      { readOnly: true },
    );
  }
}
