import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { AdminKeyHolders } from '../ports/access-reviewers';

/**
 * The admin key a dispute's owner must hold: commission-payouts' `COMMISSION_PAYOUTS_DISPUTE_VIEW`.
 * identity does not import commission-payouts, so the key is written here; a contract test checks
 * it equals that declaration.
 */
export const DISPUTE_CASE_KEY = 'commission-payouts.dispute.view';

export type DisputeCaseAdminsFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface DisputeCaseAdminsDependencies {
  readonly keyHolders: AdminKeyHolders;
}

/**
 * `disputeCaseAdmins` (accounting PR 3.1): the admins of the Market who can look after a payment
 * dispute: active, with a verified email and an active second factor, holding
 * {@link DISPUTE_CASE_KEY}. Account ids only, never an address. No caller input chooses the key.
 *
 * Rule `own-resources`, for a platform admin acting as themselves; commission-payouts asks only for
 * a caller who may follow disputes up. A failed read is `access.unavailable`, never a guess.
 */
export class DisputeCaseAdmins extends UseCase<
  Record<string, never>,
  readonly Id<'Account'>[],
  DisputeCaseAdminsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.dispute-case-admins',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  readonly #logger = new Logger('DisputeCaseAdmins');

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseAdminsDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<readonly Id<'Account'>[], DisputeCaseAdminsFailure>> {
    if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
    try {
      const holders = await this.deps.keyHolders.holdersOf(context.market, DISPUTE_CASE_KEY);
      return ok(holders.map(({ accountId }) => accountId));
    } catch {
      this.#logger.error({
        msg: 'identity.dispute-case-admins.unavailable',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
  }
}
