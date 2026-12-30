import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_DISPUTE_VIEW } from '../../contracts/permissions';
import {
  viewDisputeTotals,
  type DisputeCaseDependencies,
  type DisputeCaseFailure,
  type DisputeTotalsView,
} from '../dispute-case-flow';

export type { DisputeTotalsView };

type Input = { readonly period?: unknown };

/**
 * `commission-payouts.view-dispute-totals` (accounting PR 3.1): won, lost, win rate and money lost of
 * the cases that closed in a period. Key `dispute.view`.
 */
export class ViewDisputeTotals extends UseCase<Input, DisputeTotalsView, DisputeCaseFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-dispute-totals',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: DisputeCaseDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return viewDisputeTotals(this.deps, context, input);
  }
}
