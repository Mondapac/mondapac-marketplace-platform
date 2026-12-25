import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { ProgramVersion } from './program-terms';
import type { Reward, RewardBenefit } from './rewards';

// One time a buyer turns points into a reward (marketing PR 6.3). The points are taken first; the
// reward is then made by the module that owns it, or the points go back.

/** HELD: the points are taken, the reward is being made. ENDED: the buyer was erased meanwhile. */
export type RedemptionState = 'HELD' | 'DONE' | 'RETURNED' | 'ENDED';

/** Why the points went back. The buyer sees the code, so it never says what a check found. */
export type RedemptionRefusal =
  /** The program or its rewards were switched off. */
  | 'STOPPED'
  | 'EMAIL_NOT_VERIFIED'
  /** This account cannot use points now; the reason is in the log only. */
  | 'ACCOUNT_CHECK'
  /** The module that makes this kind of reward cannot give this one (any more). */
  | 'NOT_AVAILABLE';

export interface Redemption {
  readonly id: Id<'LoyaltyRedemption'>;
  readonly accountId: Id<'Account'>;
  /** The buyer's request: sent again, it answers this redemption. */
  readonly requestKey: string;
  readonly programVersion: number;
  readonly rewardId: Reward['id'];
  readonly points: number;
  readonly currency: string;
  readonly benefit: RewardBenefit;
  readonly state: RedemptionState;
  readonly attempts: number;
  /** When the reward was first asked for: from then on only its owner can say that there is none. */
  readonly sentAt: Temporal.Instant | null;
  readonly checkAt: Temporal.Instant | null;
  readonly madeId: string | null;
  readonly refusal: RedemptionRefusal | null;
  readonly createdAt: Temporal.Instant;
  readonly settledAt: Temporal.Instant | null;
}

export const newRedemption = (
  own: Pick<Redemption, 'id' | 'accountId' | 'requestKey'>,
  { version, currency }: ProgramVersion,
  { id: rewardId, points, benefit }: Reward,
  now: Temporal.Instant,
): Redemption => ({
  ...own,
  programVersion: version,
  rewardId,
  points,
  currency,
  benefit,
  state: 'HELD',
  attempts: 0,
  sentAt: null,
  checkAt: now,
  madeId: null,
  refusal: null,
  createdAt: now,
  settledAt: null,
});

/** No other try starts while this one may still be at work. */
const TRY_MINUTES = 2;
const LONGEST_WAIT_MINUTES = 6 * 60;

/** One try begins. */
export const beginTry = (redemption: Redemption, now: Temporal.Instant): Redemption => ({
  ...redemption,
  attempts: redemption.attempts + 1,
  checkAt: now.add({ minutes: TRY_MINUTES }),
});

/** The try had no clear answer: the next one waits longer each time, up to six hours. */
export const tryLater = (redemption: Redemption, now: Temporal.Instant): Redemption => ({
  ...redemption,
  checkAt: now.add({
    minutes: Math.min(2 ** Math.min(redemption.attempts, 20), LONGEST_WAIT_MINUTES),
  }),
});

const settled = (now: Temporal.Instant) => ({ checkAt: null, settledAt: now });

export const doneWith = (one: Redemption, madeId: string, now: Temporal.Instant): Redemption => ({
  ...one,
  ...settled(now),
  state: 'DONE',
  madeId,
});

export const returned = (
  one: Redemption,
  refusal: RedemptionRefusal,
  now: Temporal.Instant,
): Redemption => ({ ...one, ...settled(now), state: 'RETURNED', refusal });

export const endedWithBuyer = (one: Redemption, now: Temporal.Instant): Redemption => ({
  ...one,
  ...settled(now),
  state: 'ENDED',
});

/** What a buyer took before, as the limits count it. */
export type TakenBefore = Pick<Redemption, 'rewardId' | 'state' | 'createdAt'>;

/** The most requests of one buyer in 24 hours, those whose points went back too. */
export const MAX_REDEMPTIONS_A_DAY = 20;

/** The start of the Market's calendar year: how far back the limits look, at most a day more. */
export const limitsSince = (now: Temporal.Instant, timeZone: string): Temporal.Instant => {
  const year = now.toZonedDateTimeISO(timeZone).with({ month: 1, day: 1 }).startOfDay().toInstant();
  const dayAgo = now.subtract({ hours: 24 });
  return year.epochMilliseconds < dayAgo.epochMilliseconds ? year : dayAgo;
};

export const triedTooOften = (taken: readonly TakenBefore[], now: Temporal.Instant): boolean => {
  const dayAgo = now.subtract({ hours: 24 }).epochMilliseconds;
  const today = taken.filter(({ createdAt }) => createdAt.epochMilliseconds > dayAgo);
  return today.length >= MAX_REDEMPTIONS_A_DAY;
};

/** Which limit of a reward is used up, by the Market's calendar. Points that went back do not count. */
export function limitReached(
  { id, perMonth, perYear }: Pick<Reward, 'id' | 'perMonth' | 'perYear'>,
  taken: readonly TakenBefore[],
  now: Temporal.Instant,
  timeZone: string,
): 'MONTH' | 'YEAR' | null {
  const today = now.toZonedDateTimeISO(timeZone);
  const times = taken
    .filter(({ rewardId, state }) => rewardId === id && state !== 'RETURNED')
    .map(({ createdAt }) => createdAt.toZonedDateTimeISO(timeZone))
    .filter(({ year }) => year === today.year);
  if (perYear !== null && times.length >= perYear) return 'YEAR';
  const thisMonth = times.filter(({ month }) => month === today.month);
  return perMonth !== null && thisMonth.length >= perMonth ? 'MONTH' : null;
}
