import type { Temporal } from '@mondapac/shared-kernel';
import { nextStartAfter, valueAt, type DatedValue } from './market-commission';
import {
  isHoldDays,
  localTimeToMinute,
  maskToWeekdays,
  MAX_HOLD_DAYS,
  MIN_HOLD_DAYS,
  minuteToLocalTime,
  weekdaysToMask,
  type MarketPayoutTermsConfig,
  type PayoutTerms,
} from './payout-terms';

// The payout terms as dated settings (ADR-0077; commission and payout settings PR 3), of the Market and of
// one seller. Each setting is one whole number: a weekday bitmask (bit 0 = Monday), a minute of the
// seller's local day, minor units, 24-hour days, or 1 when an admin approves each payout.

/** In the page's order. */
export const PAYOUT_SETTINGS = [
  'payout-days',
  'payout-time',
  'payout-minimum',
  'payout-hold-carrier',
  'payout-hold-seller-click',
  'payout-approval',
] as const;
export type PayoutSetting = (typeof PAYOUT_SETTINGS)[number];

export const isPayoutSetting = (value: unknown): value is PayoutSetting =>
  PAYOUT_SETTINGS.includes(value as PayoutSetting);

/** What a change does to a seller. `neutral`: neither waits for anybody nor has to be told ahead. */
export type ChangeDirection = 'worse' | 'better' | 'neutral' | 'same';

interface PayoutSettingRule {
  readonly min: number;
  /** For the minimum the Market's own cap comes on top. */
  readonly max: number;
  readonly up: ChangeDirection;
  readonly down: ChangeDirection;
}

/**
 * Better for one seller means Mondapac pays earlier or unchecked, so another admin gets 72 hours to stop
 * it. An earlier time, a lower minimum and the approval of an admin are no such risk.
 */
const RULES: Readonly<Record<PayoutSetting, PayoutSettingRule>> = {
  'payout-days': { min: 1, max: 127, up: 'neutral', down: 'worse' },
  'payout-time': { min: 0, max: 1439, up: 'neutral', down: 'neutral' },
  'payout-minimum': { min: 1, max: Number.MAX_SAFE_INTEGER, up: 'worse', down: 'neutral' },
  'payout-hold-carrier': { min: MIN_HOLD_DAYS, max: MAX_HOLD_DAYS, up: 'worse', down: 'better' },
  'payout-hold-seller-click': {
    ...{ min: MIN_HOLD_DAYS, max: MAX_HOLD_DAYS },
    ...{ up: 'worse', down: 'better' },
  },
  'payout-approval': { min: 0, max: 1, up: 'neutral', down: 'better' },
};

export interface NumberRange {
  readonly min: number;
  readonly max: number;
}

/** The numbers a setting allows in a Market; `minimumCap`: the most any minimum may be there. */
export const payoutRangeOf = (setting: PayoutSetting, minimumCap: number): NumberRange => {
  const { min, max } = RULES[setting];
  return { min, max: setting === 'payout-minimum' ? Math.min(max, minimumCap) : max };
};

export const inRange = (value: unknown, { min, max }: NumberRange): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;

/** Whether a higher number is worse for sellers; null: the number alone does not say it, or neither way is. */
export const higherIsWorse = (setting: PayoutSetting): boolean | null =>
  RULES[setting].up === 'worse' ? true : null;

export function payoutDirection(setting: PayoutSetting, from: number, to: number): ChangeDirection {
  if (from === to) return 'same';
  // Taking one payout day away is worse, whatever comes in its place; only adding days is not.
  if (setting === 'payout-days') return (from & ~to) !== 0 ? 'worse' : 'neutral';
  return to > from ? RULES[setting].up : RULES[setting].down;
}

/** The strictest of several answers: one worse makes the whole worse. */
export function strictest(directions: readonly ChangeDirection[]): ChangeDirection {
  const order: readonly ChangeDirection[] = ['worse', 'better', 'neutral'];
  return order.find((direction) => directions.includes(direction)) ?? 'same';
}

/** The Market file's terms, by setting. Null: a value there is unusable. */
export function firstPayoutNumbers(
  config: MarketPayoutTermsConfig,
): Readonly<Record<PayoutSetting, number>> | null {
  const minute = localTimeToMinute(config.localTime);
  if (minute === null) return null;
  return {
    'payout-days': weekdaysToMask(config.weekdays),
    'payout-time': minute,
    'payout-minimum': config.minimumMinor,
    'payout-hold-carrier': config.holdDaysCarrier,
    'payout-hold-seller-click': config.holdDaysSellerClick,
    'payout-approval': config.approvalMode === 'MANUAL' ? 1 : 0,
  };
}

/** The uncancelled versions of each setting; a seller's null: the Market's value from then on. */
export type DatedPayoutNumbers<T extends number | null> = Readonly<
  Record<PayoutSetting, readonly DatedValue<T>[]>
>;

/** The payout terms of one seller through time: the seller's own value over the Market's. */
export class DatedPayoutTerms {
  constructor(
    private readonly general: DatedPayoutNumbers<number>,
    /** Empty for a setting the seller never had a value of its own for. */
    private readonly own: DatedPayoutNumbers<number | null>,
    private readonly rest: { readonly minimumCap: number; readonly firstPayoutManual: boolean },
  ) {}

  ownNumber(setting: PayoutSetting, at: Temporal.Instant): number | null {
    return this.own[setting].length === 0 ? null : valueAt(this.own[setting], at);
  }

  generalNumber(setting: PayoutSetting, at: Temporal.Instant): number {
    return valueAt(this.general[setting], at);
  }

  /** The numbers in force at an instant; null when one of them is damaged or outside its limits. */
  private numbersAt<S extends PayoutSetting>(
    settings: readonly S[],
    instant: Temporal.Instant,
  ): Readonly<Record<S, number>> | null {
    const found = {} as Record<S, number>;
    try {
      for (const setting of settings) {
        const number = this.ownNumber(setting, instant) ?? this.generalNumber(setting, instant);
        if (!inRange(number, payoutRangeOf(setting, this.rest.minimumCap))) return null;
        found[setting] = number;
      }
    } catch {
      return null;
    }
    return found;
  }

  /**
   * The terms a payout of the slot `instant` is made with; null when one of them is unusable, and then none
   * of the others is used either. Here alone the Market's cap on the minimum counts, as it is today:
   * a lowered cap must not stop the hold days or the schedule of a time when the minimum was allowed.
   */
  at(instant: Temporal.Instant): PayoutTerms | null {
    const found = this.numbersAt(PAYOUT_SETTINGS, instant);
    const holdDays = this.holdDaysAt(instant);
    const schedule = this.scheduleAt(instant);
    if (found === null || holdDays === null || schedule === null) return null;
    return {
      ...schedule,
      ...holdDays,
      minimumMinor: BigInt(found['payout-minimum']),
      approvalMode: found['payout-approval'] === 1 ? 'MANUAL' : 'AUTO',
      firstPayoutManual: this.rest.firstPayoutManual,
    };
  }

  /**
   * The terms of a payout that waited from the slot `place` to a later one, for money say: those of the
   * later slot, but no higher minimum than it had to reach at its place.
   */
  atWaited(place: Temporal.Instant, slot: Temporal.Instant): PayoutTerms | null {
    const terms = this.at(slot);
    const first = this.at(place);
    if (terms === null || first === null || first.minimumMinor >= terms.minimumMinor) return terms;
    return { ...terms, minimumMinor: first.minimumMinor };
  }

  /** The hold days of an order placed at an instant; null: unusable, and nothing is anchored. */
  holdDaysAt(
    instant: Temporal.Instant,
  ): Pick<PayoutTerms, 'holdDaysCarrier' | 'holdDaysSellerClick'> | null {
    const found = this.numbersAt(['payout-hold-carrier', 'payout-hold-seller-click'], instant);
    if (found === null) return null;
    const holdDaysCarrier = found['payout-hold-carrier'];
    const holdDaysSellerClick = found['payout-hold-seller-click'];
    if (!isHoldDays(holdDaysCarrier) || !isHoldDays(holdDaysSellerClick)) return null;
    return { holdDaysCarrier, holdDaysSellerClick };
  }

  /** The payout days and time in force at an instant; null: unusable, and nobody is paid. */
  scheduleAt(instant: Temporal.Instant): Pick<PayoutTerms, 'weekdays' | 'localTime'> | null {
    const found = this.numbersAt(['payout-days', 'payout-time'], instant);
    if (found === null) return null;
    return {
      weekdays: maskToWeekdays(found['payout-days']),
      localTime: minuteToLocalTime(found['payout-time']),
    };
  }

  /** Whether an admin approves each payout at an instant; null: unusable, and nobody is paid. */
  approvalModeAt(instant: Temporal.Instant): PayoutTerms['approvalMode'] | null {
    const found = this.numbersAt(['payout-approval'], instant);
    if (found === null) return null;
    return found['payout-approval'] === 1 ? 'MANUAL' : 'AUTO';
  }

  /** The next start of another payout day or time after an instant, of the Market or the seller. */
  nextScheduleStart(after: Temporal.Instant): Temporal.Instant | null {
    return nextStartAfter(
      (['payout-days', 'payout-time'] as const).flatMap((setting) => [
        ...this.general[setting],
        ...this.own[setting],
      ]),
      after,
    );
  }
}

/** A change for one seller, at its start and at every later start of the Market's own changes. */
export interface SellerPayoutChange {
  /** The seller's own number now; null: the Market's. */
  readonly before: number | null;
  readonly after: number | null;
  readonly startsAt: Temporal.Instant;
  readonly general: readonly DatedValue<number>[];
}

/** A value as the seller will have it, and from when. */
export interface EffectiveStep {
  readonly startsAt: Temporal.Instant;
  readonly before: number;
  readonly after: number;
}

/**
 * What the seller has before and after a change: at its start, and where a change of the Market that is
 * already planned makes another difference. Back to the Market's value counts with what is planned there.
 */
export function effectiveSteps({
  before,
  after,
  startsAt,
  general,
}: SellerPayoutChange): readonly EffectiveStep[] {
  const steps: EffectiveStep[] = [];
  for (let at: Temporal.Instant | null = startsAt; at !== null; at = nextStartAfter(general, at)) {
    const market = valueAt(general, at);
    const step = { startsAt: at, before: before ?? market, after: after ?? market };
    const last = steps.at(-1);
    if (last === undefined || last.before !== step.before || last.after !== step.after) {
      steps.push(step);
    }
  }
  return steps;
}

export const sellerChangeDirection = (
  setting: PayoutSetting,
  steps: readonly EffectiveStep[],
): ChangeDirection =>
  strictest(steps.map(({ before, after }) => payoutDirection(setting, before, after)));
