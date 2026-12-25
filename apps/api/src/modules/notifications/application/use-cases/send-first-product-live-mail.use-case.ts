import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { firstProductLiveMail } from '../../domain/seller-first-days-mail';
import {
  ownerAddress,
  sellingNow,
  sendTo,
  type SellerFirstDaysDependencies,
} from '../seller-first-days-flow';

/** One delivery of `catalog.offer-published.v1`: ids only. */
export interface SendFirstProductLiveMailInput {
  readonly delivery: EventDelivery;
  readonly offerId: string;
  readonly sellerId: string;
}

export type FirstProductLiveSkipped =
  /** Approved before these mails existed, or its mail belongs to an earlier product. */
  'not-first' | 'link.unconfigured' | 'seller.not-selling' | 'recipient.none';

export type SendFirstProductLiveMailOutput =
  | { readonly code: 'first-product-live-mail.sent' }
  | { readonly code: 'first-product-live-mail.skipped'; readonly reason: FirstProductLiveSkipped }
  | { readonly code: 'first-product-live-mail.already-handled' };

/**
 * `notifications.send-first-product-live-mail` (seller sign-up PR 3.4; rule `system`): tells the
 * Seller Owner, once, that the first product is on sale. The mail is taken for one event before the
 * send: a retry of that event sends again (at least once), and any other product, also one
 * published at the same moment, sends nothing. The send is outside any unit, then `runOnce` marks
 * the delivery. No log line holds the address or the product's name.
 */
export class SendFirstProductLiveMail extends UseCase<
  SendFirstProductLiveMailInput,
  SendFirstProductLiveMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-first-product-live-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendFirstProductLiveMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerFirstDaysDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendFirstProductLiveMailInput,
  ): Promise<Result<SendFirstProductLiveMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const skipped = await this.#send(context, input);
    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('first-product-live-mail: the inbox unit failed');
    const output: SendFirstProductLiveMailOutput = !marked.value.handled
      ? { code: 'first-product-live-mail.already-handled' }
      : skipped === null
        ? { code: 'first-product-live-mail.sent' }
        : { code: 'first-product-live-mail.skipped', reason: skipped };
    // Every later product of every seller ends here too: that is no news.
    if (skipped !== 'not-first') {
      this.#logger.log({
        msg: `notifications.${output.code}`,
        ...('reason' in output ? { reason: output.reason } : {}),
        sellerId: input.sellerId,
        offerId: input.offerId,
        eventId: input.delivery.eventId,
        attempt: input.delivery.attempt,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
    }
    return ok(output);
  }

  /** Sends the mail, or answers why there is none to send. */
  async #send(
    context: CallContext,
    input: SendFirstProductLiveMailInput,
  ): Promise<FirstProductLiveSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const { eventId } = input.delivery;
    const sellerId = parseId<'Seller'>(input.sellerId);
    const offerId = parseId<'Offer'>(input.offerId);
    if (!sellerId.ok || !offerId.ok) {
      throw new Error('first-product-live-mail: the event holds a bad id');
    }
    const open = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.firstDays.firstLiveOpenFor(market, sellerId.value, eventId)),
      { readOnly: true },
    );
    if (!open.ok) throw new Error('first-product-live-mail: the read unit failed');
    if (!open.value) return 'not-first';

    const panelUrl = deps.policy.sellerSignInPage(market);
    if (panelUrl === null) return 'link.unconfigured';
    if (!(await sellingNow(deps, context, [sellerId.value])).has(sellerId.value)) {
      return 'seller.not-selling';
    }
    const to = await ownerAddress(deps, context, sellerId.value);
    if (to === null) return 'recipient.none';
    // The name is a nicety: without it the mail leaves its line out.
    const names = await deps.catalog.offerNames(
      context,
      [offerId.value],
      deps.policy.defaultLocale(market),
    );
    const taken = await deps.unitOfWork.run(market, async () =>
      ok(await deps.firstDays.takeFirstLive(market, sellerId.value, eventId, deps.clock.now())),
    );
    if (!taken.ok) throw new Error('first-product-live-mail: the take failed');
    if (!taken.value) return 'not-first';
    await sendTo(
      deps,
      context,
      to,
      firstProductLiveMail({
        productName: names.ok ? (names.value.get(offerId.value) ?? null) : null,
        panelUrl,
        locale: deps.policy.formatLocale(market),
      }),
    );
    return null;
  }
}
