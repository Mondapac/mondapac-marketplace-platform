import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ownerAddress, sendTo, type SellerFirstDaysDependencies } from '../seller-first-days-flow';
import { payoutAccountChangedMail } from '../seller-mails';

/** One delivery of `payments.payout-account-changed.v1`: ids only. */
export interface SendPayoutAccountChangedMailInput {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
}

export interface SendPayoutAccountChangedMailOutput {
  readonly code:
    | 'payout-account-changed-mail.sent'
    /** The seller has no owner account any more. */
    | 'payout-account-changed-mail.no-recipient'
    | 'payout-account-changed-mail.already-handled';
}

/**
 * `notifications.send-payout-account-changed-mail` (condition HP-2; rule `system`): tells the Seller Owner,
 * at the sign-in address that identity holds, that the payout account changed or was closed. Every seller
 * gets it, a suspended one too, and no setting switches it off. It holds no bank detail and says not what
 * changed; its one link is the sign-in page of Market config. A Market without that page fails the
 * delivery, which ends in an alert: this mail is never left out in silence. The send is outside any unit,
 * then `runOnce` marks the delivery: mail is at least once. No log line holds the address.
 */
export class SendPayoutAccountChangedMail extends UseCase<
  SendPayoutAccountChangedMailInput,
  SendPayoutAccountChangedMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-payout-account-changed-mail',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendPayoutAccountChangedMail');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerFirstDaysDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendPayoutAccountChangedMailInput,
  ): Promise<Result<SendPayoutAccountChangedMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { deps } = this;
    const { market } = context;
    const sellerId = parseId<'Seller'>(input.sellerId);
    if (!sellerId.ok) throw new Error('payout-account-changed-mail: the event holds a bad id');
    const panelUrl = deps.policy.sellerSignInPage(market);
    if (panelUrl === null) throw new Error('payout-account-changed-mail: no sign-in page is set');
    const to = await ownerAddress(deps, context, sellerId.value);
    if (to !== null) {
      await sendTo(
        deps,
        context,
        to,
        payoutAccountChangedMail({ panelUrl }, await deps.mailTexts.inForce(market)),
      );
    }
    const marked = await deps.unitOfWork.runOnce(market, input.delivery, () =>
      Promise.resolve(ok(undefined)),
    );
    if (!marked.ok) throw new Error('payout-account-changed-mail: the inbox unit failed');
    const output: SendPayoutAccountChangedMailOutput = {
      code: !marked.value.handled
        ? 'payout-account-changed-mail.already-handled'
        : to === null
          ? 'payout-account-changed-mail.no-recipient'
          : 'payout-account-changed-mail.sent',
    };
    this.#logger[to === null ? 'warn' : 'log']({
      msg: `notifications.${output.code}`,
      sellerId: input.sellerId,
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
