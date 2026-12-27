import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  MAX_APPROVED_SELLERS_PAGE,
  type ApprovedSellersPage,
} from '../../contracts/approved-sellers.contract';
import type { SellersValidationFailed } from '../../contracts/sellers.facade';
import type { ApprovedSellersPageReader } from '../ports/approved-sellers.reader';

export type ApprovedSellersFailure =
  SellersValidationFailed | { readonly code: 'sellers.unavailable' };

export interface ApprovedSellersDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly approvedSellers: ApprovedSellersPageReader;
}

/**
 * `sellers.approved-sellers` (commission settings PR 2): one page of the Market's approved sellers, for a
 * message to all of them. Rule `system`. Ids only.
 */
export class ApprovedSellersQuery extends UseCase<
  ApprovedSellersPage,
  readonly Id<'Seller'>[],
  ApprovedSellersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.approved-sellers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ApprovedSellersDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    { market }: CallContext,
    page: ApprovedSellersPage,
  ): Promise<Result<readonly Id<'Seller'>[], ApprovedSellersFailure>> {
    const { limit } = page;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_APPROVED_SELLERS_PAGE) {
      return err({ code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] });
    }
    try {
      const read = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.approvedSellers.page(market, page)),
        { readOnly: true },
      );
      return read.ok ? read : err({ code: 'sellers.unavailable' });
    } catch {
      return err({ code: 'sellers.unavailable' });
    }
  }
}
