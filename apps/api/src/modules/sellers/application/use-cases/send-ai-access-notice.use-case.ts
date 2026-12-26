import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AiAccessSettingRepository } from '../ports/ai-access-setting.repository';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import { aiAccessEnabledMail } from '../seller-mails';

export interface SendAiAccessNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly aiAccessSetting: AiAccessSettingRepository;
  readonly contacts: SellerOwnerContact;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
}

/** One delivery of `sellers.ai-access-enabled.v1`: the seller id only; the switch is read now. */
export interface SendAiAccessNoticeInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
}

export type SendAiAccessNoticeOutput =
  | { readonly code: 'ai-access-notice.sent' }
  | {
      readonly code: 'ai-access-notice.skipped';
      readonly reason: 'switch.off-again' | 'recipient.none';
    }
  | { readonly code: 'ai-access-notice.already-handled' };

export type SendAiAccessNoticeFailure = { readonly code: 'access.denied' };

const logger = new Logger('SellersAiAccessNotice');

/**
 * `sellers.send-ai-access-notice` (Hassan L4): the mail that tells a seller's Owner that an admin
 * switched AI on. Rule `system`, from the subscription to `sellers.ai-access-enabled.v1`. As the
 * other mail handlers: a read-only unit checks the switch is still on (a switch turned off again
 * before the mail goes sends nothing), the address is read through `identity`, the mail is sent
 * outside any unit and `runOnce` marks the delivery; a crash in between sends it again (at least
 * once). The address never reaches a log line.
 */
export class SendAiAccessNotice extends UseCase<
  SendAiAccessNoticeInput,
  SendAiAccessNoticeOutput,
  SendAiAccessNoticeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-ai-access-notice',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendAiAccessNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendAiAccessNoticeInput,
  ): Promise<Result<SendAiAccessNoticeOutput, SendAiAccessNoticeFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const seller = parseId<'Seller'>(input.sellerId);
    if (!seller.ok) throw new Error('ai-access-notice: the event holds a bad id');

    const loaded = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.aiAccessSetting.read(market, seller.value)),
      { readOnly: true },
    );
    if (!loaded.ok) throw new Error('ai-access-notice: the read unit failed');

    let skipped: 'switch.off-again' | 'recipient.none' | null = null;
    if (loaded.value === null || !loaded.value.enabled) {
      skipped = 'switch.off-again';
    } else {
      const to = await deps.contacts.emailOf(context, seller.value);
      if (to === null) skipped = 'recipient.none';
      else {
        const composed = aiAccessEnabledMail(await deps.mailTexts.inForce(market));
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
    if (!marked.ok) throw new Error('ai-access-notice: the inbox unit failed');
    const output: SendAiAccessNoticeOutput = !marked.value.handled
      ? { code: 'ai-access-notice.already-handled' }
      : skipped !== null
        ? { code: 'ai-access-notice.skipped', reason: skipped }
        : { code: 'ai-access-notice.sent' };
    // Ids and codes only: never an address.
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
}
