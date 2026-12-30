import type { CallContext, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  remindDisputeSeller,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
} from '../dispute-case-flow';

type Input = { readonly disputeId: unknown; readonly sellerOrderId: unknown };

/**
 * `commission-payouts.remind-dispute-seller` (accounting PR 3.1): one more notice in the seller panel,
 * at most once in 24 hours per seller order. Keys `dispute.view` and `dispute.follow-up`; audited.
 */
export class RemindDisputeSeller extends UseCase<
  Input,
  { readonly remindedAt: Temporal.Instant },
  DisputeCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.remind-dispute-seller',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key, COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return remindDisputeSeller(this.deps, context, input);
  }
}
