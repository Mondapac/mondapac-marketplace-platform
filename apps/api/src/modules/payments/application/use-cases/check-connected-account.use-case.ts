import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP,
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
} from '../../contracts/permissions';
import {
  checkConnectedAccount,
  type AccountCheck,
  type AccountCheckFailure,
  type AccountFollowUpDependencies,
} from '../account-follow-up-flow';

/** `payments.check-connected-account`: an admin's "Check now" on one seller's account. */
export class CheckConnectedAccount extends UseCase<
  { readonly sellerId?: unknown },
  AccountCheck,
  AccountCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.check-connected-account',
    rule: {
      kind: 'permissions',
      allOf: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key, PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AccountFollowUpDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerId?: unknown }) {
    return checkConnectedAccount(this.deps, context, input);
  }
}
