import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ownerAddress, sendTo, type SellerFirstDaysDependencies } from '../seller-first-days-flow';
import { payoutAccountReminderMail } from '../seller-mails';

/** One delivery of `payments.payout-account-reminder-requested.v1`: ids only. */
export interface SendPayoutAccountReminderMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
}

export type PayoutAccountReminderSkipped =
  'link.unconfigured' | 'seller.not-active' | 'recipient.none';

export type SendPayoutAccountReminderMailOutput =
  | { readonly code: 'payout-account-reminder-mail.sent' }
  | {
      readonly code: 'payout-account-reminder-mail.skipped';
      readonly reason: PayoutAccountReminderSkipped;
    }
  | { readonly code: 'payout-account-reminder-mail.already-handled' };

/**
 * `notifications.send-payout-account-reminder-mail` (accounting 2.2; rule `system`): tells the
 * Seller Owner, because an admin asked, that the payout account is not finished. Whether the seller
 * is still approved and who the Owner is are read now, not taken from the event. The mail names no
 * amount, no bank or Stripe detail, no missing document and no admin. The send is outside any unit,
 * then `runOnce` marks the delivery: mail is at least once. No log line holds the address.
 */
export class SendPayoutAccountReminderMail extends UseCase<
  SendPayoutAccountReminderMailInput,
  SendPayoutAccountReminderMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-payout-account-reminder-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendPayoutAccountReminderMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerFirstDaysDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendPayoutAccountReminderMailInput,
  ): Promise<Result<SendPayoutAccountReminderMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) throw new Error('payout-account-reminder-mail: the event holds a bad id');
    const skipped = await this.#send(context, sellerId.value);
    const marked = await this.deps.unitOfWork.runOnce(context.market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('payout-account-reminder-mail: the inbox unit failed');
    const output: SendPayoutAccountReminderMailOutput = !marked.value.handled
      ? { code: 'payout-account-reminder-mail.already-handled' }
      : skipped === null
        ? { code: 'payout-account-reminder-mail.sent' }
        : { code: 'payout-account-reminder-mail.skipped', reason: skipped };
    this.#logger.log({
      msg: `notifications.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      sellerId: input.sellerId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }

  /** Sends the mail, or answers why there is none to send. */
  async #send(
    context: CallContext,
    sellerId: Id<'Seller'>,
  ): Promise<PayoutAccountReminderSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const panelUrl = deps.policy.sellerSignInPage(market);
    if (panelUrl === null) return 'link.unconfigured';
    // Approved, not eligible to sell: a seller closed for buying may still be owed money.
    const standing = await deps.sellers.sellingEligibility(context, [sellerId], 'approved');
    if (!standing.ok) {
      throw new Error(`payout-account-reminder-mail: eligibility: ${standing.error.code}`);
    }
    if (standing.value.get(sellerId)?.approved !== true) return 'seller.not-active';
    const to = await ownerAddress(deps, context, sellerId);
    if (to === null) return 'recipient.none';
    await sendTo(
      deps,
      context,
      to,
      payoutAccountReminderMail({ panelUrl }, await deps.mailTexts.inForce(market)),
    );
    return null;
  }
}
