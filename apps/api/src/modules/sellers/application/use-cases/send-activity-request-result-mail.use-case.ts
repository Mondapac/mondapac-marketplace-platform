import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoredActivityAssignment } from '../../domain/seller-business-activities';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type { BusinessActivityLabels } from '../ports/business-activity-directory';
import type { SellerActivityChangeRequestRepository } from '../ports/seller-activity-change-request.repository';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import { activityRequestMail } from '../seller-mails';

export interface SendActivityRequestResultMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly activityChangeRequests: SellerActivityChangeRequestRepository;
  readonly businessActivities: SellerBusinessActivityRepository;
  readonly activityLabels: BusinessActivityLabels;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
}

/** One delivery of `sellers.activity-change-request-decided.v1`: ids and the outcome. */
export interface SendActivityRequestResultMailInput {
  readonly delivery: EventDelivery;
  readonly requestId: string;
  readonly sellerId: string;
}

export type SendActivityRequestResultMailOutput =
  | { readonly code: 'activity-request-mail.sent' }
  | {
      readonly code: 'activity-request-mail.skipped';
      readonly reason: 'request.gone' | 'request.not-decided' | 'recipient.none';
    }
  | { readonly code: 'activity-request-mail.already-handled' };

export type SendActivityRequestResultMailFailure = { readonly code: 'access.denied' };

const logger = new Logger('SellersActivityRequestMail');

/**
 * `sellers.send-activity-request-result-mail` (business activities v2 phase 3): the mail that
 * tells a seller's Owner an admin approved or turned down their business activity change. Rule
 * `system`, from the subscription to `sellers.activity-change-request-decided.v1`. As the other
 * mail handlers: a read-only unit reads the request and the store's activities now, the names come
 * from `catalog` and the address through `identity`, the mail is sent outside any unit and
 * `runOnce` marks the delivery; a crash in between sends it again (at least once). A withdrawn or
 * still open request sends nothing. The address never reaches a log line.
 */
export class SendActivityRequestResultMail extends UseCase<
  SendActivityRequestResultMailInput,
  SendActivityRequestResultMailOutput,
  SendActivityRequestResultMailFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-activity-request-result-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendActivityRequestResultMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendActivityRequestResultMailInput,
  ): Promise<Result<SendActivityRequestResultMailOutput, SendActivityRequestResultMailFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const requestId = parseId<'SellerActivityChangeRequest'>(input.requestId);
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!requestId.ok || !sellerId.ok) {
      throw new Error('activity-request-mail: the event holds a bad id');
    }

    const loaded = await deps.unitOfWork.run(
      market,
      async () => {
        const request = await deps.activityChangeRequests.findById(market, requestId.value);
        const now = (await deps.businessActivities.find(market, [sellerId.value])).get(
          sellerId.value,
        );
        return ok({ request, now: now ?? null });
      },
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('activity-request-mail: the read unit failed');
    const { request, now } = loaded.value;

    let skipped: 'request.gone' | 'request.not-decided' | 'recipient.none' | null = null;
    if (request === null || request.sellerId !== sellerId.value) {
      skipped = 'request.gone';
    } else if (request.status !== 'approved' && request.status !== 'turned-down') {
      skipped = 'request.not-decided';
    } else {
      const to = await deps.contacts.emailOf(context, sellerId.value);
      if (to === null) {
        skipped = 'recipient.none';
      } else {
        const names = await this.#names(context, now);
        const composed = activityRequestMail(
          {
            outcome: request.status,
            main: names.main,
            others: names.others,
            reason: request.status === 'turned-down' ? request.decisionReason : null,
          },
          await deps.mailTexts.inForce(market),
        );
        await deps.transport.send({
          ...composed,
          to,
          from: deps.mailPolicy.sender(market),
          marketId: market.marketId,
        });
      }
    }

    const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('activity-request-mail: the inbox unit failed');
    const output: SendActivityRequestResultMailOutput = !marked.value.handled
      ? { code: 'activity-request-mail.already-handled' }
      : skipped !== null
        ? { code: 'activity-request-mail.skipped', reason: skipped }
        : { code: 'activity-request-mail.sent' };
    // Ids and codes only: never an address or a reason.
    logger.log({
      msg: `sellers.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      requestId: input.requestId,
      sellerId: input.sellerId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }

  /** The activities' names; a refused or failed read throws, so the delivery is retried. */
  async #names(
    context: CallContext,
    now: StoredActivityAssignment | null,
  ): Promise<{ readonly main: string | null; readonly others: readonly string[] }> {
    if (now === null || now.mainActivityId === null) return { main: null, others: [] };
    const ids: Id<'BusinessActivity'>[] = [now.mainActivityId, ...now.extraActivityIds];
    const labels = await this.deps.activityLabels.labelsOf(context, ids);
    if (!labels.ok) throw new Error('activity-request-mail: activity names are unavailable');
    const name = (id: Id<'BusinessActivity'>) => labels.value.get(id)?.name ?? 'an activity';
    return { main: name(now.mainActivityId), others: now.extraActivityIds.map(name) };
  }
}
