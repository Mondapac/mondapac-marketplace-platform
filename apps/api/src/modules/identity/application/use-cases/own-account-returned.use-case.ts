import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { EmailMarks } from '../accounts/email-marks';
import type { AccountRepository } from '../ports/account.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';

export type OwnAccountReturnedFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface OwnAccountReturnedDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly emailMarks: EmailMarks;
  readonly clock: Clock;
}

/** Whether the account's address is that of an erased account; `access.unavailable` when it cannot be told. */
export async function readAccountReturned(
  deps: OwnAccountReturnedDependencies,
  market: MarketContext,
  accountId: Id<'Account'>,
): Promise<Result<boolean, { readonly code: 'access.unavailable' }>> {
  const read = await deps.unitOfWork.run<boolean | null, never>(
    market,
    async () => {
      const account = await deps.accounts.findById(market, accountId);
      if (account === null) return ok(null);
      return ok(await deps.emailMarks.isReturned(market, account.state, deps.clock.now()));
    },
    { readOnly: true },
  );
  return read.ok && read.value !== null ? ok(read.value) : err({ code: 'access.unavailable' });
}

/**
 * `identity.own-account-returned` (marketing 3.2, R22): whether the signed-in customer's address is
 * that of an account that was erased, so promotions give no second welcome or friend reward. The
 * account is the session's, never input, so nobody can ask about another person. Rule
 * `own-resources`; a customer session only, an acting-as session is refused. When it cannot be told
 * the answer is `access.unavailable`, and the caller gives no reward. The customer is never told.
 */
export class OwnAccountReturned extends UseCase<
  Record<string, never>,
  boolean,
  OwnAccountReturnedFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.own-account-returned',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAccountReturnedDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<boolean, OwnAccountReturnedFailure>> {
    const { market, actor } = context;
    if (
      actor.kind !== 'authenticated' ||
      actor.population !== 'customer' ||
      isActingAsSession(actor)
    ) {
      return err({ code: 'access.denied' });
    }
    return readAccountReturned(this.deps, market, actor.accountId);
  }
}
