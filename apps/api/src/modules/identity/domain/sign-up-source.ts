import type { Temporal } from '@mondapac/shared-kernel';
import { isEmailCodeSource, type EmailCodeSource } from './email-sign-in-code';

// Where on the buyer site an account was created (guest sign-up PR 1.2): a closed list of places and,
// for a browser in the sign-up popup's comparison test, its group. The browser says it, so it can be
// forged: it is counted only, never an input to a reward, a price or targeting (`marketing` keeps its
// own source of an account for rewards). Kept beside the account for a short time, then only totals.

/** The groups of the sign-up popup's comparison test: A is shown the popup, B is not. */
export const SIGN_UP_ARMS = ['A', 'B'] as const;
export type SignUpArm = (typeof SIGN_UP_ARMS)[number];

export interface SignUpSource {
  readonly source: EmailCodeSource;
  readonly arm: SignUpArm | null;
}

/** The totals are taken when this many whole UTC days, the first included, have passed. */
export const SIGN_UP_SOURCE_COUNTED_AFTER_DAYS = 30;
/** A row leaves this many days after its day, rolled up or not (so before day 35). */
export const SIGN_UP_SOURCE_KEPT_DAYS = 34;

/** The latest day whose accounts have all had their 30 days, on the UTC day `today`. */
export const lastCountedSignUpDay = (today: Temporal.PlainDate): Temporal.PlainDate =>
  today.subtract({ days: SIGN_UP_SOURCE_COUNTED_AFTER_DAYS });

/** The latest day the purge deletes on the UTC day `today`; the roll-up no longer reads it. */
export const lastPurgedSignUpDay = (today: Temporal.PlainDate): Temporal.PlainDate =>
  today.subtract({ days: SIGN_UP_SOURCE_KEPT_DAYS });

const isArm = (value: unknown): value is SignUpArm =>
  (SIGN_UP_ARMS as readonly unknown[]).includes(value);

/**
 * Reads the optional `source` and `arm` of a request that creates an account: both absent is null
 * (nothing is kept), a source alone is a browser in no test, an arm needs its source, and a value
 * outside the lists is refused. A problem names the field and never repeats its value.
 */
export function readSignUpSource(
  source: unknown,
  arm: unknown,
):
  | { readonly ok: true; readonly value: SignUpSource | null }
  | { readonly ok: false; readonly fields: readonly { path: string; code: string }[] } {
  if (source === undefined && arm === undefined) return { ok: true, value: null };
  const fields: { path: string; code: string }[] = [];
  const place = typeof source === 'string' && isEmailCodeSource(source) ? source : null;
  if (place === null) {
    fields.push({ path: 'source', code: source === undefined ? 'required' : 'invalid' });
  }
  if (arm !== undefined && !isArm(arm)) fields.push({ path: 'arm', code: 'invalid' });
  if (place === null || fields.length > 0) return { ok: false, fields };
  return { ok: true, value: { source: place, arm: isArm(arm) ? arm : null } };
}
