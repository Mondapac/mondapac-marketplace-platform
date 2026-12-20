import { Logger } from '@nestjs/common';
import { err } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import {
  adminNamer,
  logged,
  parseHistoryRequest,
  readProductHistory,
  type ProductRevisionHistoryDependencies,
  type ProductRevisionHistoryFailure,
  type ProductRevisionHistoryOutput,
} from '../revisions/product-revision-history';

/**
 * `catalog.product-revision-history` (revision history phase 4): the revisions of one seller
 * product, newest first, for the History card of the admin version review. Each with who sent it
 * (an admin by display name, the shop as `seller`, an admin acting as the seller named and
 * flagged), when, its sensitive-change codes, whether it is the published or pending one, and its
 * decision with who made it. Keyset paged by `before` (a revision number), `limit` 1 to 50
 * (default 20), with the total. Rule `catalog.product.view`, admin population. A missing or
 * PLATFORM product is `product.not-found`. The reviewer's words and account ids are not returned.
 * One read-only unit; the name lookup follows it.
 */
export class ProductRevisionHistoryAdmin extends UseCase<
  Record<string, unknown>,
  ProductRevisionHistoryOutput,
  ProductRevisionHistoryFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.product-revision-history',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_VIEW.key] },
  };
  readonly #logger = new Logger('ProductRevisionHistoryAdmin');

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
      'catalog.product-revision-history',
      context,
      await this.#read(context, input),
    );
  }

  async #read(
    context: CallContext,
    input: Record<string, unknown>,
  ): Promise<Result<ProductRevisionHistoryOutput, ProductRevisionHistoryFailure>> {
    const { actor } = context;
    if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
      return err({ code: 'access.denied' });
    }
    const request = parseHistoryRequest(input);
    if (!request.ok) return request;
    return readProductHistory(
      this.deps,
      context,
      request.value,
      (state) => state.scope === 'SELLER' && state.ownerSellerId !== null,
      adminNamer(this.deps.actors, context),
    );
  }
}
