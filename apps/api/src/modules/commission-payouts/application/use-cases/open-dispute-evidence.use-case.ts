import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_EVIDENCE,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import type { DisputeCaseDependencies } from '../dispute-case-flow';
import {
  openDisputeEvidence,
  type DisputeEvidenceFailure,
  type DisputeEvidenceView,
} from '../dispute-evidence-flow';

export type { DisputeEvidenceView };

type Input = { readonly disputeId: unknown };

/**
 * `commission-payouts.open-dispute-evidence` (accounting PR 3.1): the evidence pack of one dispute.
 * Keys `dispute.view` and `dispute.evidence` (protected), and `ordering.order.view`; the buyer's name,
 * email and address also need `identity.customer-account.view`. Counted, audited, then answered.
 */
export class OpenDisputeEvidence extends UseCase<
  Input,
  DisputeEvidenceView,
  DisputeEvidenceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.open-dispute-evidence',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key, COMMISSION_PAYOUTS_DISPUTE_EVIDENCE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return openDisputeEvidence(this.deps, context, input);
  }
}
