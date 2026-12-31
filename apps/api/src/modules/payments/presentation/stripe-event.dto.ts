import { ApiProperty } from '@nestjs/swagger';
import type {
  StripeEventPage,
  StripeEventRow,
} from '../application/use-cases/list-stripe-events.use-case';
import type { StripeEventQueuedView } from '../application/use-cases/rerun-stripe-event.use-case';
import type { StripeEventReviewedView } from '../application/use-cases/review-stripe-event.use-case';
import type { StripeEventDetail } from '../application/use-cases/view-stripe-event.use-case';
import {
  REVIEW_NOTE_MAX_LENGTH,
  STRIPE_EVENT_KINDS,
  STRIPE_EVENT_STATES,
} from '../domain/stripe-event-list';

// Bodies of the Stripe event routes (accounting 1.5). Ids, words, counts and instants, and an
// admin's own note: never a buyer, a card, an amount or an answer of Stripe.

class StripeEventBody {
  @ApiProperty({ description: 'evt_...' }) eventId!: string;
  @ApiProperty({ enum: STRIPE_EVENT_KINDS }) kind!: string;
  @ApiProperty({ description: "Stripe's event type." }) type!: string;
  @ApiProperty({ description: 'The PaymentIntent, dispute, transfer or account it is about.' })
  objectId!: string;
  @ApiProperty({ enum: STRIPE_EVENT_STATES }) state!: string;
  @ApiProperty({ nullable: true, type: String, description: 'How it ended; null while it waits.' })
  outcome!: string | null;
  @ApiProperty({ format: 'date-time' }) receivedAt!: string;
  @ApiProperty({ description: 'Tries since it was received, or since it was last run again.' })
  tries!: number;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) nextTryAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) finishedAt!: string | null;
  @ApiProperty({ description: 'An admin ran it again at least once.' }) runAgain!: boolean;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'A refused card payment: when an admin reviewed it.',
  })
  reviewedAt!: string | null;
  @ApiProperty({ isArray: true, enum: ['open', 'rerun', 'review'] }) actions!: string[];
}

const event = (row: StripeEventRow): StripeEventBody => ({
  eventId: row.eventId,
  kind: row.kind,
  type: row.type,
  objectId: row.objectId,
  state: row.state,
  outcome: row.outcome,
  receivedAt: row.receivedAt.toString(),
  tries: row.tries,
  nextTryAt: row.nextTryAt?.toString() ?? null,
  finishedAt: row.finishedAt?.toString() ?? null,
  runAgain: row.runAgain,
  reviewedAt: row.reviewedAt?.toString() ?? null,
  actions: [...row.actions],
});

class StripeEventCountsBody {
  @ApiProperty() attention!: number;
  @ApiProperty() failed!: number;
  @ApiProperty() waiting!: number;
  @ApiProperty() refused!: number;
  @ApiProperty() rerun!: number;
}

export class StripeEventListBody {
  @ApiProperty({
    type: StripeEventCountsBody,
    description: 'The number per view for the Market, whatever the filter.',
  })
  counts!: StripeEventCountsBody;
  @ApiProperty({ type: [StripeEventBody] }) events!: StripeEventBody[];
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers: the events that match. Previous/Next: null.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Page numbers: the page; else null.' })
  page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export const stripeEventListBody = (page: StripeEventPage): StripeEventListBody => ({
  ...page,
  counts: { ...page.counts },
  events: page.events.map(event),
});

class StripeEventRerunBody {
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ format: 'uuid' }) requestedBy!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  requestedByName!: string | null;
}

class StripeEventReviewBody {
  @ApiProperty({ format: 'date-time' }) reviewedAt!: string;
  @ApiProperty({ format: 'uuid' }) reviewedBy!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  reviewedByName!: string | null;
  @ApiProperty() note!: string;
}

export class StripeEventDetailBody extends StripeEventBody {
  @ApiProperty({ type: [StripeEventRerunBody], description: 'Newest first.' })
  reruns!: StripeEventRerunBody[];
  @ApiProperty({ nullable: true, type: StripeEventReviewBody })
  review!: StripeEventReviewBody | null;
}

export const stripeEventDetailBody = (detail: StripeEventDetail): StripeEventDetailBody => ({
  ...event(detail),
  reruns: detail.reruns.map((rerun) => ({ ...rerun, requestedAt: rerun.requestedAt.toString() })),
  review:
    detail.review === null
      ? null
      : { ...detail.review, reviewedAt: detail.review.reviewedAt.toString() },
});

export class StripeEventQueuedBody {
  @ApiProperty() eventId!: string;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
}

export const stripeEventQueuedBody = (queued: StripeEventQueuedView): StripeEventQueuedBody => ({
  eventId: queued.eventId,
  requestedAt: queued.requestedAt.toString(),
});

export class ReviewStripeEventBody {
  @ApiProperty({
    minLength: 1,
    maxLength: REVIEW_NOTE_MAX_LENGTH,
    description: 'What the admin found and did. No card or buyer details.',
  })
  note!: string;
}

export class StripeEventReviewedBody {
  @ApiProperty() eventId!: string;
  @ApiProperty({ format: 'date-time' }) reviewedAt!: string;
}

export const stripeEventReviewedBody = (
  view: StripeEventReviewedView,
): StripeEventReviewedBody => ({
  eventId: view.eventId,
  reviewedAt: view.reviewedAt.toString(),
});
