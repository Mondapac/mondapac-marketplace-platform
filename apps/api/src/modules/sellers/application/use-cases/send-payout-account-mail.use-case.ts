import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { MailSendError, type MailTransport } from '../../../../platform/mail/mail-transport';
import type { MailTextsReader } from '../../../../platform/mail/texts/mail-texts-in-force';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  isPastDue,
  reviewMayHold,
  type PayoutAccountNotice,
} from '../../domain/payout-account-case';
import type { SellerMailPolicy, SellerOwnerContact } from '../ports/ai-access-notice.ports';
import type {
  PayoutAccountCaseRepository,
  PayoutAccountFactsReader,
  PayoutAccountPolicy,
} from '../ports/payout-account-cases';
import { payoutAccountMail, type PayoutAccountMailState } from '../seller-mails';

export interface SendPayoutAccountMailDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payoutAccountCases: Pick<PayoutAccountCaseRepository, 'openOf' | 'told'>;
  readonly payoutAccountFacts: PayoutAccountFactsReader;
  readonly payoutAccountPolicy: PayoutAccountPolicy;
  readonly contacts: SellerOwnerContact;
  readonly mailTexts: MailTextsReader;
  readonly transport: MailTransport;
  readonly mailPolicy: SellerMailPolicy;
  readonly clock: Clock;
}

export interface SendPayoutAccountMailInput {
  readonly delivery: EventDelivery;
  readonly caseId: string;
  readonly sellerId: string;
  readonly notice: PayoutAccountNotice;
}

/** Why there was nothing to send. */
export type PayoutAccountMailSkipped =
  | 'case.not-open'
  | 'account.not-missing'
  | 'notice.out-of-date'
  | 'recipient.none'
  | 'recipient.blocked';

export type SendPayoutAccountMailOutput =
  | { readonly code: 'payout-account-mail.sent' }
  | { readonly code: 'payout-account-mail.already-handled' }
  | {
      readonly code: 'payout-account-mail.skipped';
      readonly reason: PayoutAccountMailSkipped;
    };

const logger = new Logger('SendPayoutAccountMail');

/**
 * `sellers.send-payout-account-mail` (lawyer's answer 8): tells the owner that the payout account is
 * missing, that its day comes near, that new sales have stopped, or that a person reviews the case.
 * What it says is worked out from the case, the rule and the account as they are now, never from the
 * event: nobody reads that its sales stop when they do not, and nobody is written to who has finished
 * meanwhile. The mail names no amount and no bank or Stripe detail. It is sent before the delivery is
 * marked, so a failure is retried and, rarely, a mail goes out twice. The first mail is stamped on the
 * case: without that stamp new sales never stop. An address that refuses mail was not told.
 */
export class SendPayoutAccountMail extends UseCase<
  SendPayoutAccountMailInput,
  SendPayoutAccountMailOutput,
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'sellers.send-payout-account-mail',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: SendPayoutAccountMailDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: SendPayoutAccountMailInput,
  ): Promise<Result<SendPayoutAccountMailOutput, { readonly code: 'access.denied' }>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const skipped = await this.#send(context, input);
    const marked = await this.deps.unitOfWork.runOnce(market, input.delivery, async () => {
      if (skipped === null && input.notice === 'asked') {
        const open = {
          id: input.caseId as Id<'SellerPayoutAccountCase'>,
          sellerId: input.sellerId as Id<'Seller'>,
        };
        await this.deps.payoutAccountCases.told(market, open, this.deps.clock.now());
      }
      return ok(undefined);
    });
    if (!marked.ok) throw new Error('payout-account-mail: the inbox unit failed');
    const output: SendPayoutAccountMailOutput = !marked.value.handled
      ? { code: 'payout-account-mail.already-handled' }
      : skipped !== null
        ? { code: 'payout-account-mail.skipped', reason: skipped }
        : { code: 'payout-account-mail.sent' };
    logger.log({
      msg: `sellers.${output.code}`,
      ...('reason' in output ? { reason: output.reason } : {}),
      notice: input.notice,
      sellerId: input.sellerId,
      caseId: input.caseId,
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
    input: SendPayoutAccountMailInput,
  ): Promise<PayoutAccountMailSkipped | null> {
    const { deps } = this;
    const { market } = context;
    const parsed = parseId<'Seller'>(input.sellerId);
    if (!parsed.ok) throw new Error('payout-account-mail: the event holds a bad id');
    const sellerId = parsed.value;
    const { whenMissing } = await deps.payoutAccountPolicy.rule(context);
    if (whenMissing === 'nothing') return 'case.not-open';
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.payoutAccountCases.openOf(market, [sellerId])),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('payout-account-mail: the read unit failed');
    const open = read.value.get(sellerId);
    if (open?.id !== input.caseId) return 'case.not-open';
    // Finished, or sent to Stripe, a moment ago: the job sees it at its next run.
    const account = (await deps.payoutAccountFacts.factsOf(context, [sellerId])).get(sellerId);
    if (account === undefined) throw new Error('payout-account-mail: the account is not read');
    if (account.standing !== 'missing') return 'account.not-missing';

    const stops = open.stops && whenMissing === 'stop-sales';
    const state = stateOf(input.notice, stops, isPastDue(open, deps.clock.now()));
    // From day 90 after the first paid order no review holds payouts, so no mail says so.
    if (
      state === null ||
      (state === 'review' &&
        (account.firstPaidAt === null ||
          !reviewMayHold(account.firstPaidAt, open.timeZone, deps.clock.now())))
    ) {
      return 'notice.out-of-date';
    }
    const to = await deps.contacts.emailOf(context, sellerId);
    if (to === null) return 'recipient.none';
    const composed = payoutAccountMail(
      {
        state,
        // The last day itself: `dueAt` is the first moment after it.
        lastDay: deps.mailPolicy.day(
          market,
          open.dueAt.subtract({ milliseconds: 1 }),
          open.timeZone,
        ),
        signInPage: deps.mailPolicy.signInPage(market),
      },
      await deps.mailTexts.inForce(market),
    );
    try {
      await deps.transport.send({
        ...composed,
        to,
        from: deps.mailPolicy.sender(market),
        marketId: market.marketId,
        whenBlocked: 'fail',
      });
    } catch (error) {
      if (error instanceof MailSendError && error.code === 'mail.recipient-blocked') {
        return 'recipient.blocked';
      }
      throw error;
    }
    return null;
  }
}

/** Which text is true now; null: the notice came too late, or the rule became milder. */
function stateOf(
  notice: PayoutAccountNotice,
  stops: boolean,
  pastDue: boolean,
): PayoutAccountMailState | null {
  if (notice === 'stopped' || notice === 'review') return stops && pastDue ? notice : null;
  if (pastDue) return null;
  return stops ? `${notice}-stops` : notice;
}
