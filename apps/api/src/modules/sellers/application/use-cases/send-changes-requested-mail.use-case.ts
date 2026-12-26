import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type { BusinessFileRevisionRepository } from '../ports/business-file-revision.repository';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import { changesRequestedMail } from '../seller-mails';

export interface SendChangesRequestedMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly files: SellerFileRepository;
  readonly revisions: BusinessFileRevisionRepository;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
}

/** One delivery of `sellers.business-file-changes-requested.v1`: ids only. */
export interface SendChangesRequestedMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly revisionId: string;
}

export type ChangesRequestedMailSkipped = 'request.not-open' | 'recipient.none';

export type SendChangesRequestedMailOutput =
  | { readonly code: 'changes-requested-mail.sent' }
  | {
      readonly code: 'changes-requested-mail.skipped';
      readonly reason: ChangesRequestedMailSkipped;
    }
  | { readonly code: 'changes-requested-mail.already-handled' };

export type SendChangesRequestedMailFailure = { readonly code: 'access.denied' };

const logger = new Logger('SellersChangesRequestedMail');

/**
 * `sellers.send-changes-requested-mail` (ADR-0071 decision 1.7): tells the Seller Owner that the
 * application needs changes, never which or why. Rule `system`, from its own subscription to
 * `sellers.business-file-changes-requested.v1`. Nothing is sent once the request is no longer what
 * the seller has to do: a newer submission waits, or a later one was decided. As the other mail
 * handlers: a read-only unit, the address through `identity`, the send outside any unit, then
 * `runOnce` marks the delivery; a crash in between sends it again (at least once). The address never
 * reaches a log line.
 */
export class SendChangesRequestedMail extends UseCase<
  SendChangesRequestedMailInput,
  SendChangesRequestedMailOutput,
  SendChangesRequestedMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-changes-requested-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendChangesRequestedMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendChangesRequestedMailInput,
  ): Promise<Result<SendChangesRequestedMailOutput, SendChangesRequestedMailFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;

    const skipped = await this.#send(context, input);

    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('changes-requested-mail: the inbox unit failed');
    const output: SendChangesRequestedMailOutput = !marked.value.handled
      ? { code: 'changes-requested-mail.already-handled' }
      : skipped !== null
        ? { code: 'changes-requested-mail.skipped', reason: skipped }
        : { code: 'changes-requested-mail.sent' };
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

  /** Sends the mail, or answers why there is none to send. */
  async #send(
    context: CallContext,
    input: SendChangesRequestedMailInput,
  ): Promise<ChangesRequestedMailSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const sellerId = parseId<'Seller'>(input.sellerId);
    const revisionId = parseId<'BusinessFileRevision'>(input.revisionId);
    if (!sellerId.ok || !revisionId.ok) {
      throw new Error('changes-requested-mail: the event holds a bad id');
    }
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const file = await deps.files.findById(market, sellerId.value);
        const pending = await deps.revisions.findPending(market, sellerId.value);
        return ok(file?.state.changesRevisionId === revisionId.value && pending === null);
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('changes-requested-mail: the read unit failed');
    if (!read.value) return 'request.not-open';

    const to = await deps.contacts.emailOf(context, sellerId.value);
    if (to === null) return 'recipient.none';
    const composed = changesRequestedMail(
      { signInPage: deps.mailPolicy.signInPage(market) },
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
