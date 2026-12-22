import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TransactionConflictError } from '../../../../platform/unit-of-work/errors';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import { ProductLinksChangedAudit } from '../../domain/audit';
import {
  holdsLinks,
  LINKABLE_PRODUCT_STATUSES,
  MAX_PRODUCT_LINKS,
  productLinkListOf,
  sameLinkList,
} from '../../domain/product-links';
import { closedInput } from '../categories/category-admin-views';
import { editorAccountOf } from '../categories/category-editor';
import { productIdOf } from '../products/product-lifecycle';
import {
  defaultLocaleOf,
  linksViewOf,
  type ProductLinksDependencies,
  type ProductLinksFailure,
  type ProductLinksView,
} from '../products/product-links';

export interface ProductLinksSetInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-product.set-links` (related products phase 5): an admin makes the related products
 * picked for a PLATFORM product exactly the ordered list sent (at most 12, none twice, not the
 * product itself; an empty list clears it). Each newly added product must be a published product
 * of the Market, of either scope; a product already in the list may stay whatever its status now
 * (it is skipped when the row is read). The product itself must not be discarded, matched or
 * retired. One unit replaces the rows and records `catalog.product.links-changed` with counts; a
 * save that changes nothing writes no audit entry. The product, its revisions and its version are
 * not changed. Rule: the key `catalog.platform-product.edit`; refused in an acting-as session.
 */
export class ProductLinksSet extends UseCase<
  ProductLinksSetInput,
  ProductLinksView,
  ProductLinksFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-links-set',
    rule: { kind: 'permissions', allOf: [CATALOG_PLATFORM_PRODUCT_EDIT.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductLinksDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ProductLinksSetInput,
  ): Promise<Result<ProductLinksView, ProductLinksFailure>> {
    const accountId = editorAccountOf(context);
    if (accountId === null) return err({ code: 'access.denied' });
    const body = closedInput(input, ['productId', 'linkedProductIds']);
    if (!body.ok) return body;
    const productId = productIdOf(body.value['productId']);
    if (productId === null) return err({ code: 'product.not-found' });
    const wanted = productLinkListOf(productId, body.value['linkedProductIds']);
    if (!wanted.ok) return wanted;
    const { market } = context;
    const { deps } = this;
    try {
      const locale = defaultLocaleOf(deps.policy, market);
      return await deps.unitOfWork.run<ProductLinksView, ProductLinksFailure>(
        market,
        async () => {
          const [own] = await deps.links.factsOf(market, [productId], locale);
          if (own === undefined || own.scope !== 'PLATFORM') {
            return err({ code: 'product.not-found' } as const);
          }
          if (!holdsLinks(own.status)) return err({ code: 'product.not-editable' } as const);
          const held = await deps.links.linkedIdsOf(market, productId);
          const facts = await deps.links.factsOf(market, wanted.value, locale);
          const byId = new Map(facts.map((fact) => [fact.productId, fact] as const));
          for (const [index, id] of wanted.value.entries()) {
            if (held.includes(id)) continue;
            const fact = byId.get(id);
            if (fact === undefined || !LINKABLE_PRODUCT_STATUSES.includes(fact.status)) {
              return err({
                code: 'validation.failed',
                fields: [{ path: `linkedProductIds.${index}`, code: 'not-linkable' }],
              } as const);
            }
          }
          if (!sameLinkList(held, wanted.value)) {
            await deps.links.replace(market, productId, wanted.value, accountId, deps.clock.now());
            await deps.audit.record(
              context,
              ProductLinksChangedAudit.entry(productId, {
                before: { linkCount: held.length },
                after: {
                  linkCount: wanted.value.length,
                  added: wanted.value.filter((id) => !held.includes(id)).length,
                  removed: held.filter((id) => !wanted.value.includes(id)).length,
                },
              }),
            );
          }
          return ok(linksViewOf(productId, wanted.value, facts, MAX_PRODUCT_LINKS));
        },
        // Two admins saving one list at once must not merge into a list neither chose.
        { isolation: 'serializable' },
      );
    } catch (error) {
      // Another admin's save kept winning after the unit's retries (Mojtaba, PR 2062 review):
      // say so, so the card reads the list again, rather than "unavailable".
      if (error instanceof TransactionConflictError) return err({ code: 'conflict.retry' });
      return err({ code: 'access.unavailable' });
    }
  }
}
