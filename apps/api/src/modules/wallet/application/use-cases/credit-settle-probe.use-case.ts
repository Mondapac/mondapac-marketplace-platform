import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { WALLET_CREDIT_SETTLE } from '../../contracts/permissions';

/**
 * `wallet.credit-settle-probe`: asks the gate whether the caller holds the key
 * `wallet.credit.settle`. It reads and writes nothing. The Credit requests list calls it to name
 * the row action Take back credit…; `access.denied` means "no". Taking back checks the key, the step-up
 * and what is left again when it runs.
 */
export class CreditSettleProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.credit-settle-probe',
    rule: { kind: 'permissions', allOf: [WALLET_CREDIT_SETTLE.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    void context;
    return Promise.resolve(ok({ held: true }));
  }
}
