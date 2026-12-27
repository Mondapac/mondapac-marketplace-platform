import type { CallContext, Id } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AccountFollowUp, AccountFollowUpFailure } from '../../contracts';
import { PAYMENTS_CONNECTED_ACCOUNT_VIEW } from '../../contracts/permissions';
import { accountFollowUps, type AccountFollowUpDependencies } from '../account-follow-up-flow';

/** `payments.account-follow-ups`: where each seller's payout account stands, for Held money. */
export class AccountFollowUps extends UseCase<
  { readonly sellerIds: readonly Id<'Seller'>[] },
  readonly AccountFollowUp[],
  AccountFollowUpFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.account-follow-ups',
    rule: { kind: 'permissions', allOf: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AccountFollowUpDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerIds: readonly Id<'Seller'>[] }) {
    return accountFollowUps(this.deps, context, input.sellerIds);
  }
}
