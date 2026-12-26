import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccessReviewer, AdminKeyHolders } from '../ports/access-reviewers';
import type { AccountRepository } from '../ports/account.repository';

/**
 * The admin key whose holders are told that the text of an email changed (email texts plan PR 1.1):
 * notifications' `NOTIFICATIONS_MAIL_TEXT_PUBLISH`. identity does not import notifications, so the key is
 * written here; a contract spec checks that the two are equal.
 */
export const MAIL_TEXT_ALERT_KEY = 'notifications.mail-text.publish';

/** The most addresses one answer holds, in account-id order (as the other admin alerts). */
export const MAX_MAIL_TEXT_ALERT_RECIPIENTS = 50;

export interface MailTextAlertInput {
  /** The admin who made the change, from the history of the text. */
  readonly changedBy: Id<'Account'>;
}

/** PERSONAL DATA: for one send, never logged, stored or put in an event. */
export interface MailTextAlertView {
  readonly recipients: readonly string[];
  /** The display name of the admin who made the change; null when nobody can be named. */
  readonly changedByName: string | null;
}

export type MailTextAlertFailure =
  { readonly code: 'access.denied' } | { readonly code: 'access.unavailable' };

export interface MailTextAlertDependencies {
  readonly keyHolders: AdminKeyHolders;
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
}

/**
 * `mailTextAlert`: who is told that the text of an email changed, and who changed it. Rule `system`; any
 * other actor is refused. The recipients are the reviewer rule of identity design 8.7 over a fixed key:
 * active admins of the Market with a verified email and an active second factor who hold it. The name is
 * given for an admin account of the same Market only. A failed read is `access.unavailable`, never a guess.
 * The log carries counts.
 */
export class MailTextAlert extends UseCase<
  MailTextAlertInput,
  MailTextAlertView,
  MailTextAlertFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.mail-text-alert',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('MailTextAlert');

  constructor(
    gate: UseCaseGate,
    private readonly deps: MailTextAlertDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    { changedBy }: MailTextAlertInput,
  ): Promise<Result<MailTextAlertView, MailTextAlertFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const fields = { marketId: market.marketId, correlationId: context.correlationId };
    let holders: readonly AccessReviewer[];
    let changedByName: string | null;
    try {
      holders = await this.deps.keyHolders.holdersOf(market, MAIL_TEXT_ALERT_KEY);
      const author = await this.deps.unitOfWork.run(
        market,
        async () => ok(await this.deps.accounts.findById(market, changedBy)),
        { readOnly: true },
      );
      const account = author.ok ? author.value : null;
      changedByName = account?.state.population === 'admin' ? account.state.displayName : null;
    } catch {
      this.#logger.error({ msg: 'identity.mail-text-alert.unavailable', ...fields });
      return err({ code: 'access.unavailable' });
    }
    if (holders.length > MAX_MAIL_TEXT_ALERT_RECIPIENTS) {
      this.#logger.error({
        msg: 'identity.mail-text-alert.capped',
        count: holders.length,
        ...fields,
      });
    }
    const recipients = holders.slice(0, MAX_MAIL_TEXT_ALERT_RECIPIENTS).map(({ email }) => email);
    return ok({ recipients, changedByName });
  }
}
