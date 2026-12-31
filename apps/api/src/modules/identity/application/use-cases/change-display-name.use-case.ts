import {
  BLOCKED_TERM_CODE,
  type ContentFilter,
} from '../../../../platform/content-filter/content-filter';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { StaleAggregateError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { AccountRenamedAudit, auditedPopulation } from '../../domain/audit';
import { parseDisplayName } from '../../domain/display-name';
import type { AccountRepository } from '../ports/account.repository';
import type { FieldProblem } from './register-customer.use-case';

export interface ChangeDisplayNameInput {
  /** As typed; parsed here (trimmed, 1 to 100 characters, no URL-like text). */
  readonly displayName: string;
}

export interface ChangeDisplayNameOutput {
  readonly code: 'display-name-changed';
  /** False when the name was already the one given: nothing was written. */
  readonly changed: boolean;
}

export type ChangeDisplayNameFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable' };

export interface ChangeDisplayNameDependencies {
  /**
   * The Market's content filter: a customer's name with a blocked word is refused, since its short
   * form is shown beside the customer's reviews (unified blocked words phase 4).
   */
  readonly contentFilter: Pick<ContentFilter, 'isBlocked'>;
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly outbox: OutboxWriter;
  /** The row of a panel user's change (Audit log upgrade, PR 4.1). */
  readonly audit: AuditWriter;
  readonly clock: Clock;
}

const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * A signed-in admin, seller-side member or customer changes the own display name (profile
 * package; customers from the buyer account backend, whose name starts empty). Rule
 * `own-resources`, allowed while a seller is not approved (the name is the holder's own, like the
 * password). The account is the actor's: nothing in the input names one, so nobody can rename
 * another account through this use case. One
 * read-write unit under the account's version; a concurrent change of the same account answers
 * `access.unavailable` and the holder repeats it. Records
 * `identity.account-display-name-changed.v1` (ids and codes only: the name is personal data) and,
 * for a panel user, an audit row without the name.
 * No code is asked for: a name change gives no access to anything.
 */
export class ChangeDisplayName extends UseCase<
  ChangeDisplayNameInput,
  ChangeDisplayNameOutput,
  ChangeDisplayNameFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.change-display-name',
    rule: { kind: 'own-resources' },
    whenSellerNotApproved: 'allow',
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ChangeDisplayNameDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: ChangeDisplayNameInput,
  ): Promise<Result<ChangeDisplayNameOutput, ChangeDisplayNameFailure>> {
    const { market, actor } = context;
    // The gate admits only an authenticated actor under own-resources.
    if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
    const name = parseDisplayName(input.displayName);
    if (!name.ok) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'displayName', code: name.error.rule }],
      });
    }
    if (actor.population === 'customer' && this.deps.contentFilter.isBlocked(market, name.value)) {
      return err({
        code: 'validation.failed',
        fields: [{ path: 'displayName', code: BLOCKED_TERM_CODE }],
      });
    }
    try {
      const done = await this.deps.unitOfWork.run(
        market,
        async (): Promise<Result<ChangeDisplayNameOutput, ChangeDisplayNameFailure>> => {
          const account = await this.deps.accounts.findById(market, actor.accountId);
          if (account === null || account.state.population !== actor.population) {
            return err({ code: 'access.denied' });
          }
          const renamed = account.rename({
            displayName: name.value,
            now: this.deps.clock.now(),
          });
          if (!renamed.ok) return err({ code: 'access.denied' });
          if (renamed.value) {
            await this.deps.accounts.save(market, account);
            await this.deps.outbox.append(context, account.pendingEvents);
            const audited = auditedPopulation(actor.population);
            if (audited !== null) {
              await this.deps.audit.record(
                context,
                AccountRenamedAudit.entry(actor.accountId, { after: { population: audited } }),
              );
            }
          }
          return ok({ code: 'display-name-changed', changed: renamed.value });
        },
      );
      return done;
    } catch (error) {
      if (error instanceof StaleAggregateError) return err(UNAVAILABLE);
      throw error;
    }
  }
}
