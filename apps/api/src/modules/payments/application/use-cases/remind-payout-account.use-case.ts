import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PAYMENTS_CONNECTED_ACCOUNT_FOLLOW_UP,
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
} from '../../contracts/permissions';
import {
  remindPayoutAccount,
  type AccountFollowUpDependencies,
  type RemindFailure,
} from '../account-follow-up-flow';

/** `payments.remind-payout-account`: asks for one reminder to a seller, at most one a day. */
export class RemindPayoutAccount extends UseCase<
  { readonly sellerId?: unknown },
  { readonly state: 'reminded-today' },
  RemindFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.remind-payout-account',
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
    return remindPayoutAccount(this.deps, context, input);
  }
}
