import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';

export interface CustomerLanguageOfDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `customerLanguageOf` (language module phase 9): the language a customer kept on the profile, read
 * at send time so a buyer mail is written in it. Rule `system`. `null` when the account is not an
 * active customer account of the context's Market, has chosen no language, or cannot be read: the
 * caller then writes the Market's default language. The caller checks the language is Published.
 */
export class CustomerLanguageOf extends UseCase<
  { readonly accountId: Id<'Account'> },
  string | null,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-language-of',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerLanguageOfDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly accountId: Id<'Account'> },
  ): Promise<Result<string | null, { readonly code: 'access.denied' }>> {
    const { market } = context;
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const read = await this.deps.unitOfWork.run<string | null, never>(
      market,
      async () => {
        const account = await this.deps.accounts.findById(market, input.accountId);
        const usable =
          account !== null &&
          account.state.population === 'customer' &&
          account.state.status === 'active';
        return ok(usable ? (account.state.locale ?? null) : null);
      },
      { readOnly: true },
    );
    return ok(read.ok ? read.value : null);
  }
}
