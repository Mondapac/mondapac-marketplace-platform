import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { sellerActorOf } from '../draft/draft-support';
import {
  payoutAccountCaseViewOf,
  type PayoutAccountCaseReadDependencies,
  type PayoutAccountCaseView,
} from '../payout-account/read-payout-account-case';

export type { PayoutAccountCaseView };

export type OwnPayoutAccountCaseFailure =
  { readonly code: 'access.denied' } | { readonly code: 'sellers.unavailable' };

/**
 * `sellers.own-payout-account-case` (lawyer's answer 8): whether the acting seller has to finish its
 * payout account, until when, and whether its new sales are stopped. Rule `own-resources`, approved
 * sellers only, every member: the notice tells the staff to ask the owner.
 */
export class OwnPayoutAccountCase extends UseCase<
  Record<string, never>,
  PayoutAccountCaseView,
  OwnPayoutAccountCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.own-payout-account-case',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
    whenActingAs: 'allow',
  };

  readonly #logger = new Logger('OwnPayoutAccountCase');

  constructor(
    gate: UseCaseGate,
    private readonly deps: PayoutAccountCaseReadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<PayoutAccountCaseView, OwnPayoutAccountCaseFailure>> {
    const owner = sellerActorOf(context);
    if (owner === null) return err({ code: 'access.denied' });
    try {
      return ok(await payoutAccountCaseViewOf(this.deps, context, owner.sellerId));
    } catch (error) {
      this.#logger.error({
        msg: 'sellers.own-payout-account-case.read-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'sellers.unavailable' });
    }
  }
}
