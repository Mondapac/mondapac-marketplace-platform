import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { unconfirmedBefore } from '../../domain/area-waiting';
import type { SellerMailPolicy } from '../ports/ai-access-notice.ports';
import type {
  AreaWaitingPolicy,
  AreaWaitingSecrets,
  AreaWaitingStore,
} from '../ports/area-waiting';
import { areaWaitingConfirmMail } from '../seller-mails';

export interface SendAreaWaitingConfirmationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly waiting: AreaWaitingStore;
  readonly waitingSecrets: AreaWaitingSecrets;
  readonly waitingPolicy: AreaWaitingPolicy;
  readonly transport: MailTransport;
  readonly mailTexts: MailTextsReader;
  readonly mailPolicy: SellerMailPolicy;
  readonly clock: Clock;
}

const logger = new Logger('SellersAreaWaitingConfirmation');

/**
 * `sellers.send-area-waiting-confirmation`: mails the link that confirms an address of the waiting list.
 * Rule `system`, from its own subscription to `sellers.area-waiting-requested.v1`. An entry that is gone,
 * confirmed or over gets no mail. The send is outside any unit, then `runOnce` marks the delivery; a
 * crash in between sends it again. The address and the link never reach a log line.
 */
export class SendAreaWaitingConfirmation extends UseCase<
  { readonly delivery: EventDelivery; readonly entryId: string },
  { readonly sent: boolean },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-area-waiting-confirmation',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendAreaWaitingConfirmationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: { readonly delivery: EventDelivery; readonly entryId: string },
  ): Promise<Result<{ readonly sent: boolean }, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const sent = await this.#send(context, input.entryId);
    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('area-waiting-confirmation: the inbox unit failed');
    logger.log({
      msg: 'sellers.area-waiting-confirmation',
      sent,
      entryId: input.entryId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok({ sent });
  }

  async #send({ market }: CallContext, entryId: string): Promise<boolean> {
    const { deps } = this;
    const id = parseId<'AreaWaitingEntry'>(entryId);
    if (!id.ok) throw new Error('area-waiting-confirmation: the event holds a bad id');
    const pages = deps.waitingPolicy.pagesOf(market);
    if (pages === null) return false;
    const over = unconfirmedBefore(deps.clock.now());
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        const entry = await deps.waiting.find(market, id.value);
        if (
          entry === null ||
          entry.confirmedAt !== null ||
          entry.createdAt.epochMilliseconds <= over.epochMilliseconds
        ) {
          return ok(null);
        }
        const to = await deps.waiting.emailOf(market, id.value);
        return ok(to === null ? null : { to, postcode: entry.postcode });
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('area-waiting-confirmation: the read unit failed');
    if (read.value === null) return false;
    const { to, postcode } = read.value;
    const link = `${pages.listPage}#${deps.waitingSecrets.tokenOf(market, id.value)}`;
    await deps.transport.send({
      ...areaWaitingConfirmMail({ postcode, link }, await deps.mailTexts.inForce(market)),
      to,
      from: deps.mailPolicy.sender(market),
      marketId: market.marketId,
    });
    return true;
  }
}
