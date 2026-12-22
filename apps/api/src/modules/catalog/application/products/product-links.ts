import type { Clock, Id, MarketContext } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ProductLinksInvalid } from '../../domain/product-links';
import type { ProductScope, ProductStatus } from '../../domain/product';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { PickedLinkFacts, ProductLinksStore } from '../ports/product-links.store';

/** The dependencies of the picked related products use cases (related products phase 5). */
export interface ProductLinksDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly links: ProductLinksStore;
  readonly policy: Pick<CatalogMarketPolicy, 'locales'>;
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

export type ProductLinksFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'product.not-found' }
  | { readonly code: 'product.not-editable' }
  /** A concurrent save of the same list won after the unit's retries: read it again. */
  | { readonly code: 'conflict.retry' }
  | ProductLinksInvalid;

/** One linked product as the admin card shows it. */
export interface ProductLinkView {
  readonly productId: string;
  readonly productCode: string;
  /** In the Market's default locale; null when the product has no name in it. */
  readonly name: string | null;
  readonly scope: ProductScope;
  readonly status: ProductStatus;
  readonly paused: boolean;
  /** A buyer sees it in the row: published and not paused. A link that is not is kept, skipped. */
  readonly shown: boolean;
}

/** The related products card of one product. */
export interface ProductLinksView {
  readonly productId: string;
  /** The most links the product may hold. */
  readonly max: number;
  readonly links: readonly ProductLinkView[];
}

/** The view of a product's list: the linked products in list order, each with its facts. */
export function linksViewOf(
  productId: Id<'Product'>,
  linked: readonly Id<'Product'>[],
  facts: readonly PickedLinkFacts[],
  max: number,
): ProductLinksView {
  const byId = new Map(facts.map((fact) => [fact.productId, fact] as const));
  const links: ProductLinkView[] = [];
  for (const id of linked) {
    const fact = byId.get(id);
    if (fact === undefined) continue;
    links.push({
      productId: fact.productId,
      productCode: fact.productCode,
      name: fact.name,
      scope: fact.scope,
      status: fact.status,
      paused: fact.paused,
      shown: fact.status === 'published' && !fact.paused,
    });
  }
  return { productId, max, links };
}

/** The Market's default locale: the language of the names on the card. */
export function defaultLocaleOf(
  policy: Pick<CatalogMarketPolicy, 'locales'>,
  market: MarketContext,
): string {
  return policy.locales(market).default;
}
