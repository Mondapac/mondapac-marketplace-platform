import { createHash } from 'node:crypto';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { MailSendError } from '../../../platform/mail/mail-transport';
import type { TypedMailId } from '../../../platform/mail/texts/mail-registry';
import type { CustomerGroupAudienceFacade, CustomersReadFacade } from '../../customers';
import type { PromotionsMessagesFacade } from '../../promotions';
import {
  COUPON_ENDING_FROM_HOURS,
  COUPON_ENDING_TO_HOURS,
  isBlocked,
  mailInstant,
  mailPercent,
  nextTake,
  WELCOME_FROM_HOURS,
  WELCOME_TO_HOURS,
  WIN_BACK_FROM_HOURS,
  WIN_BACK_TO_HOURS,
  type AutomaticMail,
} from '../domain/automatic-mail';
import { mailAmount } from '../domain/order-mail';
import { buyerLanguage } from './buyer-texts';
import {
  sendMarketingMail,
  type MarketingDependencies,
  type MarketingMailOutcome,
} from './marketing-mail-flow';
import { marketingMailHold } from './marketing-mail-limits-flow';
import type { AutomaticMailKey, AutomaticMailRepository } from './ports/automatic-mail.repository';
import type { AutomaticMailSettings } from './ports/notifications-policy';
import { messageOf, renderMail } from './typed-mail';

// One automatic email to one customer (marketing plan PR 5.4): who may be due, whether the moment is
// really there, the row that makes it go out once, and the send through the one rule of every
// marketing mail. What cannot be told is no mail: nothing here guesses.

export interface AutomaticMailDependencies extends MarketingDependencies {
  readonly customers: Pick<CustomersReadFacade, 'lastOrderAt'>;
  readonly audience: Pick<CustomerGroupAudienceFacade, 'customersLastOrderedIn'>;
  readonly promotions: PromotionsMessagesFacade;
  readonly mails: AutomaticMailRepository;
}

/** A read the run cannot go on without failed; the message is a code, never data. */
export class AutomaticMailReadError extends Error {
  override readonly name = 'AutomaticMailReadError';
}

type Accounts = {
  readonly accountIds: readonly Id<'Account'>[];
  readonly nextAfter: Id<'Account'> | null;
};

/** One page of the customers for whom the message may be due; {@link momentOf} decides. */
export async function candidatesOf(
  deps: AutomaticMailDependencies,
  context: CallContext,
  message: AutomaticMail,
  page: {
    readonly now: Temporal.Instant;
    readonly after: Id<'Account'> | null;
    readonly limit: number;
  },
): Promise<Accounts> {
  const { now, after, limit } = page;
  if (message === 'welcome') {
    const read = await deps.legal.newMarketingEmailAgreements(context, {
      kind: 'offers',
      from: now.subtract({ hours: WELCOME_TO_HOURS }),
      to: now.subtract({ hours: WELCOME_FROM_HOURS }),
      after,
      limit,
    });
    if (!read.ok) throw new AutomaticMailReadError('agreements');
    return read.value;
  }
  if (message === 'coupon-ending') {
    const read = await deps.promotions.endingCouponOwners(context, {
      ...endingWindow(now),
      after,
      limit,
    });
    if (!read.ok) throw new AutomaticMailReadError('coupon-owners');
    return read.value;
  }
  const read = await deps.audience.customersLastOrderedIn(context, {
    from: now.subtract({ hours: WIN_BACK_TO_HOURS }),
    to: now.subtract({ hours: WIN_BACK_FROM_HOURS }),
    after,
    limit,
  });
  if (!read.ok) throw new AutomaticMailReadError('last-orders');
  return {
    accountIds: read.value.customers.map((customer) => customer.accountId),
    nextAfter: read.value.nextAfter,
  };
}

const endingWindow = (now: Temporal.Instant) => ({
  from: now.add({ hours: COUPON_ENDING_FROM_HOURS }),
  to: now.add({ hours: COUPON_ENDING_TO_HOURS }),
});

/** Why a customer gets the message now: what it is for, and what its text says. */
interface Moment {
  /** The one thing the message is sent for once. */
  readonly occasion: string;
  readonly mail: TypedMailId;
  readonly values: Readonly<Record<string, string>>;
}

/** The moment of the message for this customer, read now; null when there is none. */
async function momentOf(
  deps: AutomaticMailDependencies,
  context: CallContext,
  settings: AutomaticMailSettings,
  message: AutomaticMail,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<Moment | null> {
  const { market } = context;
  const locale = deps.policy.formatLocale(market);
  if (message === 'coupon-ending') {
    const read = await deps.promotions.endingCoupons(context, { ...endingWindow(now), accountId });
    if (!read.ok) throw new AutomaticMailReadError('coupons');
    const { count, firstEndsAt } = read.value;
    if (count === 0 || firstEndsAt === null) return null;
    return {
      occasion: firstEndsAt.toString(),
      mail: count === 1 ? 'notifications.coupon-ending' : 'notifications.coupons-ending',
      values: {
        rewardsUrl: settings.rewardsPage,
        endsAt: mailInstant(firstEndsAt, locale, deps.policy.marketTimezone(market)),
        count: String(count),
      },
    };
  }
  // A customer whose orders are not known gets neither of the other two.
  const orders = await deps.customers.lastOrderAt(context, accountId);
  if (!orders.ok) return null;
  const { lastOrderAt } = orders.value;
  if (message === 'win-back') {
    if (lastOrderAt === null) return null;
    const hours = (now.epochMilliseconds - lastOrderAt.epochMilliseconds) / 3_600_000;
    if (hours <= WIN_BACK_FROM_HOURS || hours > WIN_BACK_TO_HOURS) return null;
    return {
      occasion: lastOrderAt.toString(),
      mail: 'notifications.win-back',
      values: { shopUrl: settings.shopPage },
    };
  }
  if (lastOrderAt !== null) return null;
  const read = await deps.promotions.firstOrderOffer(context, accountId);
  // The welcome promises nothing when the discount cannot be read.
  const offer = read.ok ? read.value : null;
  if (offer === null) {
    return {
      occasion: 'first',
      mail: 'notifications.welcome',
      values: { shopUrl: settings.shopPage },
    };
  }
  const { reward, cap, minSpend } = offer;
  return {
    occasion: 'first',
    mail: 'notifications.welcome-offer',
    values: {
      shopUrl: settings.shopPage,
      discount:
        reward.kind === 'fixed' ? mailAmount(reward.amount, locale) : mailPercent(reward.bps),
      // The mail leaves out the row of a limit the offer does not have.
      ...(minSpend === null ? {} : { minimum: mailAmount(minSpend, locale) }),
      ...(cap === null ? {} : { cap: mailAmount(cap, locale) }),
    },
  };
}

/** Which of the customers have a row that keeps the message back: dropped before anything is read of them. */
export async function withoutBlocked(
  deps: AutomaticMailDependencies,
  { market }: CallContext,
  message: AutomaticMail,
  accountIds: readonly Id<'Account'>[],
  now: Temporal.Instant,
): Promise<readonly Id<'Account'>[]> {
  if (accountIds.length === 0) return [];
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.mails.keptOf(market, message, accountIds)),
    { readOnly: true },
  );
  if (!read.ok) throw new AutomaticMailReadError('kept');
  return accountIds.filter((accountId) => !isBlocked(read.value.get(accountId) ?? [], now));
}

/**
 * Takes the message for its occasion, before the send. The rows of the customer are read and the row
 * is written in one serializable unit, so two runs at once never both take one, nor two occasions
 * within three days.
 */
async function take(
  deps: AutomaticMailDependencies,
  { market }: CallContext,
  key: AutomaticMailKey,
  state: 'taken' | 'held-out',
  now: Temporal.Instant,
): Promise<boolean> {
  const taken = await deps.unitOfWork.run(
    market,
    async () => {
      const kept = await deps.mails.keptOf(market, key.message, [key.accountId]);
      const next = nextTake(kept.get(key.accountId) ?? [], key.occasion, now);
      if (next === null) return ok(false);
      return ok(
        next === 'insert'
          ? await deps.mails.insert(market, key, state, now)
          : await deps.mails.retry(market, key, now),
      );
    },
    { isolation: 'serializable' },
  );
  if (!taken.ok) throw new AutomaticMailReadError('take');
  return taken.value;
}

/** What became of one customer in a run. `skipped`: nothing was due, or nothing is due any more. */
export type AutomaticMailResult =
  'sent' | 'held-out' | 'weekly-limit' | 'no-consent' | 'no-address' | 'failed' | 'skipped';

/** A result, and whether the run must end after it: a hold of all mail, or a send that failed. */
export interface AutomaticMailStep {
  readonly result: AutomaticMailResult;
  readonly stop: { readonly held: MarketingMailOutcome } | { readonly failed: string } | null;
}

const step = (
  result: AutomaticMailResult,
  stop: AutomaticMailStep['stop'] = null,
): AutomaticMailStep => ({ result, stop });

/**
 * Whether the customer is in the share that gets nothing, to compare with later: by a hash of the
 * message and the account, so it is the same customers in every run.
 */
export function isHeldOut(message: AutomaticMail, accountId: string, holdOutBps: number): boolean {
  const hash = createHash('sha256').update(`${message}:${accountId}`).digest();
  return hash.readUInt32BE(0) % 10_000 < holdOutBps;
}

/** Sends the message to one customer if its moment is there. No address or id leaves in an error. */
export async function sendAutomaticMail(
  deps: AutomaticMailDependencies,
  context: CallContext,
  settings: AutomaticMailSettings,
  message: AutomaticMail,
  accountId: Id<'Account'>,
  now: Temporal.Instant,
): Promise<AutomaticMailStep> {
  const { market } = context;
  const consent = await deps.legal.marketingEmailConsentOf(context, accountId, 'offers');
  if (!consent.ok) throw new AutomaticMailReadError('consent');
  if (!consent.value.granted) return step('skipped');
  const due = await momentOf(deps, context, settings, message, accountId, now);
  if (due === null) return step('skipped');
  const held = await marketingMailHold(deps, context);
  if (held !== null) return step('skipped', { held });

  const key: AutomaticMailKey = { message, accountId, occasion: due.occasion };
  // Nobody is held out of a test.
  if (settings.mode === 'live' && isHeldOut(message, accountId, settings.holdOutBps)) {
    return step((await take(deps, context, key, 'held-out', now)) ? 'held-out' : 'skipped');
  }
  if (!(await take(deps, context, key, 'taken', now))) return step('skipped');

  const write = async (state: Parameters<AutomaticMailRepository['settle']>[2] | null) => {
    await deps.unitOfWork.run(market, async () => {
      if (state === null) await deps.mails.release(market, key);
      else await deps.mails.settle(market, key, state);
      return ok(undefined);
    });
  };

  // The row is ours: look again, for an order, a used coupon or a switch-off since the first look.
  let moment: Moment | null;
  try {
    moment = (await isSwitchedOn(deps, context, message))
      ? await momentOf(deps, context, settings, message, accountId, now)
      : null;
  } catch (error) {
    await write(null);
    throw error;
  }
  if (moment === null || moment.occasion !== due.occasion) {
    await write(null);
    return step('skipped');
  }

  let outcome: MarketingMailOutcome;
  let handedOver = false;
  const transport: AutomaticMailDependencies['transport'] = {
    send: (mail) => {
      handedOver = true;
      return deps.transport.send(mail);
    },
  };
  try {
    const chosen = await buyerLanguage(deps, context, accountId);
    const mail = renderMail(
      moment.mail,
      moment.values,
      chosen?.messages,
      await deps.mailTexts.inForce(market),
    );
    outcome = await sendMarketingMail({ ...deps, transport }, context, {
      accountId,
      kind: 'offers',
      topic: 'offers',
      // One language for the whole mail: its footer is translated only when the mail is.
      translated: mail.translated ? chosen?.messages : undefined,
      ...messageOf(mail, chosen),
    });
  } catch (error) {
    if (!(error instanceof MailSendError)) {
      // A failed read before the mail reached the provider: it surely did not leave.
      if (!handedOver) await write(null);
      throw error;
    }
    switch (error.code) {
      case 'mail.transport-refused':
        await write('failed');
        return step('failed');
      case 'mail.transport-timeout':
        // It may have left: the row stays `taken`, so it is never sent twice.
        return step('failed', { failed: error.code });
      default:
        await write(null);
        return step('skipped', { failed: error.code });
    }
  }
  switch (outcome) {
    case 'sent':
    case 'no-consent':
    case 'no-address':
    case 'weekly-limit':
      await write(outcome);
      return step(outcome);
    default:
      // Nothing can be sent to anybody now: the moment stays due.
      await write(null);
      return step('skipped', { held: outcome });
  }
}

/** Whether an admin has the message switched on now. */
async function isSwitchedOn(
  deps: AutomaticMailDependencies,
  context: CallContext,
  message: AutomaticMail,
): Promise<boolean> {
  return (await switchedOnOf(deps, context)).has(message);
}

/** The messages an admin has switched on now. */
export async function switchedOnOf(
  deps: Pick<AutomaticMailDependencies, 'unitOfWork' | 'mails'>,
  { market }: CallContext,
): Promise<ReadonlySet<AutomaticMail>> {
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.mails.switchedOn(market)),
    { readOnly: true },
  );
  if (!read.ok) throw new AutomaticMailReadError('switches');
  return read.value;
}
