import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_EVIDENCE,
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  viewDisputeCaseWork,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
  type DisputeCaseWorkView,
} from '../dispute-case-flow';

export type { DisputeCaseWorkView };

type Input = { readonly disputeId: unknown };

/** Asked for the page's buttons only: every change and the pack check their own keys again. */
const FOLLOW_UP: AccessDeclaration = {
  name: 'commission-payouts.may-follow-disputes-up',
  rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP.key] },
};
const OPEN_EVIDENCE: AccessDeclaration = {
  name: 'commission-payouts.may-open-dispute-evidence',
  rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_EVIDENCE.key] },
};

/**
 * `commission-payouts.view-dispute-case-work` (accounting PR 3.1): the owner, the notes and the
 * evidence checklist of one case. Key `dispute.view`; the order's facts and the texts also need
 * `ordering.order.view` (without it they are "not loaded").
 */
export class ViewDisputeCaseWork extends UseCase<Input, DisputeCaseWorkView, DisputeCaseFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-dispute-case-work',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseDependencies,
  ) {
    super(gate);
  }

  protected async handle(context: CallContext, input: Input) {
    const may = (declaration: AccessDeclaration): Promise<boolean> =>
      this.deps.authorisation
        .check(context, declaration)
        .then((decision) => decision.allowed)
        .catch(() => false);
    const [followUp, openEvidence] = await Promise.all([may(FOLLOW_UP), may(OPEN_EVIDENCE)]);
    return viewDisputeCaseWork(this.deps, context, input, { followUp, openEvidence });
  }
}
