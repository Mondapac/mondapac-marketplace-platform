import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import { MAX_PRODUCT_LINKS } from '../../domain/product-links';
import { closedInput } from '../categories/category-admin-views';
import { productIdOf } from '../products/product-lifecycle';
import {
  defaultLocaleOf,
  linksViewOf,
  type ProductLinksDependencies,
  type ProductLinksFailure,
  type ProductLinksView,
} from '../products/product-links';

export interface ProductLinksReadInput {
  readonly [key: string]: unknown;
}

/**
 * `platform-product.read-links` (related products phase 5): the related products an admin picked
 * for a PLATFORM product, in list order, with what the card shows of each (code, name in the
 * Market's default locale, status, and whether a buyer sees it). A SELLER product, an unknown id and
 * one of another Market are the same `product.not-found`. Rule: the key
 * `catalog.platform-product.edit` (the key of the product form) and the admin population.
 */
export class ProductLinksRead extends UseCase<
  ProductLinksReadInput,
  ProductLinksView,
  ProductLinksFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-links-read',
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
    input: ProductLinksReadInput,
  ): Promise<Result<ProductLinksView, ProductLinksFailure>> {
    const { actor, market } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const body = closedInput(input, ['productId']);
    if (!body.ok) return body;
    const productId = productIdOf(body.value['productId']);
    if (productId === null) return err({ code: 'product.not-found' });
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
          const linked = await deps.links.linkedIdsOf(market, productId);
          const facts = await deps.links.factsOf(market, linked, locale);
          return ok(linksViewOf(productId, linked, facts, MAX_PRODUCT_LINKS));
        },
        { readOnly: true },
      );
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
