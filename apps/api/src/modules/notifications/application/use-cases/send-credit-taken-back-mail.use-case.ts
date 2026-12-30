import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { WalletSettlementFacade } from '../../../wallet';
import { buyerLanguage, type BuyerTextDependencies } from '../buyer-texts';
import { creditTakenBackMail } from '../credit-settled-mail';
import { messageOf } from '../typed-mail';

export interface CreditTakenBackMailDependencies extends BuyerTextDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: Pick<WalletSettlementFacade, 'takenBack'>;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
}

/** One delivery of `wallet.credit-taken-back.v1`: the id only; everything else is read now. */
export interface CreditTakenBackMailInput {
  readonly delivery: EventDelivery;
  readonly takeBackId: Id<'WalletCreditSettlement'>;
}

export type CreditTakenBackMailOutput = {
  readonly code:
    | 'credit-taken-back-mail.sent'
    /** No such take-back, or no account that can still be written to. */
    | 'credit-taken-back-mail.skipped'
    | 'credit-taken-back-mail.already-handled';
};

export type CreditTakenBackMailFailure = { readonly code: 'access.denied' };

/**
 * The mail that tells the customer that store credit was taken back, from the subscription
 * `notifications.credit-taken-back-mail` on `wallet.credit-taken-back.v1`. Rule `system`. The address, the
 * amounts and the language are read at send time. A failure throws, so the outbox retries the
 * delivery; the take-back committed before. Logs carry ids and codes only.
 */
export class SendCreditTakenBackMail extends UseCase<
  CreditTakenBackMailInput,
  CreditTakenBackMailOutput,
  CreditTakenBackMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-credit-taken-back-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendCreditTakenBackMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditTakenBackMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CreditTakenBackMailInput,
  ): Promise<Result<CreditTakenBackMailOutput, CreditTakenBackMailFailure>> {
    const { deps } = this;
    const { market } = context;
    const read = await deps.settlements.takenBack(context, input.takeBackId);
    if (!read.ok) {
      if (read.error.code === 'access.denied') return err({ code: 'access.denied' });
      throw new Error('notifications.credit-taken-back-mail: the take-back could not be read');
    }
    const takenBack = read.value;
    const to =
      takenBack === null ? null : await this.#addressOf(context, takenBack.customerAccountId);
    if (takenBack !== null && to !== null) {
      const chosen = await buyerLanguage(deps, context, takenBack.customerAccountId);
      const composed = creditTakenBackMail({
        takenBack,
        locale: deps.policy.defaultLocale(market),
        translated: chosen,
        edited: await deps.mailTexts.inForce(market),
      });
      await deps.transport.send({
        to,
        from: deps.policy.mailSender(market),
        ...messageOf(composed, chosen),
        marketId: market.marketId,
      });
    }
    const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('notifications.credit-taken-back-mail: the inbox unit failed');
    const code = !marked.value.handled
      ? 'credit-taken-back-mail.already-handled'
      : to === null
        ? 'credit-taken-back-mail.skipped'
        : 'credit-taken-back-mail.sent';
    // Skipped: the credit is gone and the customer was not told (disabled, or never verified).
    this.#logger[code === 'credit-taken-back-mail.skipped' ? 'warn' : 'log']({
      msg: `notifications.${code}`,
      takeBackId: input.takeBackId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ code });
  }

  async #addressOf(context: CallContext, accountId: Id<'Account'>): Promise<string | null> {
    const found = await this.deps.identity.contactEmailOf(context, {
      kind: 'customer',
      accountId,
    });
    if (!found.ok) {
      throw new Error('notifications.credit-taken-back-mail: the address could not be read');
    }
    return found.value;
  }
}
