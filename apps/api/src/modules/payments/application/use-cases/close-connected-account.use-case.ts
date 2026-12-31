import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import {
  PAYMENTS_CONNECTED_ACCOUNT_CLOSE,
  PAYMENTS_CONNECTED_ACCOUNT_VIEW,
} from '../../contracts/permissions';
import { closeConnectedAccount, type CloseAccountFailure } from '../account-close-flow';
import type { AdminReportDependencies } from '../account-report-flow';
import type { ConnectedAccountDetail } from '../admin-account-flow';

export type { CloseAccountFailure } from '../account-close-flow';

/** `payments.close-connected-account`: an admin closes a seller's account at Stripe, with a code. */
export class CloseConnectedAccount extends UseCase<
  { readonly sellerId?: unknown },
  ConnectedAccountDetail,
  CloseAccountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.close-connected-account',
    rule: {
      kind: 'permissions',
      allOf: [PAYMENTS_CONNECTED_ACCOUNT_VIEW.key, PAYMENTS_CONNECTED_ACCOUNT_CLOSE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminReportDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: { readonly sellerId?: unknown }) {
    return closeConnectedAccount(this.deps, context, input);
  }
}
