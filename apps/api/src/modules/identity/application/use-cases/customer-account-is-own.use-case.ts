import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountRepository } from '../ports/account.repository';
import { isActingAsSession } from '../sellers/access-decision-reads';

export interface CustomerAccountIsOwnInput {
  /** As the caller passed it; parsed here and never echoed. */
  readonly accountId: string;
}

export type CustomerAccountIsOwnFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface CustomerAccountIsOwnDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `identity.customer-account-is-own` (marketing PR 1.4: nobody gives a coupon to themselves):
 * whether the customer account has the sign-in address of the admin who asks, so that both are one
 * person. The admin is the session's, never input. Rule `own-resources`; an admin session only, an
 * acting-as session is refused. A boolean and nothing about either account. An account that cannot
 * be compared and a failed read are `access.unavailable`: the caller fails closed. One read-only
 * unit.
 */
export class CustomerAccountIsOwn extends UseCase<
  CustomerAccountIsOwnInput,
  boolean,
  CustomerAccountIsOwnFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.customer-account-is-own',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CustomerAccountIsOwnDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CustomerAccountIsOwnInput,
  ): Promise<Result<boolean, CustomerAccountIsOwnFailure>> {
    const { market, actor } = context;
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
    const customerId: Id<'Account'> = parsed.value;
    try {
      const read = await this.deps.unitOfWork.run<boolean | null, never>(
        market,
        async () =>
          ok(
            await this.deps.accounts.customerSharesAddressWithAdmin(
              market,
              customerId,
              actor.accountId,
            ),
          ),
        { readOnly: true },
      );
      return read.ok && read.value !== null ? ok(read.value) : err({ code: 'access.unavailable' });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
