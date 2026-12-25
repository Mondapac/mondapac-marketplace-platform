import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';

export interface CustomerAccountErasedInput {
  /** As the caller passed it; parsed here and never echoed. */
  readonly accountId: string;
}

export type CustomerAccountErasedFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface CustomerAccountErasedDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `customerAccountErased`: whether no customer account with this id is in the context's Market any
 * more, for an admin flow that has just written to a customer's records and must undo it when the
 * account was deleted meanwhile. A disabled account is still there (it can be enabled again), which
 * `customerAccountOf` does not tell apart. A boolean and nothing about the account. Rule
 * `own-resources`; a platform admin only, not an acting-as session, otherwise `access.denied`. A
 * malformed id and a failed read answer `access.unavailable`, so nothing is undone on a guess.
 */
export class CustomerAccountErased extends UseCase<
  CustomerAccountErasedInput,
  boolean,
  CustomerAccountErasedFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-account-erased',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerAccountErasedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CustomerAccountErasedInput,
  ): Promise<Result<boolean, CustomerAccountErasedFailure>> {
    const { actor, market } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'admin' ||
      actor.sellerId !== null ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    const raw = input?.accountId as unknown;
    const parsed = typeof raw === 'string' ? parseId<'Account'>(raw) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'access.unavailable' });
    const accountId = parsed.value;
    try {
      const read = await this.deps.unitOfWork.run<boolean, never>(
        market,
        async () => ok((await this.deps.accounts.customerStatus(market, accountId)) === null),
        { readOnly: true },
      );
      return read.ok ? read : err({ code: 'access.unavailable' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
