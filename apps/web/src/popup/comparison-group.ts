// Whether the sign-up popup makes a difference is found by comparing two groups of browsers: A sees
// it, B does not (guest sign-up PR 1.3). The group is one letter drawn by chance in this browser when
// a guest first reaches the page the popup waits for, and kept at most 90 days. It holds no id, goes
// to no analytics tool, and leaves the browser only as the letter, with the popup's counts and with
// the making of an account. A browser that sends Global Privacy Control gets no letter.

import { privacyControlOn } from '../storefront/showcase-stats.ts';

export type Arm = 'A' | 'B';
export const GROUP_KEY = 'mp-sign-up-group';
const KEEP_MS = 90 * 24 * 60 * 60 * 1000;

const optedOut = () => privacyControlOn(window.navigator as { globalPrivacyControl?: unknown });

/** The group this browser is in, or null; an old or damaged one is dropped. */
export function currentArm(): Arm | null {
  try {
    const raw = window.localStorage.getItem(GROUP_KEY);
    if (raw === null) return null;
    if (!optedOut()) {
      const { arm, at } = (JSON.parse(raw) ?? {}) as { arm?: unknown; at?: unknown };
      const age = typeof at === 'number' ? Date.now() - at : -1;
      if ((arm === 'A' || arm === 'B') && age >= 0 && age < KEEP_MS) return arm;
    }
  } catch {
    // Damaged or blocked: dropped below.
  }
  try {
    window.localStorage.removeItem(GROUP_KEY);
  } catch {
    // Nothing to drop.
  }
  return null;
}

/**
 * The group of a guest who has reached the popup's page, drawn now when there is none. `holdout` is
 * the share (percent) that does not see the popup; at 0 there is no comparison and everybody is A.
 * Null: no letter may or can be kept, so the popup shows and nothing is counted.
 */
export function joinGroup(
  holdout: number,
  random: () => number = Math.random,
): { readonly arm: Arm; readonly isNew: boolean } | null {
  if (optedOut()) {
    currentArm();
    return null;
  }
  const kept = currentArm();
  if (kept !== null && !(kept === 'B' && holdout <= 0)) return { arm: kept, isNew: false };
  const arm: Arm = random() * 100 < holdout ? 'B' : 'A';
  try {
    window.localStorage.setItem(GROUP_KEY, JSON.stringify({ arm, at: Date.now() }));
  } catch {
    return null;
  }
  return { arm, isNew: true };
}
