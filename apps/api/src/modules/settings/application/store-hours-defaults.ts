import {
  STORE_HOURS_BUSY_STEPS_CODE,
  STORE_HOURS_CLOSED_DAYS_MAX_CODE,
  STORE_HOURS_PAUSE_MAX_HOURS_CODE,
  STORE_HOURS_PERIODS_PER_DAY_CODE,
  STORE_HOURS_PICKUP_DAYS_AHEAD_CODE,
  STORE_HOURS_SPECIAL_DAYS_CODE,
} from '../domain/definitions';
import type { DefaultOf } from './settings-flow';

/** The part of a Market's `sellers.storeHours` config the admin settings start from. */
export interface StoreHoursConfigLimits {
  readonly periodsPerDayMax: number;
  readonly specialDaysMax: number;
  /** Whole hours (the config schema holds that). */
  readonly pauseMaxMinutes: number;
  readonly busyStepsMinutes: readonly number[];
  readonly closedDaysMax: number;
  readonly pickupDaysAheadMax: number;
}

/**
 * The initial value of each store hours limit in one Market: its config value. A Market without
 * the section, and every other code, falls back to the definition's default.
 */
export function storeHoursDefaultOf(config: StoreHoursConfigLimits | undefined): DefaultOf {
  if (config === undefined) return () => undefined;
  const values = new Map<string, string>([
    [STORE_HOURS_PAUSE_MAX_HOURS_CODE, String(config.pauseMaxMinutes / 60)],
    [STORE_HOURS_BUSY_STEPS_CODE, config.busyStepsMinutes.join(',')],
    [STORE_HOURS_CLOSED_DAYS_MAX_CODE, String(config.closedDaysMax)],
    [STORE_HOURS_PICKUP_DAYS_AHEAD_CODE, String(config.pickupDaysAheadMax)],
    [STORE_HOURS_PERIODS_PER_DAY_CODE, String(config.periodsPerDayMax)],
    [STORE_HOURS_SPECIAL_DAYS_CODE, String(config.specialDaysMax)],
  ]);
  return (code) => values.get(code);
}
