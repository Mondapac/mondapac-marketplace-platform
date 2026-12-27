import type { Id, Temporal } from '@mondapac/shared-kernel';

// Asking an approved seller to accept a new version of the Seller terms (lawyer's answer 10; rule
// `seller-terms-acceptance`). Pure rules. What a seller was told never changes: not the day it has
// until, and not whether its sales stop then. `legal` keeps the acceptance; this is only the request.

/** What happens when a new version is published, and the days a seller gets. */
export interface TermsAcceptanceRule {
  readonly whenNew: 'not-asked' | 'remind-only' | 'stop-sales';
  readonly acceptDays: number;
  readonly reminderDays: number;
}

/** An open request: neither accepted nor closed. */
export interface TermsRequest {
  readonly id: Id<'SellerTermsRequest'>;
  readonly sellerId: Id<'Seller'>;
  readonly versionNo: number;
  readonly askedAt: Temporal.Instant;
  /** The first moment after the last day to accept, in `timeZone`. */
  readonly dueAt: Temporal.Instant;
  readonly timeZone: string;
  /** The seller was told that its sales stop at `dueAt`. */
  readonly stops: boolean;
  /** When the mail that asks went out; null: nobody was told yet, so nothing can stop. */
  readonly toldAt: Temporal.Instant | null;
  readonly remindedAt: Temporal.Instant | null;
  readonly stoppedNoticeAt: Temporal.Instant | null;
  /** 1 when asked; each change adds one. */
  readonly version: number;
}

/** What the seller is told, each at most once per request. */
export const TERMS_NOTICES = ['asked', 'reminder', 'stopped'] as const;
export type TermsNotice = (typeof TERMS_NOTICES)[number];

const reached = (at: Temporal.Instant, now: Temporal.Instant): boolean =>
  now.epochMilliseconds >= at.epochMilliseconds;

/** The days to accept are over. */
export const isOverdue = (request: Pick<TermsRequest, 'dueAt'>, now: Temporal.Instant): boolean =>
  reached(request.dueAt, now);

/** A seller that could not be told within this time is asked again, with all its days. */
export const TOLD_WITHIN = { hours: 48 } as const;

/** Sales are stopped by this request where the rule in force stops them: never for a seller not told. */
export const stopsSales = (
  request: Pick<TermsRequest, 'dueAt' | 'stops' | 'toldAt'>,
  now: Temporal.Instant,
): boolean => request.stops && request.toldAt !== null && isOverdue(request, now);

/** `days` full days after today, to the end of the last one, in the seller's own zone. */
export const dueAfter = (now: Temporal.Instant, days: number, timeZone: string): Temporal.Instant =>
  now
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
    .add({ days: days + 1 })
    .toZonedDateTime(timeZone)
    .toInstant();

export type TermsStep =
  | { readonly kind: 'none' }
  | { readonly kind: 'accepted'; readonly request: TermsRequest }
  | { readonly kind: 'close'; readonly request: TermsRequest }
  /** Asks, in place of `replaces`. */
  | {
      readonly kind: 'ask';
      readonly replaces: TermsRequest | null;
      readonly next: Omit<TermsRequest, 'id' | 'sellerId'>;
    }
  /** The same request, with what changed; `notice` is what the seller is told about it. */
  | {
      readonly kind: 'change';
      readonly request: TermsRequest;
      readonly next: TermsRequest;
      readonly notice: 'reminder' | 'stopped' | null;
    };

export interface TermsSituation {
  readonly rule: TermsAcceptanceRule;
  /** The version that is published now; null: none, so nobody can accept anything. */
  readonly publishedNo: number | null;
  /** The seller accepted the published version. */
  readonly accepted: boolean;
  /** `identity` has the seller approved: only such a seller sells, so only it is asked. */
  readonly approved: boolean;
  readonly open: TermsRequest | null;
  readonly timeZone: string;
  readonly now: Temporal.Instant;
}

/**
 * The one thing to do for a seller now. A seller that is not approved, and every seller while nobody
 * is asked, has its open request closed: when asking starts again it gets all its days again. A seller
 * whose sales have stopped stays stopped when a newer version is published, and is told so once.
 */
export function termsStepOf(situation: TermsSituation): TermsStep {
  const { rule, publishedNo, accepted, approved, open, timeZone, now } = situation;
  if (open !== null && accepted) return { kind: 'accepted', request: open };
  if (rule.whenNew === 'not-asked' || publishedNo === null || !approved) {
    return open === null ? { kind: 'none' } : { kind: 'close', request: open };
  }
  if (accepted) return { kind: 'none' };
  const stops = rule.whenNew === 'stop-sales';
  // Sales stop only for a seller that was told so with all its days: a new request, not a change.
  const untold =
    open !== null && open.toldAt === null && reached(open.askedAt.add(TOLD_WITHIN), now);
  if (open === null || open.versionNo !== publishedNo || (stops && !open.stops) || untold) {
    const stopped = open !== null && stops && stopsSales(open, now);
    return {
      kind: 'ask',
      replaces: open,
      next: {
        versionNo: publishedNo,
        askedAt: now,
        dueAt: stopped ? open.dueAt : dueAfter(now, rule.acceptDays, timeZone),
        timeZone: stopped ? open.timeZone : timeZone,
        stops,
        toldAt: stopped ? open.toldAt : null,
        remindedAt: null,
        // The request itself says that the sales are stopped.
        stoppedNoticeAt: stopped ? now : null,
        version: 1,
      },
    };
  }
  const next = { ...open, version: open.version + 1 };
  // The rule became milder: the sales go on, and nothing more is promised.
  if (open.stops && !stops) {
    return { kind: 'change', request: open, next: { ...next, stops: false }, notice: null };
  }
  if (open.toldAt === null) return { kind: 'none' };
  if (isOverdue(open, now)) {
    return open.stops && open.stoppedNoticeAt === null
      ? {
          kind: 'change',
          request: open,
          next: { ...next, stoppedNoticeAt: now },
          notice: 'stopped',
        }
      : { kind: 'none' };
  }
  const remindAt = open.dueAt
    .toZonedDateTimeISO(open.timeZone)
    .subtract({ days: rule.reminderDays })
    .toInstant();
  return open.remindedAt === null && reached(remindAt, now)
    ? { kind: 'change', request: open, next: { ...next, remindedAt: now }, notice: 'reminder' }
    : { kind: 'none' };
}
