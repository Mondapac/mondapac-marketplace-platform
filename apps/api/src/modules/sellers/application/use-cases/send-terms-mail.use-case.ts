import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isOverdue, type TermsNotice } from '../../domain/terms-request';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type {
  SellerTermsRecords,
  TermsAcceptancePolicy,
  TermsRequestRepository,
} from '../ports/terms-requests';
import { sellerTermsMail, type SellerTermsMailState } from '../seller-mails';

export interface SendTermsMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly termsRequests: Pick<TermsRequestRepository, 'openOf' | 'told'>;
  readonly termsRecords: Pick<SellerTermsRecords, 'sellerTermsAcceptedBy'>;
  readonly termsPolicy: TermsAcceptancePolicy;
  readonly contacts: SellerOwnerContact;
  readonly mailTexts: MailTextsReader;
  readonly transport: MailTransport;
  readonly mailPolicy: SellerMailPolicy;
  readonly clock: Clock;
}

export interface SendTermsMailInput {
  readonly delivery: EventDelivery;
  readonly requestId: string;
  readonly sellerId: string;
  readonly notice: TermsNotice;
}

/** Why there was nothing to send. */
export type TermsMailSkipped = 'request.not-open' | 'notice.out-of-date' | 'recipient.none';

export type SendTermsMailOutput =
  | { readonly code: 'terms-mail.sent' }
  | { readonly code: 'terms-mail.already-handled' }
  | { readonly code: 'terms-mail.skipped'; readonly reason: TermsMailSkipped };

const logger = new Logger('SendTermsMail');

/**
 * `sellers.send-terms-mail` (lawyer's answer 10): tells the owner that a new version of the Seller
 * terms waits, that the days are nearly over, or that the sales have stopped. What it says is worked
 * out from the request and the rule as they are now, never from the event: nobody reads that its sales
 * stop when they do not. As every seller mail it is sent before the delivery is marked, so a
 * failure is retried and, rarely, a mail goes out twice. The mail that asks is stamped on the request:
 * without that stamp its sales never stop.
 */
export class SendTermsMail extends UseCase<
  SendTermsMailInput,
  SendTermsMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-terms-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendTermsMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendTermsMailInput,
  ): Promise<Result<SendTermsMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;

    const skipped = await this.#send(context, input);

    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, async () => {
      if (skipped === null && input.notice === 'asked') {
        const request = {
          id: input.requestId as Id<'SellerTermsRequest'>,
          sellerId: input.sellerId as Id<'Seller'>,
        };
        await this.deps.termsRequests.told(market, request, this.deps.clock.now());
      }
      return ok(undefined);
    });
    if (!marked.ok) throw new Error('terms-mail: the inbox unit failed');
    const output: SendTermsMailOutput = !marked.value.handled
      ? { code: 'terms-mail.already-handled' }
      : skipped !== null
        ? { code: 'terms-mail.skipped', reason: skipped }
        : { code: 'terms-mail.sent' };
    logger.log({
      msg: `sellers.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      notice: input.notice,
      sellerId: input.sellerId,
      requestId: input.requestId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }

  /** Sends the mail, or answers why there is none to send. */
  async #send(context: CallContext, input: SendTermsMailInput): Promise<TermsMailSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) throw new Error('terms-mail: the event holds a bad id');
    const { whenNew } = await deps.termsPolicy.rule(context);
    if (whenNew === 'not-asked') return 'request.not-open';
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.termsRequests.openOf(market, [sellerId.value])),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('terms-mail: the read unit failed');
    const request = read.value.get(sellerId.value);
    if (request?.id !== input.requestId) return 'request.not-open';

    // Accepted a moment ago: the job ends the request at its next run.
    const terms = await deps.termsRecords.sellerTermsAcceptedBy(context, [sellerId.value]);
    if (!terms.ok) throw new Error(`terms-mail: the terms cannot be read: ${terms.error.code}`);
    if (terms.value?.accepted.has(sellerId.value) === true) return 'request.not-open';

    const stops = request.stops && whenNew === 'stop-sales';
    const state = stateOf(input.notice, stops, isOverdue(request, deps.clock.now()));
    // Told on a later day than it was asked, the seller would not have all its days: the job asks again.
    const dayOf = (at: Temporal.Instant) =>
      at.toZonedDateTimeISO(request.timeZone).toPlainDate().toString();
    const tooLate =
      input.notice === 'asked' &&
      request.toldAt === null &&
      dayOf(deps.clock.now()) !== dayOf(request.askedAt);
    if (state === null || tooLate) return 'notice.out-of-date';

    const to = await deps.contacts.emailOf(context, sellerId.value);
    if (to === null) return 'recipient.none';
    const composed = sellerTermsMail(
      {
        state,
        // The last day itself: `dueAt` is the first moment after it.
        lastDay: deps.mailPolicy.day(
          market,
          request.dueAt.subtract({ milliseconds: 1 }),
          request.timeZone,
        ),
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

/** Which text is true now; null: the notice came too late to be. */
function stateOf(
  notice: TermsNotice,
  stops: boolean,
  overdue: boolean,
): SellerTermsMailState | null {
  if (overdue) {
    if (!stops || notice === 'reminder') return null;
    return notice === 'asked' ? 'asked-while-stopped' : 'stopped';
  }
  if (notice === 'stopped') return null;
  return stops ? `${notice}-stops` : notice;
}
