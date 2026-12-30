import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import { readBuyingGate, type BuyingGateDependencies } from '../buying-gate/read-buying-gate';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import { taxDifferenceMail } from '../seller-mails';

export interface SendTaxDifferenceMailDependencies extends BuyingGateDependencies {
  readonly revisions: BusinessFileRevisionRepository;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
}

/** One delivery of `sellers.tax-registration-differs.v1`: the seller id only. */
export interface SendTaxDifferenceMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
}

export type TaxDifferenceMailSkipped = 'difference.settled' | 'recipient.none';

export type SendTaxDifferenceMailOutput =
  | { readonly code: 'tax-difference-mail.sent' }
  | { readonly code: 'tax-difference-mail.skipped'; readonly reason: TaxDifferenceMailSkipped }
  | { readonly code: 'tax-difference-mail.already-handled' };

export type SendTaxDifferenceMailFailure = { readonly code: 'access.denied' };

const logger = new Logger('SellersTaxDifferenceMail');

/**
 * `sellers.send-tax-difference-mail` (ADR-0073 decisions 3.3 and 3.8; tax section PR 1.2): tells the
 * Seller Owner that the business register gives another answer about the seller's GST, and by when to
 * settle it. Rule `system`, from its own subscription to `sellers.tax-registration-differs.v1`. What it
 * says is read now, as the seller panel's notice does, so a difference that was settled meanwhile sends
 * nothing. The send stands outside any unit, then `runOnce` marks the delivery; a crash in between sends
 * it again (at least once). Neither answer nor the address reaches a log line.
 */
export class SendTaxDifferenceMail extends UseCase<
  SendTaxDifferenceMailInput,
  SendTaxDifferenceMailOutput,
  SendTaxDifferenceMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-tax-difference-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendTaxDifferenceMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendTaxDifferenceMailInput,
  ): Promise<Result<SendTaxDifferenceMailOutput, SendTaxDifferenceMailFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;

    const skipped = await this.#send(context, input);

    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('tax-difference-mail: the inbox unit failed');
    const output: SendTaxDifferenceMailOutput = !marked.value.handled
      ? { code: 'tax-difference-mail.already-handled' }
      : skipped !== null
        ? { code: 'tax-difference-mail.skipped', reason: skipped }
        : { code: 'tax-difference-mail.sent' };
    logger.log({
      msg: `sellers.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      sellerId: input.sellerId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }

  /** Sends the mail, or answers why there is none to send. */
  async #send(
    context: CallContext,
    input: SendTaxDifferenceMailInput,
  ): Promise<TaxDifferenceMailSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const parsed = parseId<'Seller'>(input.sellerId);
    if (!parsed.ok) throw new Error('tax-difference-mail: the event holds a bad id');
    const sellerId = parsed.value;
    const rule = await deps.buyingGatePolicy.read(context);
    // The mail says whether buying stops: on a guess it is tried again later.
    if (!rule.fresh) throw new Error('the rule of the buying gate cannot be read');
    const gate = (await readBuyingGate(deps, context, [sellerId], rule)).get(sellerId)!;
    if (gate.difference === null) return 'difference.settled';
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.revisions.findApproved(market, sellerId)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('tax-difference-mail: the read unit failed');
    if (read.value === null) return 'difference.settled';

    const to = await deps.contacts.emailOf(context, sellerId);
    if (to === null) return 'recipient.none';
    const { settleBy, overdue } = gate.difference;
    const composed = taxDifferenceMail(
      {
        buying: !rule.enforced
          ? 'warns'
          : gate.reason !== null
            ? 'closed'
            : gate.differenceCloses
              ? 'may-close'
              : 'warns',
        settleBy: overdue
          ? null
          : deps.mailPolicy.day(market, settleBy, read.value.operatingTimezone),
        signInPage: deps.mailPolicy.signInPage(market),
      },
      await deps.mailTexts.inForce(market),
    );
    await deps.transport.send({
      ...composed,
      to,
      from: deps.mailPolicy.sender(market),
      marketId: market.marketId,
    });
    return null;
  }
}
