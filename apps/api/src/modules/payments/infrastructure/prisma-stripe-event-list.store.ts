import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PaymentsStripeEvent, Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { MAX_ATTEMPTS } from '../application/ports/stripe-event-inbox';
import type {
  AttentionWindow,
  StripeEventListStore,
} from '../application/ports/stripe-event-list.store';
import {
  STRIPE_EVENT_TYPE_PREFIXES,
  STRIPE_EVENT_VIEWS,
  type ListedStripeEvent,
  type StripeEventCursor,
  type StripeEventFilter,
  type StripeEventRerun,
  type StripeEventReview,
  type StripeEventSort,
  type StripeEventView,
} from '../domain/stripe-event-list';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

type Row = PaymentsStripeEvent & { readonly review: { readonly reviewedAt: Date } | null };
const include = { review: { select: { reviewedAt: true } } } as const;

type Where = Prisma.PaymentsStripeEventWhereInput;

/**
 * The refused card payments no admin has reviewed are few and found by the index of the view Refused.
 * The failed half reads the failed events or the recently processed ones, whichever are fewer. A failed one counts from when it was given up, so an
 * old event that is run again and fails again is here too. The dashboard's queue counts the same events.
 */
export const attentionWhere = ({ staleBefore, failedSince }: AttentionWindow): Where => ({
  OR: [
    { processedAt: null, receivedAt: { lt: toDate(staleBefore) } },
    { outcome: 'failed', processedAt: { gte: toDate(failedSince) } },
    {
      outcome: 'rejected',
      review: { is: null },
      OR: STRIPE_EVENT_TYPE_PREFIXES['card-payment'].map((prefix) => ({
        type: { startsWith: prefix },
      })),
    },
  ],
});

const viewWhere = (view: StripeEventView, window: AttentionWindow): Where => {
  switch (view) {
    case 'attention':
      return attentionWhere(window);
    case 'failed':
      return { outcome: 'failed' };
    case 'waiting':
      return { processedAt: null };
    case 'refused':
      return { outcome: 'rejected' };
    case 'rerun':
      return { attemptsBase: { gt: 0 } };
  }
};

function where(market: MarketContext, filter: StripeEventFilter, window: AttentionWindow): Where {
  const { kind, reference, from, to } = filter;
  const and: Where[] = [viewWhere(filter.view, window)];
  if (kind !== null) {
    and.push({
      OR: STRIPE_EVENT_TYPE_PREFIXES[kind].map((prefix) => ({ type: { startsWith: prefix } })),
    });
  }
  if (reference !== null) {
    and.push(reference.startsWith('evt_') ? { eventId: reference } : { objectId: reference });
  }
  if (from !== null) and.push({ receivedAt: { gte: toDate(from) } });
  if (to !== null) and.push({ receivedAt: { lt: toDate(to) } });
  return { marketId: market.marketId, AND: and };
}

const toListed = (row: Row): ListedStripeEvent => ({
  eventId: row.eventId,
  type: row.type,
  objectId: row.objectId,
  receivedAt: toInstant(row.receivedAt),
  attempts: row.attempts,
  attemptsBase: row.attemptsBase,
  nextAttemptAt: toInstant(row.nextAttemptAt),
  processedAt: row.processedAt === null ? null : toInstant(row.processedAt),
  outcome: row.outcome,
  reviewedAt: row.review === null ? null : toInstant(row.review.reviewedAt),
});

/** {@link StripeEventListStore} on `payments.stripe_events`, `stripe_event_reruns` and `stripe_event_reviews`. */
export class PrismaStripeEventListStore implements StripeEventListStore {
  constructor(private readonly prisma: PrismaService) {}

  private events(market: MarketContext) {
    return this.prisma.tx(market).paymentsStripeEvent;
  }

  async page(
    market: MarketContext,
    filter: StripeEventFilter,
    window: AttentionWindow,
    { direction }: StripeEventSort,
    offset: number,
    limit: number,
    after: StripeEventCursor | null = null,
  ) {
    const base = where(market, filter, window);
    const rows = await this.events(market).findMany({
      where:
        after === null
          ? base
          : {
              marketId: market.marketId,
              AND: [
                base,
                // The plain bound lets the index start at the cursor; the OR keeps the tie order.
                { receivedAt: { lte: toDate(after.receivedAt) } },
                {
                  OR: [
                    { receivedAt: { lt: toDate(after.receivedAt) } },
                    { receivedAt: toDate(after.receivedAt), eventId: { lt: after.eventId } },
                  ],
                },
              ],
            },
      orderBy: [{ receivedAt: direction }, { eventId: direction }],
      include,
      skip: offset,
      take: limit,
    });
    return rows.map(toListed);
  }

  count(market: MarketContext, filter: StripeEventFilter, window: AttentionWindow) {
    return this.events(market).count({ where: where(market, filter, window) });
  }

  async countByView(market: MarketContext, window: AttentionWindow) {
    const counts = await Promise.all(
      STRIPE_EVENT_VIEWS.map((view) =>
        this.events(market).count({
          where: { marketId: market.marketId, ...viewWhere(view, window) },
        }),
      ),
    );
    return Object.fromEntries(
      STRIPE_EVENT_VIEWS.map((view, index) => [view, counts[index]!]),
    ) as Record<StripeEventView, number>;
  }

  async byIds(market: MarketContext, eventIds: readonly string[]) {
    if (eventIds.length === 0) return [];
    const rows = await this.events(market).findMany({
      where: { marketId: market.marketId, eventId: { in: [...eventIds] } },
      include,
    });
    return rows.map(toListed);
  }

  async rerunsOf(market: MarketContext, eventId: string) {
    const rows = await this.prisma.tx(market).paymentsStripeEventRerun.findMany({
      where: { marketId: market.marketId, eventId },
      orderBy: { attemptsBefore: 'desc' },
    });
    return rows.map((row) => ({
      id: row.id as Id<'StripeEventRerun'>,
      eventId: row.eventId,
      attemptsBefore: row.attemptsBefore,
      requestedBy: row.requestedBy as Id<'Account'>,
      requestedAt: toInstant(row.requestedAt),
    }));
  }

  async putBack(market: MarketContext, rerun: StripeEventRerun) {
    const base = Math.max(rerun.attemptsBefore, MAX_ATTEMPTS) + 1;
    const { count } = await this.events(market).updateMany({
      where: {
        marketId: market.marketId,
        eventId: rerun.eventId,
        outcome: 'failed',
        attempts: rerun.attemptsBefore,
      },
      data: {
        attempts: base,
        attemptsBase: base,
        nextAttemptAt: toDate(rerun.requestedAt),
        processedAt: null,
        outcome: null,
      },
    });
    if (count !== 1) return false;
    await this.prisma.tx(market).paymentsStripeEventRerun.create({
      data: {
        id: rerun.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        eventId: rerun.eventId,
        attemptsBefore: rerun.attemptsBefore,
        requestedBy: rerun.requestedBy,
        requestedAt: toDate(rerun.requestedAt),
      },
    });
    return true;
  }

  async reviewOf(market: MarketContext, eventId: string) {
    const row = await this.prisma.tx(market).paymentsStripeEventReview.findUnique({
      where: { marketId_eventId: { marketId: market.marketId, eventId } },
    });
    return row === null
      ? null
      : {
          id: row.id as Id<'StripeEventReview'>,
          eventId: row.eventId,
          note: row.note,
          reviewedBy: row.reviewedBy as Id<'Account'>,
          reviewedAt: toInstant(row.reviewedAt),
        };
  }

  async addReview(market: MarketContext, review: StripeEventReview) {
    const { count } = await this.prisma.tx(market).paymentsStripeEventReview.createMany({
      data: [
        {
          id: review.id,
          marketId: market.marketId,
          tenantId: market.tenantId,
          eventId: review.eventId,
          note: review.note,
          reviewedBy: review.reviewedBy,
          reviewedAt: toDate(review.reviewedAt),
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
