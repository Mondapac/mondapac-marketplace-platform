import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_DISPUTE_VIEW } from '../../contracts/permissions';
import {
  viewOpenDisputes,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
  type OpenDisputesView,
} from '../dispute-case-flow';

export type { OpenDisputesView };

/**
 * `commission-payouts.view-open-disputes` (accounting PR 2.1): how many disputes are open and the
 * money in them, per currency. Totals only. Key `dispute.view`.
 */
export class ViewOpenDisputes extends UseCase<void, OpenDisputesView, DisputeCaseFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-open-disputes',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext) {
    return viewOpenDisputes(this.deps, context);
  }
}
