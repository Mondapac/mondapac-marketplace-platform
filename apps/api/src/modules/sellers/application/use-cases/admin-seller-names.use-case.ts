import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import type { AdminSellerName } from '../../domain/seller-summary';
import type { AdminStoreNamesReader } from '../ports/admin-store-names.reader';
import { parseSellerIds, type SellerIdsRefused } from '../summaries/read-seller-summaries';

export interface AdminSellerNamesInput {
  readonly sellerIds: readonly string[];
}

export type AdminSellerNamesFailure = SellerIdsRefused | { readonly code: 'sellers.unavailable' };

export interface AdminSellerNamesDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly adminStoreNames: AdminStoreNamesReader;
}

const logger = new Logger('AdminSellerNames');

/**
 * `adminSellerNames` (BUG-043 follow-up): the name an admin panel shows for a seller. The approved
 * public store name, and for a seller that is not approved yet the store name of its file, the
 * same name the admin Sellers list shows. Rule `permissions [sellers.seller.view]`, the key of
 * that list: the file's name is not public, so `sellerSummaries` (rule `anonymous`) never gives
 * it. Never the legal name or an address. At most 100 ids; a larger or malformed call is refused
 * whole. One answer per distinct id, in the order of first occurrence. One read-only unit; a
 * failed read is `sellers.unavailable`, never an empty answer. Not exposed over HTTP.
 */
export class AdminSellerNames extends UseCase<
  AdminSellerNamesInput,
  readonly AdminSellerName[],
  AdminSellerNamesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.admin-seller-names',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminSellerNamesDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AdminSellerNamesInput,
  ): Promise<Result<readonly AdminSellerName[], AdminSellerNamesFailure>> {
    const parsed = parseSellerIds(input?.sellerIds);
    if (!parsed.ok) return parsed;
    const ids = [...parsed.value];
    if (ids.length === 0) return ok([]);
    const { market } = context;
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.adminStoreNames.storeNames(market, ids)),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('the read unit failed');
      return ok(
        ids.map((sellerId): AdminSellerName => {
          const row = read.value.get(sellerId);
          if (row?.approved != null) return { sellerId, storeName: row.approved, approved: true };
          return { sellerId, storeName: row?.file ?? null, approved: false };
        }),
      );
    } catch (error) {
      logger.error({
        msg: 'sellers.admin-seller-names.read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
