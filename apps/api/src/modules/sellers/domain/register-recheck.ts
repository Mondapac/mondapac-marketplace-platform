// How the monthly check of the approved sellers against the business register is spread (sellers design
// 7.7, slice 11; tax section PR 1.2). Pure rules: the age an answer may reach and the daily budget of
// calls are values of the Market.

/** The job may spend at most this share of the Market's daily budget: sign-ups need the rest (Hassan L7). */
export const RECHECK_BUDGET_SHARE = 0.5;
/** A register that did not answer is asked again after this long. */
export const RECHECK_RETRY_HOURS = 24;
/** The job plans to be through all sellers in this part of the maximum age, so retries still fit. */
const RECHECK_PLANNED_PART = 2 / 3;

export interface RecheckLoad {
  readonly approved: number;
  /** What the job asked in the last hour and in the last 24 hours, answered or not. */
  readonly askedLastHour: number;
  readonly askedLastDay: number;
}

export interface RecheckLimits {
  readonly marketDailyBudget: number;
  readonly maxResultAgeDays: number;
}

/** The calls of the Market's daily budget that the job may use in 24 hours. */
export const recheckDailyShare = ({ marketDailyBudget }: RecheckLimits): number =>
  Math.floor(marketDailyBudget * RECHECK_BUDGET_SHARE);

/** Whether the share is enough to ask about every approved seller once in the maximum age. */
export const recheckCoversAll = (approved: number, limits: RecheckLimits): boolean =>
  approved <= recheckDailyShare(limits) * limits.maxResultAgeDays;

/**
 * How many sellers one run may ask about: an even part of the month's work, less what the last hour
 * already did (every worker process runs the job), and never past the share of the day.
 */
export function recheckBatchSize(load: RecheckLoad, limits: RecheckLimits): number {
  const share = recheckDailyShare(limits);
  const hours = limits.maxResultAgeDays * 24 * RECHECK_PLANNED_PART;
  const perHour = Math.min(Math.ceil(load.approved / hours), Math.ceil(share / 24));
  return Math.max(0, Math.min(perHour - load.askedLastHour, share - load.askedLastDay));
}
