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
import { creditSettledMail } from '../credit-settled-mail';
import { messageOf } from '../typed-mail';

export interface CreditSettledMailDependencies extends BuyerTextDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly settlements: Pick<WalletSettlementFacade, 'settled'>;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
}

/** One delivery of `wallet.credit-settled.v1`: the id only; everything else is read now. */
export interface CreditSettledMailInput {
  readonly delivery: EventDelivery;
  readonly settlementId: Id<'WalletCreditSettlement'>;
}

export type CreditSettledMailOutput = {
  readonly code:
    | 'credit-settled-mail.sent'
    /** No such settlement, or no account that can still be written to. */
    | 'credit-settled-mail.skipped'
    | 'credit-settled-mail.already-handled';
};

export type CreditSettledMailFailure = { readonly code: 'access.denied' };

/**
 * The mail that tells the customer their store credit was settled, from the subscription
 * `notifications.credit-settled-mail` on `wallet.credit-settled.v1`. Rule `system`. The address, the
 * amounts and the language are read at send time. A failure throws, so the outbox retries the
 * delivery; the settlement committed before. Logs carry ids and codes only.
 */
export class SendCreditSettledMail extends UseCase<
  CreditSettledMailInput,
  CreditSettledMailOutput,
  CreditSettledMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-credit-settled-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendCreditSettledMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditSettledMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: CreditSettledMailInput,
  ): Promise<Result<CreditSettledMailOutput, CreditSettledMailFailure>> {
    const { deps } = this;
    const { market } = context;
    const read = await deps.settlements.settled(context, input.settlementId);
    if (!read.ok) {
      if (read.error.code === 'access.denied') return err({ code: 'access.denied' });
      throw new Error('notifications.credit-settled-mail: the settlement could not be read');
    }
    const settled = read.value;
    const to = settled === null ? null : await this.#addressOf(context, settled.customerAccountId);
    if (settled !== null && to !== null) {
      const chosen = await buyerLanguage(deps, context, settled.customerAccountId);
      const composed = creditSettledMail({
        settled,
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
    if (!marked.ok) throw new Error('notifications.credit-settled-mail: the inbox unit failed');
    const code = !marked.value.handled
      ? 'credit-settled-mail.already-handled'
      : to === null
        ? 'credit-settled-mail.skipped'
        : 'credit-settled-mail.sent';
    // Skipped: the credit is gone and the customer was not told (disabled, or never verified).
    this.#logger[code === 'credit-settled-mail.skipped' ? 'warn' : 'log']({
      msg: `notifications.${code}`,
      settlementId: input.settlementId,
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
      throw new Error('notifications.credit-settled-mail: the address could not be read');
    }
    return found.value;
  }
}
