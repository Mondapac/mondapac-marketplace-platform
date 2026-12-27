import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { RetentionPeriods } from '../../../../platform/retention/retention-periods';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AccountErasedAudit } from '../../domain/audit';
import type { EmailMarks } from '../accounts/email-marks';
import type { AccountRepository } from '../ports/account.repository';

export interface EraseCustomerAccountInput {
  readonly accountId: Id<'Account'>;
  /** The customers deletion request that asked for the erasure; recorded in the audit row. */
  readonly requestId: Id<'AccountDeletionRequest'>;
}

export interface EraseCustomerAccountOutput {
  /** `erased` now, `already-erased` when no such customer account is left (safe to call twice). */
  readonly code: 'erased' | 'already-erased';
}

export type EraseCustomerAccountFailure = {
  readonly code: 'access.denied' | 'access.unavailable';
};

export interface EraseCustomerAccountDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly audit: AuditWriter;
  readonly emailMarks: EmailMarks;
  /** How long the marks stay. While that cannot be read nothing is erased: the caller tries again. */
  readonly retention: Pick<RetentionPeriods, 'inForce'>;
  readonly clock: Clock;
}

/**
 * `identity.erase-customer-account`: erases a customer account for account deletion (CUS-03,
 * customers package 5b). Rule `system`; `customers` calls it through the identity facade from
 * its deletion job. One serializable unit, as the purge of an unverified account: the account's
 * credential lock, then the subject key destroyed and the row deleted, which removes its
 * credential, sessions, links and challenges (C8). A one-way mark of its address stays for the
 * Market's retention, so a second welcome or friend reward is not paid (marketing 3.2). Only a customer account:
 * any other population is refused `access.denied` and nothing changes. An id with no customer
 * account in the Market answers `already-erased`, so the caller can run again. The audit row
 * names the account id and the deletion request id (no personal data).
 */
export class EraseCustomerAccount extends UseCase<
  EraseCustomerAccountInput,
  EraseCustomerAccountOutput,
  EraseCustomerAccountFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.erase-customer-account',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: EraseCustomerAccountDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: EraseCustomerAccountInput,
  ): Promise<Result<EraseCustomerAccountOutput, EraseCustomerAccountFailure>> {
    const { market } = context;
    const { unitOfWork, accounts, audit, emailMarks, retention, clock } = this.deps;
    const kept = await retention.inForce(context, 'email-mark');
    // Without its days the marks would end now, and nothing could bring them back.
    if (!kept.ok) return kept;
    // Null: the Market has no such rule, so no mark stays.
    const markDays = kept.value?.days ?? null;
    return unitOfWork.run(
      market,
      async (): Promise<Result<EraseCustomerAccountOutput, EraseCustomerAccountFailure>> => {
        if (!(await accounts.lockCredential(market, input.accountId))) {
          return ok({ code: 'already-erased' });
        }
        const account = await accounts.findById(market, input.accountId);
        if (account === null) return ok({ code: 'already-erased' });
        if (account.state.population !== 'customer') return err({ code: 'access.denied' });
        await emailMarks.markErased(market, account.state, clock.now(), markDays);
        await accounts.remove(market, account);
        await audit.record(
          context,
          AccountErasedAudit.entry(account.state.id, {
            after: { requestId: input.requestId },
          }),
        );
        return ok({ code: 'erased' });
      },
      { isolation: 'serializable' },
    );
  }
}
