import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  addDisputeNote,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
} from '../dispute-case-flow';

type Input = { readonly disputeId: unknown; readonly body: unknown };

/**
 * `commission-payouts.add-dispute-note` (accounting PR 3.1): an internal note on a case. Keys
 * `dispute.view` and `dispute.follow-up`, and `ordering.order.view` (the note is sealed for the
 * order's buyer); audited by id and length.
 */
export class AddDisputeNote extends UseCase<
  Input,
  { readonly noteId: Id<'DisputeNote'> },
  DisputeCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.add-dispute-note',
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
    return addDisputeNote(this.deps, context, input);
  }
}
