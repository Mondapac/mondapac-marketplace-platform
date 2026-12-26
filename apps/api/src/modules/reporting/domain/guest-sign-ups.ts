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

/** The groups that are compared: A is shown the form, B is not. */
export type SignUpTestGroup = 'A' | 'B';

/** What one group did over the days read, before anything is hidden. */
export type SignUpGroupTotals = Pick<GuestSignUpGroup, 'accounts' | 'ordered'>;

/** Full weeks the comparison looks back. Whole weeks, so two reads cannot be told apart by a day. */
export const SIGN_UP_RESULT_WEEKS = 12;

/**
 * Guests each group needs before the comparison of accounts says something: enough to tell a rise from 2% to
 * 2.6% from chance (design v4, section 8).
 */
export const MIN_GUESTS_TO_COMPARE = 10_000;

/** One group as the card shows it. Null: hidden, or (a rate) not to be worked out. */
export interface SignUpResultGroup {
  /** Browsers that joined the group; reported by browsers, so approximate. */
  readonly guests: number;
  readonly accounts: number | null;
  /** Accounts ÷ guests, basis points. */
  readonly accountRateBp: number | null;
  /** Of the accounts, whose first order was paid within 30 days. */
  readonly ordered: number | null;
  /**
   * Ordered ÷ guests, basis points. Not of the accounts: the form changes who makes one, so only the
   * guests of the two groups are alike.
   */
  readonly orderRateBp: number | null;
}

export type GuestSignUpResult =
  /** Nothing was counted in the weeks read: no form ran, or it is not 30 days ago yet. */
  | { readonly status: 'no-data' }
  | {
      readonly status: 'available';
      readonly withForm: SignUpResultGroup;
      readonly withoutForm: SignUpResultGroup;
      /** Whether both groups are big enough to compare their accounts. Never a winner: a person decides. */
      readonly enoughGuests: boolean;
      readonly minimumGuests: number;
    };

const rate = (part: number, whole: number): number | null =>
  whole <= 0 || part > whole ? null : Math.round((part * 10_000) / whole);

function resultGroup(guests: number, { accounts, ordered }: SignUpGroupTotals): SignUpResultGroup {
  const tooFew = accounts < MIN_SIGN_UP_GROUP;
  // Those who did not order can be worked out from the two totals, so they count as a group too.
  const hideOrders =
    tooFew || ordered < MIN_SIGN_UP_GROUP || accounts - ordered < MIN_SIGN_UP_GROUP;
  return {
    guests,
    accounts: tooFew ? null : accounts,
    accountRateBp: tooFew ? null : rate(accounts, guests),
    ordered: hideOrders ? null : ordered,
    orderRateBp: hideOrders ? null : rate(ordered, guests),
  };
}

/** The comparison from totals already added up over all days; small groups are hidden here. */
export function guestSignUpResult(
  guests: Readonly<Record<SignUpTestGroup, number>>,
  totals: Readonly<Record<SignUpTestGroup, SignUpGroupTotals>>,
): GuestSignUpResult {
  if (guests.A + guests.B + totals.A.accounts + totals.B.accounts === 0) {
    return { status: 'no-data' };
  }
  return {
    status: 'available',
    withForm: resultGroup(guests.A, totals.A),
    withoutForm: resultGroup(guests.B, totals.B),
    enoughGuests: Math.min(guests.A, guests.B) >= MIN_GUESTS_TO_COMPARE,
    minimumGuests: MIN_GUESTS_TO_COMPARE,
  };
}

/**
 * The weeks the comparison reads: the last {@link SIGN_UP_RESULT_WEEKS} full weeks, Monday to
 * Sunday in UTC, whose accounts have all had `days` days to order and a day to be counted in.
 */
export function signUpResultWindow(
  today: Temporal.PlainDate,
  days: number,
): { readonly from: Temporal.PlainDate; readonly to: Temporal.PlainDate } {
  const counted = today.subtract({ days: days + 1 });
  const to = counted.subtract({ days: counted.dayOfWeek % 7 });
  return { from: to.subtract({ days: SIGN_UP_RESULT_WEEKS * 7 - 1 }), to };
}
