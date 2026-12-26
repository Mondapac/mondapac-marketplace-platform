import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { isAnswerLate } from '../../domain/review-due-time';
import type { RevisionAuthorKind, RevisionKind } from '../../domain/revision-kinds';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import { applicationReceiptMail } from '../seller-mails';

export interface SendApplicationReceiptMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly revisions: BusinessFileRevisionRepository;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
  readonly clock: Clock;
}

/** One delivery of `sellers.business-file-submitted.v1`: ids and closed codes. */
export interface SendApplicationReceiptMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly revisionId: string;
  readonly kind: RevisionKind;
  readonly authorKind: RevisionAuthorKind;
  readonly resubmission: boolean;
}

export type ApplicationReceiptSkipped =
  'kind.not-onboarding' | 'author.not-seller' | 'revision.not-pending' | 'recipient.none';

export type SendApplicationReceiptMailOutput =
  | { readonly code: 'application-receipt-mail.sent' }
  | {
      readonly code: 'application-receipt-mail.skipped';
      readonly reason: ApplicationReceiptSkipped;
    }
  | { readonly code: 'application-receipt-mail.already-handled' };

export type SendApplicationReceiptMailFailure = { readonly code: 'access.denied' };

const logger = new Logger('SellersApplicationReceiptMail');

/**
 * `sellers.send-application-receipt-mail` (seller sign-up journey, PR 0.1): tells the Seller Owner
 * that the application they sent has arrived. Rule `system`, from its own subscription to
 * `sellers.business-file-submitted.v1`, apart from the reviewer notice (`sellers.after-submission`),
 * so a retry of one never repeats the other. A submission Mondapac makes for a seller sends no mail
 * (sellers design 14.3, Reza 14), and neither does a revision that is no longer pending (withdrawn
 * or already decided): the receipt never tells an outdated state. Each submission has its own
 * receipt; `SUBMIT_LIMITS` bounds them. As the other mail handlers: a read-only unit, the address
 * through `identity`, the send outside any unit, then `runOnce` marks the delivery; a crash in
 * between sends it again (at least once). The address never reaches a log line.
 */
export class SendApplicationReceiptMail extends UseCase<
  SendApplicationReceiptMailInput,
  SendApplicationReceiptMailOutput,
  SendApplicationReceiptMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-application-receipt-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendApplicationReceiptMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendApplicationReceiptMailInput,
  ): Promise<Result<SendApplicationReceiptMailOutput, SendApplicationReceiptMailFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;

    const skipped = await this.#send(context, input);

    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('application-receipt-mail: the inbox unit failed');
    const output: SendApplicationReceiptMailOutput = !marked.value.handled
      ? { code: 'application-receipt-mail.already-handled' }
      : skipped !== null
        ? { code: 'application-receipt-mail.skipped', reason: skipped }
        : { code: 'application-receipt-mail.sent' };
    logger.log({
      msg: `sellers.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      sellerId: input.sellerId,
      revisionId: input.revisionId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }

  /** Sends the receipt, or answers why there is none to send. */
  async #send(
    context: CallContext,
    input: SendApplicationReceiptMailInput,
  ): Promise<ApplicationReceiptSkipped | null> {
    const { deps } = this;
    const { market } = context;
    if (input.kind !== 'onboarding') return 'kind.not-onboarding';
    if (input.authorKind !== 'seller') return 'author.not-seller';
    const sellerId = parseId<'Seller'>(input.sellerId);
    const revisionId = parseId<'BusinessFileRevision'>(input.revisionId);
    if (!sellerId.ok || !revisionId.ok) {
      throw new Error('application-receipt-mail: the event holds a bad id');
    }
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.revisions.findById(market, sellerId.value, revisionId.value)),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('application-receipt-mail: the read unit failed');
    const revision = read.value;
    if (revision?.status !== 'pending') return 'revision.not-pending';

    const to = await deps.contacts.emailOf(context, sellerId.value);
    if (to === null) return 'recipient.none';
    // A delivery that was held up past the day it would name promises nothing that is already broken.
    const dueAt = revision.reviewDueAt;
    const promised =
      dueAt !== null && !isAnswerLate(dueAt, revision.operatingTimezone, deps.clock.now());
    const composed = applicationReceiptMail(
      {
        resubmission: input.resubmission,
        submittedAt: deps.mailPolicy.dateTime(
          market,
          revision.createdAt,
          revision.operatingTimezone,
        ),
        answerBy: promised ? deps.mailPolicy.day(market, dueAt, revision.operatingTimezone) : null,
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
