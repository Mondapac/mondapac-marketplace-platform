import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';

export interface CustomerNameOfDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `customerNameOf` (tax 3.1): the name on a customer account, for the invoice of an order big enough
 * that the law asks who bought. Rule `system`. `null` when the account is not a customer account of
 * the context's Market or has no name (an erased one has none). PERSONAL DATA: ordering seals it into
 * the invoice; it is never logged.
 */
export class CustomerNameOf extends UseCase<
  { readonly accountId: Id<'Account'> },
  string | null,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-name-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerNameOfDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<string | null, { readonly code: 'access.denied' }>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    return this.deps.unitOfWork.run<string | null, never>(
      market,
      async () => {
        const account = await this.deps.accounts.findById(market, input.accountId);
        return ok(account?.state.population === 'customer' ? account.state.displayName : null);
      },
      { readOnly: true },
    );
  }
}
