import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import { reminderFactsOf, type ReminderReadDependencies } from '../application-reminder-flow';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type { ApplicationReminderPolicy, ReminderStopTokens } from '../ports/application-reminders';
import type { SellerAccessReader } from '../ports/seller-access-reader';
import { applicationReminderMail } from '../seller-mails';

export interface SendApplicationReminderMailDependencies extends ReminderReadDependencies {
  readonly reminderPolicy: ApplicationReminderPolicy;
  readonly accessReader: Pick<SellerAccessReader, 'accessOfMany'>;
  readonly stopTokens: ReminderStopTokens;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
}

/** One delivery of `sellers.application-reminder-due.v1`. */
export interface SendApplicationReminderMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly automatic: boolean;
}

export type ApplicationReminderSkipped =
  | 'application.not-unfinished'
  | 'reminders.stopped'
  | 'reminders.off'
  | 'sign-up.closed'
  | 'panel.none'
  | 'recipient.none';

export type SendApplicationReminderMailOutput =
  | { readonly code: 'application-reminder.sent' }
  | {
      readonly code: 'application-reminder.skipped';
      readonly reason: ApplicationReminderSkipped;
    }
  | { readonly code: 'application-reminder.already-handled' };

const logger = new Logger('SellersApplicationReminderMail');

/** The seller panel's public page that stops the reminders; the token stands after the `#`. */
export const STOP_REMINDERS_PATH = '/stop-reminders';

/**
 * `sellers.send-application-reminder-mail` (seller sign-up journey PR 4.1), rule `system`, from its own
 * subscription: mails the Seller Owner that the application is not finished or not submitted. It reads
 * everything again, so a seller that submitted, stopped the reminders or was decided meanwhile gets no
 * mail, and neither does one the job counted before the switch went off. `identity` gives the address of a verified account only. As the other mail handlers: the send is
 * outside any unit, then `runOnce` marks the delivery, so a repeated delivery sends nothing and only a
 * crash in between sends twice. Neither the address nor the link reaches a log line.
 */
export class SendApplicationReminderMail extends UseCase<
  SendApplicationReminderMailInput,
  SendApplicationReminderMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-application-reminder-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendApplicationReminderMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendApplicationReminderMailInput,
  ): Promise<Result<SendApplicationReminderMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const skipped = await this.#send(context, input);
    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('application-reminder: the inbox unit failed');
    const output: SendApplicationReminderMailOutput = !marked.value.handled
      ? { code: 'application-reminder.already-handled' }
      : skipped !== null
        ? { code: 'application-reminder.skipped', reason: skipped }
        : { code: 'application-reminder.sent' };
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
    { sellerId: rawId, automatic }: SendApplicationReminderMailInput,
  ): Promise<ApplicationReminderSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const parsed = parseId<'Seller'>(rawId);
    if (!parsed.ok) throw new Error('application-reminder: the event holds a bad id');
    const sellerId = parsed.value;
    const signInPage = deps.mailPolicy.signInPage(market);
    if (signInPage === null) return 'panel.none';
    if (automatic && !(await deps.reminderPolicy.automatic(context))) return 'reminders.off';
    if (!(await deps.reminderPolicy.signUpOpen(context))) return 'sign-up.closed';
    const facts = await reminderFactsOf(deps, context, sellerId);
    if (facts.kind !== 'unfinished') return 'application.not-unfinished';
    // No row: the application was purged and started again since.
    if (facts.sent === null) return 'application.not-unfinished';
    if (facts.sent.stoppedAt !== null) return 'reminders.stopped';
    const access = await deps.accessReader.accessOfMany(context, [sellerId]);
    if (access.get(sellerId) !== 'pending') return 'application.not-unfinished';
    const to = await deps.contacts.emailOf(context, sellerId);
    if (to === null) return 'recipient.none';

    const stopPage = new URL(STOP_REMINDERS_PATH, signInPage);
    stopPage.hash = deps.stopTokens.tokenOf(market, sellerId);
    await deps.transport.send({
      ...applicationReminderMail(
        { standing: facts.standing, signInPage, stopPage: stopPage.toString() },
        await deps.mailTexts.inForce(market),
      ),
      to,
      from: deps.mailPolicy.sender(market),
      marketId: market.marketId,
    });
    return null;
  }
}
