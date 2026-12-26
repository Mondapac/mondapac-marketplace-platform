import type { ExpiringCredit, WalletView } from '../wallet-api.ts';
import type { EarnWay, MyPoints, PointsReward } from './points-api.ts';
import type { MyCoupon } from './rewards-api.ts';

// "Your best next step" of the Rewards page (marketing plan section 11), the first rule: a coupon,
// or store credit, that ends within seven days. Then come a mission that one more order finishes
// (`nearMission`), a reward the points are enough for (`readyReward`) and, last, inviting a friend; the page puts them in this order. Every fact is the server's.

const SOON_DAYS = 7;

/** The calendar day of an instant in a time zone, as a day number. */
function dayOf(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    calendar: 'gregory',
    numberingSystem: 'latn',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(instant);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

/** The days left on the calendar of `timeZone` (0: today) for an end within a week; else null. */
export function daysLeft(endsAt: string | null, now: number, timeZone: string): number | null {
  if (endsAt === null) return null;
  const end = Date.parse(endsAt);
  if (end <= now) return null;
  const days = dayOf(end, timeZone) - dayOf(now, timeZone);
  return days <= SOON_DAYS ? days : null;
}

export type NextStep =
  | { readonly kind: 'coupon'; readonly coupon: MyCoupon; readonly days: number }
  | { readonly kind: 'credit'; readonly credit: ExpiringCredit; readonly days: number };

/** What ends first, of the ready coupons and of the credit the buyer can spend; null for nothing. */
export function nextStepOf({
  coupons,
  wallet,
  now,
  timeZone,
}: {
  readonly coupons: readonly MyCoupon[];
  readonly wallet: WalletView | null;
  readonly now: number;
  readonly timeZone: string;
}): NextStep | null {
  const steps: { readonly step: NextStep; readonly end: number }[] = [];
  for (const coupon of coupons) {
    const days = coupon.state === 'ready' ? daysLeft(coupon.endsAt, now, timeZone) : null;
    if (days !== null) {
      steps.push({ step: { kind: 'coupon', coupon, days }, end: Date.parse(coupon.endsAt!) });
    }
  }
  // Only credit that checkout takes in this Market.
  if (wallet?.status === 'active' && wallet.spendsAtCheckout) {
    for (const credit of wallet.expiringSoon) {
      const days = daysLeft(credit.expiresAt, now, timeZone);
      if (days !== null) {
        steps.push({ step: { kind: 'credit', credit, days }, end: Date.parse(credit.expiresAt) });
      }
    }
  }
  return steps.sort((a, b) => a.end - b.end)[0]?.step ?? null;
}

/** The mission of the month that needs one more store, and can still be finished. */
export const nearMission = (points: MyPoints | null): EarnWay | null =>
  points?.activities?.ways.find(
    ({ standing, shops, done }) => standing === 'OPEN' && shops !== null && done === shops - 1,
  ) ?? null;

/** The dearest reward the buyer can take now: the one they saved the longest for. */
export const readyReward = (rewards: readonly PointsReward[]): PointsReward | null =>
  rewards
    .filter(({ standing }) => standing === 'AVAILABLE')
    .reduce<PointsReward | null>(
      (best, reward) => (best === null || reward.points > best.points ? reward : best),
      null,
    );
