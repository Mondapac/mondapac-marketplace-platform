import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  listOwnerCandidates,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
  type OwnerCandidateView,
} from '../dispute-case-flow';

type Input = Record<string, never>;

/**
 * `commission-payouts.list-dispute-owner-candidates` (accounting PR 3.1): the admins who may look
 * after a dispute, by name. Keys `dispute.view` and `dispute.follow-up`.
 */
export class ListDisputeOwnerCandidates extends UseCase<
  Input,
  readonly OwnerCandidateView[],
  DisputeCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-dispute-owner-candidates',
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

  protected handle(context: CallContext) {
    return listOwnerCandidates(this.deps, context);
  }
}
