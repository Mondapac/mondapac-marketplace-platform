import { Temporal } from '@mondapac/shared-kernel';
import type { Id, Money } from '@mondapac/shared-kernel';
import type { DisputeCase } from './dispute';

// What admins do on a dispute case besides deciding who bears the loss (accounting PR 3.1): one
// admin looks after it, admins write internal notes, record the answer a seller gave them and
// remind a seller that has not answered. Nothing here moves money or sends anything to the bank:
// the evidence is submitted in the Stripe Dashboard.

export const DISPUTE_NOTE_KINDS = ['note', 'seller-answer'] as const;
export type DisputeNoteKind = (typeof DISPUTE_NOTE_KINDS)[number];

/** Who looks after a case. `version` counts the changes; 0 while nobody was ever assigned. */
export interface DisputeOwner {
  readonly accountId: Id<'Account'> | null;
  readonly version: number;
}

export interface DisputeReminder {
  readonly id: Id<'DisputeReminder'>;
  readonly disputeId: Id<'Dispute'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly remindedBy: Id<'Account'>;
  readonly remindedAt: Temporal.Instant;
}

/** One reminder per seller order in this time, whoever sends it. */
export const REMINDER_EVERY_HOURS = 24;

/** When the seller may be reminded again; null when it may be reminded now. */
export function nextReminderAt(
  last: Temporal.Instant | null,
  now: Temporal.Instant,
): Temporal.Instant | null {
  if (last === null) return null;
  const next = last.add({ hours: REMINDER_EVERY_HOURS });
  return Temporal.Instant.compare(next, now) > 0 ? next : null;
}

/**
 * Whether a seller may be reminded to help with the case: only while the bank waits for evidence,
 * the seller order's money is held for it and the seller has not answered.
 */
export const awaitsSeller = (
  dispute: Pick<DisputeCase, 'bucket'>,
  sellerOrder: { readonly held: boolean; readonly answered: boolean },
): boolean => dispute.bucket === 'needs-response' && sellerOrder.held && !sellerOrder.answered;

/** The longest note or answer, in characters (code points). */
export const DISPUTE_TEXT_MAX = 2000;

/**
 * Characters that hide or reorder text (as on an order's admin notes): controls other than a line
 * break or a tab, line and paragraph separators, bidirectional marks and invisible ones. The joiners
 * U+200C and U+200D, which Persian text needs, are allowed.
 */
const HIDDEN =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

/** The text of a note or answer: trimmed, plain line breaks, 1 to {@link DISPUTE_TEXT_MAX} characters. */
export function parseDisputeText(
  value: unknown,
): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly code: string } {
  if (typeof value !== 'string') return { ok: false, code: 'type' };
  const text = value.replace(/\r\n?/g, '\n').trim();
  if (text.length === 0) return { ok: false, code: 'required' };
  if (Array.from(text).length > DISPUTE_TEXT_MAX) return { ok: false, code: 'too-long' };
  return HIDDEN.test(text) ? { ok: false, code: 'format' } : { ok: true, text };
}

// ---------------------------------------------------------------------------------------------
// The totals above the list

export const DISPUTE_TOTAL_PERIODS = ['30d', '90d', '12m', 'all'] as const;
export type DisputeTotalPeriod = (typeof DISPUTE_TOTAL_PERIODS)[number];

/**
 * Where the period starts: at midnight in the Market's zone, today included ("30d" is today and the
 * 29 days before it); null for all time.
 */
export function periodStart(
  period: DisputeTotalPeriod,
  now: Temporal.Instant,
  timeZone: string,
): Temporal.Instant | null {
  if (period === 'all') return null;
  const today = now.toZonedDateTimeISO(timeZone).toPlainDate();
  const first =
    period === '12m'
      ? today.subtract({ months: 12 })
      : today.subtract({ days: period === '30d' ? 29 : 89 });
  return first.toZonedDateTime(timeZone).toInstant();
}

/** Closed cases counted together, as the store groups them. */
export interface ClosedCaseGroup {
  readonly outcome: 'won' | 'lost' | null;
  readonly inquiry: boolean;
  readonly fundsReinstated: boolean;
  readonly amount: Money;
  readonly count: number;
}

export interface DisputeTotals {
  readonly won: number;
  readonly lost: number;
  /** Won out of won and lost, in hundredths of a percent; null when none was won or lost. */
  readonly winRateBps: number | null;
  /** Lost cases whose money the bank kept, per currency, before any recovery from sellers. */
  readonly amountLost: readonly Money[];
}

/** An inquiry took no money and is neither won nor lost, whatever the bank calls its end. */
export function disputeTotals(groups: readonly ClosedCaseGroup[]): DisputeTotals {
  let won = 0;
  let lost = 0;
  const kept = new Map<string, bigint>();
  for (const { outcome, inquiry, fundsReinstated, amount, count } of groups) {
    if (inquiry || outcome === null) continue;
    if (outcome === 'won') won += count;
    else {
      lost += count;
      if (!fundsReinstated) {
        kept.set(amount.currency, (kept.get(amount.currency) ?? 0n) + amount.amount);
      }
    }
  }
  const decided = won + lost;
  return {
    won,
    lost,
    winRateBps: decided === 0 ? null : Math.round((won * 10_000) / decided),
    amountLost: [...kept]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([currency, amount]) => ({ amount, currency })),
  };
}
