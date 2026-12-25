import type { Temporal } from '@mondapac/shared-kernel';

// Guest sign-ups by where they happened (guest sign-up PR 1.2). One row per (UTC day the accounts
// were created, place, group of the sign-up popup's comparison test), written once when every
// account of the day has had its 30 days, after which identity deletes what it was counted from.
//
// Rules for whoever reads these rows (PR 3.1): add the days up first and hide any total under
// MIN_SIGN_UP_GROUP (a single row can be one person); compare the groups by arm only, never by
// place; a person picks the winner; the numbers never feed a price, a reward or what a buyer is
// shown.

/** A total under this many accounts is hidden, never shown as 0. */
export const MIN_SIGN_UP_GROUP = 5;

/** How long the totals are kept, the same as engagement's counts of the popup. */
export const GUEST_SIGN_UP_RETENTION = { months: 13 } as const;

/** What an account said when it was created. */
export interface SignUpPlace {
  readonly source: string;
  readonly arm: string | null;
}

/** The totals of one place and group on one day. */
export interface GuestSignUpGroup {
  readonly source: string;
  /** A, B, or none for browsers in no test. */
  readonly arm: string;
  readonly accounts: number;
  /** Of them, whose first order was paid within the 30 days. */
  readonly ordered: number;
}

/** Adds accounts up into groups, page by page; it never holds an account. */
export class GuestSignUpTally {
  readonly #groups = new Map<
    string,
    { -readonly [K in keyof GuestSignUpGroup]: GuestSignUpGroup[K] }
  >();

  add(place: SignUpPlace, ordered: boolean): void {
    const arm = place.arm ?? 'none';
    const key = `${place.source}|${arm}`;
    const group = this.#groups.get(key) ?? { source: place.source, arm, accounts: 0, ordered: 0 };
    group.accounts += 1;
    if (ordered) group.ordered += 1;
    this.#groups.set(key, group);
  }

  /** The groups, in a stable order. */
  groups(): GuestSignUpGroup[] {
    return [...this.#groups.entries()]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([, group]) => ({ ...group }));
  }
}

/** The instant before which a first order counts: the end of the day's 30th UTC day. */
export const orderWindowEnd = (day: Temporal.PlainDate, days: number): Temporal.Instant =>
  day.add({ days }).toZonedDateTime({ timeZone: 'UTC' }).toInstant();
