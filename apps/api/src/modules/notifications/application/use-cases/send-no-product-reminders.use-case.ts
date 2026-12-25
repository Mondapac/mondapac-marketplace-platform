import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { noProductYetMail } from '../../domain/seller-first-days-mail';
import type { ApprovedSeller } from '../ports/seller-first-days.repository';
import {
  ownerAddress,
  sellingNow,
  sendTo,
  supportAddress,
  type SellerFirstDaysDependencies,
} from '../seller-first-days-flow';

const DAY_HOURS = 24;
/** The reminder goes out this many days after the approval; one that is a week late is not sent. */
export const NO_PRODUCT_REMINDER_FROM_DAYS = 7;
export const NO_PRODUCT_REMINDER_TO_DAYS = 14;
/** Sellers read per page (the may-sell contract takes 100), and pages per run. */
export const NO_PRODUCT_PAGE_SIZE = 100;
export const MAX_NO_PRODUCT_PAGES = 10;
/** A seller's row leaves this many days after its approval. */
export const SELLER_FIRST_DAYS_RETENTION_DAYS = 365;
/** Rows deleted per run; the next run continues. */
export const SELLER_FIRST_DAYS_PURGE_BATCH = 1000;

/** What became of the sellers that were due in one run. */
export interface NoProductOutcomes {
  readonly sent: number;
  /** Has a product or an Offer, a draft included: the reminder is over. */
  readonly 'has-product': number;
  /** May not sell now (suspended): asked again while it is due. */
  readonly 'not-selling': number;
  readonly 'no-address': number;
}

export interface SendNoProductRemindersOutput {
  readonly outcomes: NoProductOutcomes;
  readonly purged: number;
}

export type SendNoProductRemindersFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'notifications.no-product-reminders-failed' };

/**
 * `notifications.send-no-product-reminders` (seller sign-up PR 3.4; rule `system`, run by the job
 * `notifications.seller-first-days` for each hosted Market): one mail to the Owner of a seller that
 * was approved 7 days ago and has no product and no Offer, not even a draft. The reminder is taken
 * before the send, so it goes out at most once also when two runs overlap, and a failed send is not
 * repeated. The first failure ends the run, so a fault that hits everyone uses up one reminder at
 * most. Safe to run twice and concurrently.
 */
export class SendNoProductReminders extends UseCase<
  Record<string, never>,
  SendNoProductRemindersOutput,
  SendNoProductRemindersFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-no-product-reminders',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendNoProductReminders');

  constructor(
    gate: UseCaseGate,
    private readonly deps: SellerFirstDaysDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendNoProductRemindersOutput, SendNoProductRemindersFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const outcomes = { sent: 0, 'has-product': 0, 'not-selling': 0, 'no-address': 0 };
    let failed = false;
    try {
      await this.#remind(context, outcomes);
    } catch (error) {
      failed = true;
      this.#warn(context, 'send', error);
    }
    let purged = 0;
    try {
      purged = await this.#purge(context);
    } catch (error) {
      failed = true;
      this.#warn(context, 'purge', error);
    }
    return failed
      ? err({ code: 'notifications.no-product-reminders-failed' })
      : ok({ outcomes, purged });
  }

  async #remind(
    context: CallContext,
    outcomes: { -readonly [K in keyof NoProductOutcomes]: number },
  ): Promise<void> {
    const { deps } = this;
    const { market } = context;
    const panelUrl = deps.policy.sellerSignInPage(market);
    if (panelUrl === null) return;
    const now = deps.clock.now();
    const daysAgo = (days: number) => now.subtract({ hours: days * DAY_HOURS });
    let support: string | null | undefined;
    let after: ApprovedSeller | null = null;
    for (let page = 0; page < MAX_NO_PRODUCT_PAGES; page += 1) {
      const due = await deps.unitOfWork.run(
        market,
        async () =>
          ok(
            await deps.firstDays.dueReminders(market, {
              approvedFrom: daysAgo(NO_PRODUCT_REMINDER_TO_DAYS),
              approvedTo: daysAgo(NO_PRODUCT_REMINDER_FROM_DAYS),
              after,
              limit: NO_PRODUCT_PAGE_SIZE,
            }),
          ),
        { readOnly: true },
      );
      if (!due.ok) throw new Error('the read unit failed');
      if (due.value.length === 0) return;
      const sellerIds = due.value.map((seller) => seller.sellerId);
      const selling = await sellingNow(deps, context, sellerIds);
      const started = await deps.catalog.sellersWithProducts(context, sellerIds);
      if (!started.ok) throw new Error(`catalog: ${started.error.code}`);
      for (const sellerId of sellerIds) {
        const hasProduct = started.value.has(sellerId);
        if (!hasProduct && !selling.has(sellerId)) {
          outcomes['not-selling'] += 1;
          continue;
        }
        const to = hasProduct ? null : await ownerAddress(deps, context, sellerId);
        if (!hasProduct && to !== null && support === undefined) {
          support = await supportAddress(deps, context);
        }
        const taken = await deps.unitOfWork.run(market, async () =>
          ok(await deps.firstDays.takeReminder(market, sellerId, now)),
        );
        if (!taken.ok) throw new Error('the take failed');
        if (!taken.value) continue;
        if (hasProduct) {
          outcomes['has-product'] += 1;
        } else if (to === null) {
          outcomes['no-address'] += 1;
        } else {
          await sendTo(
            deps,
            context,
            to,
            noProductYetMail({
              panelUrl,
              supportEmail: support ?? null,
              locale: deps.policy.formatLocale(market),
            }),
          );
          outcomes.sent += 1;
        }
      }
      if (due.value.length < NO_PRODUCT_PAGE_SIZE) return;
      after = due.value.at(-1)!;
    }
  }

  async #purge(context: CallContext): Promise<number> {
    const { deps } = this;
    const cutoff = deps.clock
      .now()
      .subtract({ hours: SELLER_FIRST_DAYS_RETENTION_DAYS * DAY_HOURS });
    const done = await deps.unitOfWork.run(context.market, async () =>
      ok(
        await deps.firstDays.purgeApprovedBefore(
          context.market,
          cutoff,
          SELLER_FIRST_DAYS_PURGE_BATCH,
        ),
      ),
    );
    if (!done.ok) throw new Error('the purge unit failed');
    return done.value;
  }

  /** The error's class only: its message may carry an address. */
  #warn(context: CallContext, step: 'send' | 'purge', error: unknown): void {
    this.#logger.warn({
      msg: 'notifications.no-product-reminders.failed',
      step,
      cause: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
