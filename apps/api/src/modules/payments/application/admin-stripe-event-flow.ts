import { createHash } from 'node:crypto';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import {
  isPlatformAdminActor,
  type AccessDenied,
  type StepUpProofConsumer,
} from '../../../platform/authz';
import {
  buildExportFile,
  checkExportSize,
  LIST_EXPORT_MAX_ROWS,
  parseExportColumns,
  parseExportFormat,
  parseExportIds,
  type ExportCell,
  type ExportFile,
  type ExportInputFailure,
  type ExportTooLarge,
  type SheetWriter,
} from '../../../platform/list-export';
import { heldKeys, MAX_PAGED_ROWS, type PermissionProbe } from '../../../platform/list-query';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { FAILED_WEBHOOK_STALE_MINUTES } from '../contracts/payments-work-queue.facade';
import {
  PAYMENTS_STRIPE_EVENT_RERUN,
  PAYMENTS_STRIPE_EVENT_REVIEW,
} from '../contracts/permissions';
import { StripeEventRerunRequested, StripeEventReviewed } from '../domain/audit';
import {
  kindOfEvent,
  needsReview,
  parseReviewNote,
  stateOfEvent,
  STRIPE_EVENT_EXPORT_COLUMNS,
  STRIPE_EVENT_ID,
  STRIPE_EVENT_KINDS,
  STRIPE_EVENT_REFERENCE,
  STRIPE_EVENT_SORT_KEYS,
  STRIPE_EVENT_VIEWS,
  type ListedStripeEvent,
  type StripeEventCursor,
  type StripeEventExportColumn,
  type StripeEventFilter,
  type StripeEventKind,
  type StripeEventRerun,
  type StripeEventReview,
  type StripeEventRowAction,
  type StripeEventSort,
  type StripeEventState,
  type StripeEventView,
} from '../domain/stripe-event-list';
import { ownCardPaymentOrder } from './card-intent';
import type { AdminNames } from './ports/admin-names';
import { isCardPaymentEventType, type EventOutcome } from './ports/stripe-event-inbox';
import type { AttentionWindow, StripeEventListStore } from './ports/stripe-event-list.store';
import type { StripeIntentReader } from './ports/stripe-intent-reader';
import { FAILED_WEBHOOK_WINDOW_HOURS } from './ports/work-queue-count.reader';

// The admin page Stripe events (accounting 1.5; docs/design/domain/payments.md 4.14): the events
// that were not applied as a super list, one event, running a failed one again, and marking a refused
// card payment as reviewed. Running it again
// moves no money here: the event goes back in the worker's queue, which reads Stripe again and does
// only what is still to be done.

export interface AdminStripeEventDependencies {
  readonly unitOfWork: UnitOfWork;
  /** Whether this server takes real money: a payment of the other mode is not ours (ADR-0086). */
  readonly liveMode: boolean;
  readonly events: StripeEventListStore;
  readonly reader: Pick<StripeIntentReader, 'readPaymentIntent'>;
  readonly adminNames: AdminNames;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  /** Whether the caller may run an event again or review it, so that a row's menu says so. */
  readonly probes: Readonly<
    Record<
      typeof PAYMENTS_STRIPE_EVENT_RERUN.key | typeof PAYMENTS_STRIPE_EVENT_REVIEW.key,
      PermissionProbe
    >
  >;
  readonly sheetWriter: SheetWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

type Field = { readonly path: string; readonly code: string };

export type StripeEventPageFailure =
  | AccessDenied
  | { readonly code: 'validation.failed'; readonly fields: readonly Field[] }
  | { readonly code: 'payments.stripe-event.not-found' };

const windowAt = (now: Temporal.Instant): AttentionWindow => ({
  staleBefore: now.subtract({ minutes: FAILED_WEBHOOK_STALE_MINUTES }),
  failedSince: now.subtract({ hours: FAILED_WEBHOOK_WINDOW_HOURS }),
});

// --- the list ----------------------------------------------------------------------------------

export const STRIPE_EVENT_DEFAULT_PAGE_SIZE = 25;
export const STRIPE_EVENT_MAX_PAGE_SIZE = 100;
export const STRIPE_EVENT_EXPORT_MAX_IDS = 200;
const EXPORT_CHUNK = 500;

export interface StripeEventListInput {
  /** `attention` (default), `failed`, `waiting`, `refused` or `rerun`. */
  readonly view?: unknown;
  readonly kind?: unknown;
  /** An event id, or the Stripe id of what it is about; exact. */
  readonly q?: unknown;
  /** ISO instants on when it was received: at or after `from`, before `to`. */
  readonly from?: unknown;
  readonly to?: unknown;
  readonly sort?: unknown;
  readonly direction?: unknown;
  readonly page?: unknown;
  readonly pageSize?: unknown;
  /** Previous/Next: asked for by `cursor` or `limit`, newest received first only. */
  readonly cursor?: unknown;
  readonly limit?: unknown;
}

export interface StripeEventRow {
  readonly eventId: string;
  readonly kind: StripeEventKind;
  readonly type: string;
  readonly objectId: string;
  readonly state: StripeEventState;
  /** The worker's own word for how it ended; null while it waits. */
  readonly outcome: string | null;
  readonly receivedAt: Temporal.Instant;
  /** Tries since it was received, or since it was last run again. */
  readonly tries: number;
  /** When it is tried next; null when it is not waiting. */
  readonly nextTryAt: Temporal.Instant | null;
  readonly finishedAt: Temporal.Instant | null;
  /** An admin ran it again at least once. */
  readonly runAgain: boolean;
  /** When an admin reviewed it; null when none has. */
  readonly reviewedAt: Temporal.Instant | null;
  readonly actions: readonly StripeEventRowAction[];
}

export interface StripeEventPage {
  readonly events: readonly StripeEventRow[];
  readonly counts: Readonly<Record<StripeEventView, number>>;
  readonly total: number | null;
  readonly page: number | null;
  readonly pageSize: number;
  readonly nextCursor: string | null;
}

type Paging =
  | { readonly kind: 'pages'; readonly page: number; readonly pageSize: number }
  | {
      readonly kind: 'prev-next';
      readonly after: StripeEventCursor | null;
      readonly limit: number;
    };

const encodeCursor = (row: ListedStripeEvent): string =>
  `${row.receivedAt.epochMilliseconds}.${row.eventId}`;

function decodeCursor(value: unknown): StripeEventCursor | null {
  const match = typeof value === 'string' ? /^([0-9]{1,15})\.(evt_\w{1,200})$/.exec(value) : null;
  return match === null
    ? null
    : {
        receivedAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])),
        eventId: match[2]!,
      };
}

const given = (value: unknown) => value !== undefined && value !== '';

function parseFilter(input: StripeEventListInput, fields: Field[]): StripeEventFilter {
  const oneOf = <T extends string>(path: string, value: unknown, list: readonly T[]): T | null => {
    if (!given(value)) return null;
    if (list.includes(value as T)) return value as T;
    fields.push({ path, code: 'value' });
    return null;
  };
  const instant = (path: 'from' | 'to', value: unknown): Temporal.Instant | null => {
    if (!given(value)) return null;
    try {
      if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
        return Temporal.Instant.from(value);
      }
    } catch {
      // falls through to the refusal below
    }
    fields.push({ path, code: 'format' });
    return null;
  };
  let reference: string | null = null;
  if (given(input.q)) {
    const typed = typeof input.q === 'string' ? input.q.trim() : '';
    if (STRIPE_EVENT_REFERENCE.test(typed)) reference = typed;
    else fields.push({ path: 'q', code: 'format' });
  }
  const from = instant('from', input.from);
  const to = instant('to', input.to);
  if (from !== null && to !== null && Temporal.Instant.compare(from, to) >= 0) {
    fields.push({ path: 'to', code: 'range' });
  }
  return {
    view: oneOf('view', input.view, STRIPE_EVENT_VIEWS) ?? 'attention',
    kind: oneOf('kind', input.kind, STRIPE_EVENT_KINDS),
    reference,
    from,
    to,
  };
}

function parseSort(input: StripeEventListInput, fields: Field[]): StripeEventSort {
  const key = input.sort ?? 'received';
  const direction = input.direction ?? 'desc';
  if (!(STRIPE_EVENT_SORT_KEYS as readonly unknown[]).includes(key)) {
    fields.push({ path: 'sort', code: 'value' });
  }
  if (direction !== 'asc' && direction !== 'desc') {
    fields.push({ path: 'direction', code: 'value' });
  }
  return { key: key as StripeEventSort['key'], direction: direction as 'asc' | 'desc' };
}

function parsePaging(input: StripeEventListInput, fields: Field[]): Paging {
  const whole = (path: string, value: unknown, max: number, fallback: number): number => {
    if (value === undefined) return fallback;
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= max) {
      return value;
    }
    fields.push({ path, code: 'range' });
    return fallback;
  };
  const size = (path: 'limit' | 'pageSize') =>
    whole(path, input[path], STRIPE_EVENT_MAX_PAGE_SIZE, STRIPE_EVENT_DEFAULT_PAGE_SIZE);
  if (input.cursor !== undefined || input.limit !== undefined) {
    for (const path of ['page', 'pageSize', 'sort', 'direction'] as const) {
      if (input[path] !== undefined) fields.push({ path, code: 'with-cursor' });
    }
    const after = input.cursor === undefined ? null : decodeCursor(input.cursor);
    if (input.cursor !== undefined && after === null) {
      fields.push({ path: 'cursor', code: 'format' });
    }
    return { kind: 'prev-next', after, limit: size('limit') };
  }
  const page = whole('page', input.page, MAX_PAGED_ROWS, 1);
  const pageSize = size('pageSize');
  if (page * pageSize > MAX_PAGED_ROWS) fields.push({ path: 'page', code: 'too-deep' });
  return { kind: 'pages', page, pageSize };
}

interface RowRights {
  readonly rerun: boolean;
  readonly review: boolean;
}
const NO_RIGHTS: RowRights = { rerun: false, review: false };

const rowOf = (event: ListedStripeEvent, may: RowRights): StripeEventRow => {
  const state = stateOfEvent(event.outcome);
  const actions: StripeEventRowAction[] = ['open'];
  if (may.rerun && state === 'failed') actions.push('rerun');
  if (may.review && needsReview(event)) actions.push('review');
  return {
    eventId: event.eventId,
    kind: kindOfEvent(event.type),
    type: event.type,
    objectId: event.objectId,
    state,
    outcome: event.outcome,
    receivedAt: event.receivedAt,
    tries: event.attempts - event.attemptsBase,
    nextTryAt: state === 'waiting' ? event.nextAttemptAt : null,
    finishedAt: event.processedAt,
    runAgain: event.attemptsBase > 0,
    reviewedAt: event.reviewedAt,
    actions,
  };
};

const rightsOf = async (
  deps: AdminStripeEventDependencies,
  context: CallContext,
): Promise<RowRights> => {
  const held = await heldKeys(context, deps.probes);
  return {
    rerun: held.has(PAYMENTS_STRIPE_EVENT_RERUN.key),
    review: held.has(PAYMENTS_STRIPE_EVENT_REVIEW.key),
  };
};

/** One page of the Market's events, with the count of every view whatever the filter. */
export async function listStripeEvents(
  deps: AdminStripeEventDependencies,
  context: CallContext,
  input: StripeEventListInput,
): Promise<Result<StripeEventPage, StripeEventPageFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const fields: Field[] = [];
  const filter = parseFilter(input ?? {}, fields);
  const paging = parsePaging(input ?? {}, fields);
  const sort: StripeEventSort =
    paging.kind === 'pages'
      ? parseSort(input ?? {}, fields)
      : { key: 'received', direction: 'desc' };
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const { market } = context;
  const window = windowAt(deps.clock.now());

  const read = await deps.unitOfWork.run<
    {
      readonly rows: readonly ListedStripeEvent[];
      readonly total: number | null;
      readonly nextCursor: string | null;
      readonly counts: Readonly<Record<StripeEventView, number>>;
    },
    never
  >(
    market,
    async () => {
      const counts = await deps.events.countByView(market, window);
      if (paging.kind === 'pages') {
        const { page, pageSize } = paging;
        const offset = (page - 1) * pageSize;
        const rows = await deps.events.page(market, filter, window, sort, offset, pageSize);
        const total = await deps.events.count(market, filter, window);
        return ok({ rows, total, nextCursor: null, counts });
      }
      // One row more than asked tells whether a next page exists.
      const { limit, after } = paging;
      const more = await deps.events.page(market, filter, window, sort, 0, limit + 1, after);
      const rows = more.slice(0, limit);
      const last = rows.at(-1);
      const nextCursor = more.length > limit && last !== undefined ? encodeCursor(last) : null;
      return ok({ rows, total: null, nextCursor, counts });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { rows, total, nextCursor, counts } = read.value;
  const may = await rightsOf(deps, context);
  return ok({
    events: rows.map((row) => rowOf(row, may)),
    counts,
    total,
    page: paging.kind === 'pages' ? paging.page : null,
    pageSize: paging.kind === 'pages' ? paging.pageSize : paging.limit,
    nextCursor,
  });
}

// --- one event ---------------------------------------------------------------------------------

export interface StripeEventDetail extends StripeEventRow {
  /** Who ran it again, newest first. */
  readonly reruns: readonly {
    readonly requestedAt: Temporal.Instant;
    readonly requestedBy: Id<'Account'>;
    /** Null when the name cannot be read. */
    readonly requestedByName: string | null;
  }[];
  /** Who reviewed it, and what they wrote down. */
  readonly review: {
    readonly reviewedAt: Temporal.Instant;
    readonly reviewedBy: Id<'Account'>;
    /** Null when the name cannot be read. */
    readonly reviewedByName: string | null;
    readonly note: string;
  } | null;
}

export interface StripeEventInput {
  readonly eventId: unknown;
}

const badId = {
  code: 'validation.failed' as const,
  fields: [{ path: 'eventId', code: 'format' }],
};
const isEventId = (value: unknown): value is string =>
  typeof value === 'string' && STRIPE_EVENT_ID.test(value);

/** One event of the Market, in any state, also one that no view of the list shows. */
export async function viewStripeEvent(
  deps: AdminStripeEventDependencies,
  context: CallContext,
  input: StripeEventInput,
): Promise<Result<StripeEventDetail, StripeEventPageFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const eventId = input?.eventId;
  if (!isEventId(eventId)) return err(badId);
  const { market } = context;
  const read = await deps.unitOfWork.run<
    {
      readonly found: ListedStripeEvent;
      readonly reruns: readonly StripeEventRerun[];
      readonly review: StripeEventReview | null;
    },
    StripeEventPageFailure
  >(
    market,
    async () => {
      const [found] = await deps.events.byIds(market, [eventId]);
      if (found === undefined) return err({ code: 'payments.stripe-event.not-found' });
      return ok({
        found,
        reruns: await deps.events.rerunsOf(market, eventId),
        review: found.reviewedAt === null ? null : await deps.events.reviewOf(market, eventId),
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { found, reruns, review } = read.value;
  const people = [
    ...reruns.map(({ requestedBy }) => requestedBy),
    ...(review === null ? [] : [review.reviewedBy]),
  ];
  const [names, may] = await Promise.all([
    people.length === 0
      ? Promise.resolve(new Map<string, string>())
      : deps.adminNames.namesOf(context, people),
    rightsOf(deps, context),
  ]);
  return ok({
    ...rowOf(found, may),
    reruns: reruns.map(({ requestedAt, requestedBy }) => ({
      requestedAt,
      requestedBy,
      requestedByName: names.get(requestedBy) ?? null,
    })),
    review:
      review === null
        ? null
        : {
            reviewedAt: review.reviewedAt,
            reviewedBy: review.reviewedBy,
            reviewedByName: names.get(review.reviewedBy) ?? null,
            note: review.note,
          },
  });
}

// --- running it again --------------------------------------------------------------------------

export type RerunStripeEventFailure =
  | StripeEventPageFailure
  /** Only an event that was given up can be run again: it waits, or it was settled. */
  | { readonly code: 'payments.stripe-event.not-failed' }
  /** Stripe says that this payment is not a payment of this server's mode for an order of this Market. */
  | { readonly code: 'payments.stripe-event.not-ours' }
  /** Stripe cannot be asked now: nothing was changed. */
  | { readonly code: 'payments.stripe-unavailable' }
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
      /** What the code must be given for. */
      readonly subject: string;
    };

export interface StripeEventQueuedView {
  readonly eventId: string;
  readonly requestedAt: Temporal.Instant;
}

/**
 * What a two-step code is given for: this event and the round that failed, so a code never runs a
 * later failure of the same event again. A digest, because a Stripe id has capital letters.
 */
export const rerunSubject = (eventId: string, attempts: number): string =>
  createHash('sha256').update(`${eventId}:${attempts}`).digest('hex');

/**
 * Puts a failed event back in the worker's queue. For a card payment Stripe is asked first, now
 * (after a day it has forgotten our idempotency keys, so only its own state counts): when it cannot
 * answer, or the payment is not ours, nothing changes. The worker asks again before it acts. The
 * code is spent, the event put back and the audit line written in one unit.
 */
export async function rerunStripeEvent(
  deps: AdminStripeEventDependencies,
  context: CallContext,
  input: StripeEventInput,
): Promise<Result<StripeEventQueuedView, RerunStripeEventFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const eventId = input?.eventId;
  if (!isEventId(eventId)) return err(badId);
  const failed = async (): Promise<Result<ListedStripeEvent, RerunStripeEventFailure>> => {
    const [found] = await deps.events.byIds(market, [eventId]);
    if (found === undefined) return err({ code: 'payments.stripe-event.not-found' });
    return found.outcome === 'failed'
      ? ok(found)
      : err({ code: 'payments.stripe-event.not-failed' });
  };
  const seen = await deps.unitOfWork.run<ListedStripeEvent, RerunStripeEventFailure>(
    market,
    failed,
    { readOnly: true },
  );
  if (!seen.ok) return seen;
  if (isCardPaymentEventType(seen.value.type)) {
    const read = await deps.reader.readPaymentIntent(seen.value.objectId);
    if (!read.ok) {
      return err({
        code:
          read.error.code === 'payment.provider-unavailable'
            ? 'payments.stripe-unavailable'
            : 'payments.stripe-event.not-ours',
      });
    }
    if (ownCardPaymentOrder(read.value, seen.value.objectId, market, deps.liveMode) === null) {
      return err({ code: 'payments.stripe-event.not-ours' });
    }
  }
  return deps.unitOfWork.run<StripeEventQueuedView, RerunStripeEventFailure>(market, async () => {
    const current = await failed();
    if (!current.ok) return current;
    const { type, attempts } = current.value;
    const subject = rerunSubject(eventId, attempts);
    const spent = await deps.stepUp.consume(context, PAYMENTS_STRIPE_EVENT_RERUN.key, subject);
    if (!spent.ok) {
      const { error } = spent;
      if (
        error.code === 'second-factor.required' ||
        error.code === 'second-factor.enrolment-required'
      ) {
        return err({ code: error.code, actionKey: error.actionKey, subject });
      }
      return err({
        code: error.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
      });
    }
    const rerun: StripeEventRerun = {
      id: deps.ids.next<'StripeEventRerun'>(),
      eventId,
      attemptsBefore: attempts,
      requestedBy: actor.accountId,
      requestedAt: deps.clock.now(),
    };
    if (!(await deps.events.putBack(market, rerun))) {
      return err({ code: 'payments.stripe-event.not-failed' });
    }
    await deps.audit.record(
      context,
      StripeEventRerunRequested.entry(rerun.id, {
        after: { kind: kindOfEvent(type), attemptsBefore: attempts },
      }),
    );
    return ok({ eventId, requestedAt: rerun.requestedAt });
  });
}

// --- reviewing it -------------------------------------------------------------------------------

export type ReviewStripeEventFailure =
  | StripeEventPageFailure
  /** Only a refused card payment is reviewed. */
  | { readonly code: 'payments.stripe-event.not-reviewable' }
  /** Another admin was first; their note stands. */
  | { readonly code: 'payments.stripe-event.already-reviewed' };

export interface ReviewStripeEventInput extends StripeEventInput {
  /** What the admin found: 1 to 500 characters. */
  readonly note: unknown;
}

export interface StripeEventReviewedView {
  readonly eventId: string;
  readonly reviewedAt: Temporal.Instant;
}

/**
 * Marks a refused card payment as reviewed, once, with a note: it leaves Needs attention. No money
 * moves and no order changes; what is to be done was done by the admin (a refund in Stripe).
 */
export async function reviewStripeEvent(
  deps: AdminStripeEventDependencies,
  context: CallContext,
  input: ReviewStripeEventInput,
): Promise<Result<StripeEventReviewedView, ReviewStripeEventFailure>> {
  const { actor, market } = context;
  if (actor.kind !== 'authenticated' || !isPlatformAdminActor(actor)) {
    return err({ code: 'access.denied' });
  }
  const eventId = input?.eventId;
  if (!isEventId(eventId)) return err(badId);
  const parsed = parseReviewNote(input.note);
  if ('code' in parsed) {
    return err({ code: 'validation.failed', fields: [{ path: 'note', code: parsed.code }] });
  }
  return deps.unitOfWork.run<StripeEventReviewedView, ReviewStripeEventFailure>(
    market,
    async () => {
      const [found] = await deps.events.byIds(market, [eventId]);
      if (found === undefined) return err({ code: 'payments.stripe-event.not-found' });
      if (found.reviewedAt !== null) return err({ code: 'payments.stripe-event.already-reviewed' });
      if (!needsReview(found)) return err({ code: 'payments.stripe-event.not-reviewable' });
      const review: StripeEventReview = {
        id: deps.ids.next<'StripeEventReview'>(),
        eventId,
        note: parsed.note,
        reviewedBy: actor.accountId,
        reviewedAt: deps.clock.now(),
      };
      if (!(await deps.events.addReview(market, review))) {
        return err({ code: 'payments.stripe-event.already-reviewed' });
      }
      await deps.audit.record(
        context,
        StripeEventReviewed.entry(review.id, { after: { kind: kindOfEvent(found.type) } }),
      );
      return ok({ eventId, reviewedAt: review.reviewedAt });
    },
  );
}

// --- the export --------------------------------------------------------------------------------

export interface StripeEventExportInput extends StripeEventListInput {
  readonly format?: unknown;
  readonly columns?: unknown;
  readonly ids?: unknown;
}

export type StripeEventExportFailure = StripeEventPageFailure | ExportInputFailure | ExportTooLarge;

const EXPORT_KEYS = new Set([
  'format',
  'columns',
  'ids',
  'view',
  'kind',
  'q',
  'from',
  'to',
  'sort',
  'direction',
]);

const BASE_HEADERS = [
  'Event ID',
  'About',
  'State',
  'Result',
  'Tries',
  'Received (UTC)',
  'Already run again',
  'Reviewed (UTC)',
];
const HEADERS: Readonly<Record<StripeEventExportColumn, string>> = {
  type: 'Type at Stripe',
  object: 'Stripe ID',
  'next-try': 'Next try (UTC)',
  finished: 'Ended (UTC)',
};

/** The words of the page itself (stripe-events in apps/admin/messages/en.json). */
const KIND_LABELS: Readonly<Record<StripeEventKind, string>> = {
  'card-payment': 'Card payment',
  dispute: 'Dispute',
  transfer: 'Transfer to a seller',
  'payout-account': 'Payout account',
};
const STATE_LABELS: Readonly<Record<StripeEventState, string>> = {
  waiting: 'Waiting',
  failed: 'Failed',
  refused: 'Refused',
  done: 'Done',
};
const OUTCOME_LABELS: Readonly<Record<EventOutcome, string>> = {
  confirmed: 'The order was confirmed',
  'already-confirmed': 'The order was already confirmed',
  'other-market': 'It belongs to another market, so there was nothing to do',
  voided: 'This payment was cancelled or given back. We kept no money from it.',
  cancelled: 'The order was cancelled',
  ignored: 'There was nothing to do',
  rejected: 'It does not fit this market or the order, so nothing was changed',
  'account-updated': 'The payout account was updated',
  'dispute-recorded': 'The dispute was updated',
  'transfer-recorded': 'The transfer was updated',
  failed: 'We gave up after the last try',
};

/** Up to 10,000 events: the chosen `ids` (at most 200) or what the list's query matches. */
export async function exportStripeEvents(
  deps: AdminStripeEventDependencies,
  context: CallContext,
  input: StripeEventExportInput,
): Promise<Result<ExportFile, StripeEventExportFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const unknown = Object.keys(input ?? {}).find((key) => !EXPORT_KEYS.has(key));
  if (unknown !== undefined) {
    return err({ code: 'validation.failed', fields: [{ path: unknown, code: 'unknown' }] });
  }
  const format = parseExportFormat(input.format);
  if (!format.ok) return format;
  const columns = parseExportColumns(input.columns, STRIPE_EVENT_EXPORT_COLUMNS);
  if (!columns.ok) return columns;
  const { market } = context;
  const now = deps.clock.now();

  let rows: readonly ListedStripeEvent[];
  if (given(input.ids)) {
    if (typeof input.ids !== 'string') {
      return err({ code: 'validation.failed', fields: [{ path: 'ids', code: 'type' }] });
    }
    const listed = parseExportIds(input.ids, STRIPE_EVENT_EXPORT_MAX_IDS, (part) =>
      isEventId(part.trim()) ? part.trim() : null,
    );
    if (!listed.ok) return listed;
    const wanted = [...new Set(listed.value)];
    const found = await deps.unitOfWork.run<readonly ListedStripeEvent[], never>(
      market,
      async () => ok(await deps.events.byIds(market, wanted)),
      { readOnly: true },
    );
    if (!found.ok) return found;
    const byId = new Map(found.value.map((row) => [row.eventId, row]));
    if (byId.size !== wanted.length) return err({ code: 'payments.stripe-event.not-found' });
    rows = wanted.map((id) => byId.get(id)!);
  } else {
    const fields: Field[] = [];
    const filter = parseFilter(input, fields);
    const sort = parseSort(input, fields);
    if (fields.length > 0) return err({ code: 'validation.failed', fields });
    const window = windowAt(now);
    const picked = await deps.unitOfWork.run<
      { readonly found: readonly ListedStripeEvent[]; readonly total: number },
      never
    >(
      market,
      async () => {
        const most = LIST_EXPORT_MAX_ROWS + 1;
        const found = await deps.events.page(market, filter, window, sort, 0, most);
        const all = found.length < most;
        return ok({
          found,
          total: all ? found.length : await deps.events.count(market, filter, window),
        });
      },
      { readOnly: true },
    );
    if (!picked.ok) return picked;
    const size = checkExportSize(picked.value.found.length, picked.value.total);
    if (!size.ok) return size;
    rows = picked.value.found;
  }
  return ok(
    buildExportFile({
      format: format.value,
      baseName: 'stripe-events',
      sheetName: 'Stripe events',
      day: now.toString().slice(0, 10),
      groups: exportRows(rows, columns.value),
      sheetWriter: deps.sheetWriter,
    }),
  );
}

function cellOf(column: StripeEventExportColumn, row: StripeEventRow): ExportCell {
  switch (column) {
    case 'type':
      return row.type;
    case 'object':
      return row.objectId;
    case 'next-try':
      return row.nextTryAt?.toString() ?? '';
    case 'finished':
      return row.finishedAt?.toString() ?? '';
  }
}

/** The rows are ids, words and times only, so the most of them fit in memory. */
async function* exportRows(
  events: readonly ListedStripeEvent[],
  columns: readonly StripeEventExportColumn[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  // Nothing is read here; the file writer takes its rows as an async iterable.
  yield await Promise.resolve([[...BASE_HEADERS, ...columns.map((column) => HEADERS[column])]]);
  for (let start = 0; start < events.length; start += EXPORT_CHUNK) {
    yield events.slice(start, start + EXPORT_CHUNK).map((event) => {
      const row = rowOf(event, NO_RIGHTS);
      return [
        row.eventId,
        KIND_LABELS[row.kind],
        STATE_LABELS[row.state],
        row.outcome === null ? '' : (OUTCOME_LABELS[row.outcome as EventOutcome] ?? 'Unknown'),
        row.tries,
        row.receivedAt.toString(),
        row.runAgain ? 'yes' : 'no',
        row.reviewedAt?.toString() ?? '',
        ...columns.map((column) => cellOf(column, row)),
      ];
    });
  }
}
