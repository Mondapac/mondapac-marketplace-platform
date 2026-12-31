import { Logger } from '@nestjs/common';
import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_OWN_PRODUCT_VIEW } from '../../contracts/permissions';
import { sellerOf } from '../own-reads/own-reads.shared';
import {
  sellerNamer,
  logged,
  parseHistoryRequest,
  readProductHistory,
  type ProductRevisionHistoryDependencies,
  type ProductRevisionHistoryFailure,
  type ProductRevisionHistoryOutput,
} from '../revisions/product-revision-history';

/**
 * `catalog.own-product-revision-history` (revision history phase 4): the same history of one of
 * the seller's own products, for its product page. Members of the seller's own team are named;
 * every admin (author, acting admin, reviewer) is `platform` with no name or id (PA 10). Rule
 * `catalog.own-product.view`, seller population, allowed before approval (the names then read as
 * `team`). A product of another seller, a PLATFORM product, a missing, discarded or withdrawn one
 * answer one byte-identical `product.not-found`.
 */
export class OwnProductRevisionHistory extends UseCase<
  Record<string, unknown>,
  ProductRevisionHistoryOutput,
  ProductRevisionHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.own-product-revision-history',
    rule: { kind: 'permissions', allOf: [CATALOG_OWN_PRODUCT_VIEW.key] },
    whenSellerNotApproved: 'allow',
    whenActingAs: 'allow',
  };
  readonly #logger = new Logger('OwnProductRevisionHistory');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ProductRevisionHistoryDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure>> {
    return logged(
      this.#logger,
      'catalog.own-product-revision-history',
      context,
      await this.#read(context, input),
    );
  }

  async #read(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure>> {
    const sellerId = sellerOf(context);
    if (sellerId === null) return err({ code: 'access.denied' });
    const request = parseHistoryRequest(input);
    if (!request.ok) return request;
    return readProductHistory(
      this.deps,
      context,
      request.value,
      (state) =>
        state.scope === 'SELLER' &&
        state.ownerSellerId === sellerId &&
        state.status !== 'discarded' &&
        state.status !== 'withdrawn',
      sellerNamer(this.deps.actors, context),
    );
  }
}
