import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  setDisputeOwner,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
} from '../dispute-case-flow';

type Input = { readonly disputeId: unknown; readonly owner: unknown; readonly version: unknown };

/**
 * `commission-payouts.set-dispute-owner` (accounting PR 3.1): puts an admin in charge of a case, or
 * nobody. Keys `dispute.view` and `dispute.follow-up`; audited.
 */
export class SetDisputeOwner extends UseCase<
  Input,
  { readonly version: number },
  DisputeCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.set-dispute-owner',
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
    return setDisputeOwner(this.deps, context, input);
  }
}
