import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  COMMISSION_PAYOUTS_DISPUTE_FOLLOW_UP,
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
} from '../../contracts/permissions';
import {
  recordSellerAnswer,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
} from '../dispute-case-flow';

type Input = {
  readonly disputeId: unknown;
  readonly sellerOrderId: unknown;
  readonly body: unknown;
};

/**
 * `commission-payouts.record-seller-answer` (accounting PR 3.1): what a seller said about a case, for
 * its evidence pack. Keys as `commission-payouts.add-dispute-note`; audited by id and length.
 */
export class RecordSellerAnswer extends UseCase<
  Input,
  { readonly noteId: Id<'DisputeNote'> },
  DisputeCaseFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.record-seller-answer',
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
    return recordSellerAnswer(this.deps, context, input);
  }
}
