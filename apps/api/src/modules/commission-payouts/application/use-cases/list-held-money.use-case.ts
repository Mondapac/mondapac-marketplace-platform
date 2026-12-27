import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../contracts/permissions';
import {
  type HeldMoneyDependencies,
  type HeldMoneyFailure,
  type HeldMoneyPage,
  type HeldMoneyRow,
  listHeldMoney,
  type MoneyView,
} from '../held-money-flow';
import { PAYOUT_ACCOUNT_STATE_NAMES } from '../ports/payout-account-states';

export type { HeldMoneyPage, HeldMoneyRow, MoneyView };
export { PAYOUT_ACCOUNT_STATE_NAMES };

/**
 * `commission-payouts.list-held-money`: everything that stops money on its way to a seller, with the
 * amount each stops, worked out from the ledger (accounting PR 2.2). Same key as a seller's holds.
 */
export class ListHeldMoney extends UseCase<
  Readonly<Record<string, unknown>>,
  HeldMoneyPage,
  HeldMoneyFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.list-held-money',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: HeldMoneyDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Readonly<Record<string, unknown>>) {
    return listHeldMoney(this.deps, context, input);
  }
}
