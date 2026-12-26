import type { MarketContext } from '@mondapac/shared-kernel';
import { acceptanceStands, countingAcceptance } from '../../domain/product-tax';
import type { StoredRevision } from '../../domain/stored-revision';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { ProductTaxFacts } from '../ports/product-tax-acceptance.store';

/**
 * Whether the difference of this version from its category is accepted already, so its approval
 * needs no reason (tax section PR 1.5): one rule for the review page and for the approval.
 */
export const differenceAccepted = (
  policy: Pick<CatalogMarketPolicy, 'taxCategoryCodes'>,
  market: MarketContext,
  revision: StoredRevision,
  facts: ProductTaxFacts | undefined,
  categoryDefault: string | null,
): boolean =>
  acceptanceStands({
    content: revision.content,
    published: facts?.published ?? null,
    accepted: countingAcceptance(facts?.accepted ?? null, policy.taxCategoryCodes(market)),
    categoryDefault,
    nameChanged: revision.sensitiveReasons.includes('name'),
  });
