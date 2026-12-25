import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { Account } from '../../domain/account';
import type { AccountRepository } from '../ports/account.repository';

export type OwnAdminEmailFailure = { readonly code: 'access.denied' };

export interface OwnAdminEmailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `ownAdminEmail` (notifications, the sample of a campaign email, marketing plan PR 5.3): the
 * calling platform admin's own sign-in address when the account is active and its email verified;
 * otherwise `null`. Rule `own-resources`; only a platform admin acting as themselves is answered.
 * The account is the session's, never input, so no other address can be read. Personal data: the
 * caller sends one mail to it and never logs, stores or puts it in an event or an answer.
 */
export class OwnAdminEmail extends UseCase<
  Record<string, never>,
  string | null,
  OwnAdminEmailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.own-admin-email',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'deny',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: OwnAdminEmailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<string | null, OwnAdminEmailFailure>> {
    const { market, actor } = context;
    if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
      return err({ code: 'access.denied' });
    }
    const read = await this.deps.unitOfWork.run<Account | null, never>(
      market,
      async () => ok(await this.deps.accounts.findById(market, actor.accountId)),
      { readOnly: true },
    );
    if (!read.ok || read.value === null) return ok(null);
    const account = read.value;
    const usable =
      account.state.population === 'admin' &&
      account.state.status === 'active' &&
      account.isEmailVerified;
    return ok(usable ? account.state.email.typed : null);
  }
}
