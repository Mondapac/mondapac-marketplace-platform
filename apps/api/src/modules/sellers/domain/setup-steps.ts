import type { Temporal } from '@mondapac/shared-kernel';
import type { DraftPart } from './seller-file';

/**
 * The steps of the seller's setup that hold draft parts (sign-up 1.5): the panel's first three.
 * The fourth, "Check and send", is the first submission, whose time the revision holds.
 */
export const SETUP_STEPS = ['business', 'store', 'address'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The step that asks for each part of a complete draft. A new part does not compile without one. */
export const STEP_OF_PART: Readonly<Record<DraftPart, SetupStep>> = {
  identifier: 'business',
  taxRegistration: 'business',
  businessName: 'business',
  phone: 'business',
  storeName: 'store',
  slug: 'store',
  activity: 'store',
  address: 'address',
  timezone: 'address',
};

/**
 * When each step was first complete, or null: not yet, or it was complete before the times were
 * kept (nothing is filled in afterwards, so a report counts only files that have the time).
 */
export type SetupStepTimes = Readonly<Record<SetupStep, Temporal.Instant | null>>;

export const NO_STEP_COMPLETED: SetupStepTimes = Object.freeze({
  business: null,
  store: null,
  address: null,
});

/**
 * The times after a save: a step that this save completes gets `now` unless it already has a time.
 * A time never moves and is never cleared, also when a later save empties a part again. A step that
 * was already complete before the save gets none: when it was completed is not known.
 */
export function stampCompletedSteps(
  times: SetupStepTimes,
  missingBefore: readonly DraftPart[],
  missingAfter: readonly DraftPart[],
  now: Temporal.Instant,
): SetupStepTimes {
  const open = (missing: readonly DraftPart[], step: SetupStep) =>
    missing.some((part) => STEP_OF_PART[part] === step);
  const completed = SETUP_STEPS.filter(
    (step) => times[step] === null && open(missingBefore, step) && !open(missingAfter, step),
  );
  if (completed.length === 0) return times;
  return Object.freeze({
    ...times,
    ...Object.fromEntries(completed.map((step) => [step, now])),
  });
}
