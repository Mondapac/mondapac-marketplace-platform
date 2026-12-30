import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { SELLERS_SELLER_VIEW } from '../../contracts/permissions';
import {
  payoutAccountCaseViewOf,
  type PayoutAccountCaseReadDependencies,
  type PayoutAccountCaseView,
} from '../payout-account/read-payout-account-case';
import type { SellerFileRepository } from '../ports/seller-file.repository';

export interface PayoutAccountCaseAdminDependencies extends PayoutAccountCaseReadDependencies {
  readonly files: Pick<SellerFileRepository, 'findById'>;
}

export type PayoutAccountCaseReadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'file.not-found' }
  | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.payout-account-case-read` (lawyer's answer 8): the same state for the admin's page of a
 * seller, so that support can say why nobody can buy from it. No bank or Stripe detail.
 */
export class PayoutAccountCaseRead extends UseCase<
  { readonly sellerId: string },
  PayoutAccountCaseView,
  PayoutAccountCaseReadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.payout-account-case-read',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_VIEW.key] },
  };

  readonly #logger = new Logger('PayoutAccountCaseRead');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutAccountCaseAdminDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly sellerId: string },
  ): Promise<Result<PayoutAccountCaseView, PayoutAccountCaseReadFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) return err({ code: 'file.not-found' });
    const { market } = context;
    try {
      const known = await this.deps.unitOfWork.run(
        market,
        async () => ok((await this.deps.files.findById(market, sellerId.value)) !== null),
        { readOnly: true },
      );
      if (!known.ok) return known;
      if (!known.value) return err({ code: 'file.not-found' });
      return ok(await payoutAccountCaseViewOf(this.deps, context, sellerId.value));
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.payout-account-case-read.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
