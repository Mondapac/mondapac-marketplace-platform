import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id } from '@mondapac/shared-kernel';
import type { MailSenderIdentity } from '../../../platform/mail/layout/company-details';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  isQuietTime,
  withOneMore,
  withoutOne,
  type MarketingMailLimits,
} from '../domain/marketing-mail-limits';
import type { MarketingMailRules } from './ports/marketing-mail-rules';
import type { MarketingMailSlotRepository } from './ports/marketing-mail-slot.repository';
import type { NotificationsPolicy } from './ports/notifications-policy';

// The limits of every marketing mail (marketing plan PR 5.3): quiet hours, an identified sender
// and one or two mails a window for one customer, as the law and tax rule `marketing-mail` says
// (ADR-0076). `sendMarketingMail` checks all three for each mail; the
// jobs also ask `marketingMailHold` before they take a stage, so a held stage is not used up. The
// notifications of campaigns (campaign-push-flow.ts, PR 5.5) share the quiet hours and the
// slots: one of either kind counts as one.

export interface MarketingLimitDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly policy: NotificationsPolicy;
  readonly clock: Clock;
  readonly slots: MarketingMailSlotRepository;
  /** How many, in how many days, and the quiet hours. */
  readonly rules: MarketingMailRules;
  /** Whether Business details name the sender (legal name, number and postal address). */
  readonly sender: MailSenderIdentity;
}

/** Why the Market sends no marketing mail right now. */
export type MarketingMailHold = 'quiet-hours' | 'sender-unconfigured';

/** What the slots of a customer need, whatever carries the message. */
export type MarketingSlotDependencies = Pick<
  MarketingLimitDependencies,
  'unitOfWork' | 'clock' | 'slots'
>;

const logger = new Logger('MarketingMailLimits');
/** Tries to win a slot against other writers of the same customer before giving up. */
const MAX_SLOT_TRIES = 3;

/** Whether it is quiet in the Market at an instant; without limits it always is. */
export const isMarketingQuiet = (
  deps: Pick<MarketingLimitDependencies, 'policy'>,
  { market }: CallContext,
  limits: MarketingMailLimits | null,
  at: Temporal.Instant,
): boolean => limits === null || isQuietTime(at, deps.policy.marketTimezone(market), limits.quiet);

/** What holds all marketing mail of the Market back now; null when it may go. */
export async function marketingMailHold(
  deps: Pick<MarketingLimitDependencies, 'policy' | 'clock' | 'rules' | 'sender'>,
  context: CallContext,
): Promise<MarketingMailHold | null> {
  const limits = await deps.rules.inForce(context);
  if (isMarketingQuiet(deps, context, limits, deps.clock.now())) return 'quiet-hours';
  return (await deps.sender.isIdentified(context.market)) ? null : 'sender-unconfigured';
}

/**
 * Takes one of the customer's mails of the window, before the send. Answers the instant it is kept
 * under, or null when the window is full. Two jobs that mail the same customer at once never both
 * get the last one: each write names the version it read, and a lost race reads again.
 */
export async function takeMarketingMailSlot(
  deps: MarketingSlotDependencies,
  { market }: CallContext,
  accountId: Id<'Account'>,
  limits: MarketingMailLimits,
): Promise<Temporal.Instant | null> {
  const now = Temporal.Instant.fromEpochMilliseconds(deps.clock.now().epochMilliseconds);
  const taken = await deps.unitOfWork.run<Temporal.Instant | null | 'lost', never>(
    market,
    async () => {
      for (let attempt = 0; attempt < MAX_SLOT_TRIES; attempt += 1) {
        const stored = await deps.slots.find(market, accountId);
        const next = withOneMore(stored, now, limits);
        if (next === null) return ok(null);
        const won =
          stored === null
            ? await deps.slots.insert(market, accountId, next)
            : await deps.slots.replace(market, accountId, stored.version, next);
        if (won) return ok(next.latest);
      }
      return ok('lost');
    },
  );
  if (!taken.ok || taken.value === 'lost') {
    throw new Error('marketing-mail: the slot could not be taken');
  }
  return taken.value;
}

/**
 * Gives a slot back after a send that surely did not leave. Best effort: a failure costs the
 * customer one mail of the window at most, so it is logged and never hides the send's own error.
 */
export async function giveMarketingMailSlotBack(
  deps: MarketingSlotDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  at: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  try {
    await deps.unitOfWork.run(market, async () => {
      for (let attempt = 0; attempt < MAX_SLOT_TRIES; attempt += 1) {
        const stored = await deps.slots.find(market, accountId);
        if (stored === null) return ok(undefined);
        const next = withoutOne(stored, at);
        const won =
          next === null
            ? await deps.slots.remove(market, accountId, stored.version)
            : await deps.slots.replace(market, accountId, stored.version, next);
        if (won) return ok(undefined);
      }
      return ok(undefined);
    });
  } catch (error) {
    logger.warn({
      msg: 'notifications.marketing-mail-slot.give-back-failed',
      marketId: market.marketId,
      correlationId: context.correlationId,
      cause: error instanceof Error ? error.name : 'unknown',
    });
  }
}
