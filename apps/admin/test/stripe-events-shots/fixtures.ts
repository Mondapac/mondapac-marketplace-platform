import type { EventDetail, EventRow } from '../../src/stripe-events/types.ts';

const failed: EventRow = {
  eventId: 'evt_1Qw8RtLkdIwHu7ixUv3nT5bA',
  kind: 'card-payment',
  type: 'payment_intent.amount_capturable_updated',
  objectId: 'pi_3Qw8RsLkdIwHu7ix0hYpZc2D',
  state: 'failed',
  outcome: 'failed',
  receivedAt: '2026-12-26T21:14:00Z',
  tries: 12,
  nextTryAt: null,
  finishedAt: '2026-12-27T00:41:00Z',
  runAgain: false,
  reviewedAt: null,
  actions: ['open', 'rerun'],
};

const refused: EventRow = {
  ...failed,
  eventId: 'evt_1Qx1ZaLkdIwHu7ixT5bNc9kR',
  type: 'payment_intent.succeeded',
  objectId: 'pi_3Qx1ZbLkdIwHu7ix1mWrQe7L',
  state: 'refused',
  outcome: 'rejected',
  receivedAt: '2026-12-26T18:02:00Z',
  tries: 1,
  finishedAt: '2026-12-26T18:02:00Z',
  actions: ['open', 'review'],
};

export const events: readonly EventRow[] = [
  failed,
  {
    ...failed,
    eventId: 'evt_1Qw7KpLkdIwHu7ixR9mWf0eX',
    kind: 'dispute',
    type: 'charge.dispute.created',
    objectId: 'dp_1Pq7KnLkdIwHu7ixGt4sJv8C',
    state: 'waiting',
    outcome: null,
    receivedAt: '2026-12-26T19:30:00Z',
    tries: 9,
    nextTryAt: '2026-12-26T21:44:00Z',
    finishedAt: null,
    actions: ['open'],
  },
  {
    ...failed,
    eventId: 'evt_1Qv2BcLkdIwHu7ixM6aDq1yP',
    kind: 'payout-account',
    type: 'account.updated',
    objectId: 'acct_1PzT4eLkdIwHu7ix',
    receivedAt: '2026-12-24T03:05:00Z',
    runAgain: true,
  },
  {
    ...failed,
    eventId: 'evt_1Qu5XsLkdIwHu7ixE2jVo7hN',
    kind: 'transfer',
    type: 'transfer.reversed',
    objectId: 'tr_1Qu5XrLkdIwHu7ixB8kSm3wZ',
    receivedAt: '2026-12-22T11:52:00Z',
  },
  refused,
];

export const detail: EventDetail = {
  ...failed,
  runAgain: true,
  reruns: [
    {
      requestedAt: '2026-12-26T21:20:00Z',
      requestedBy: '01990000-0000-7000-8000-000000000001',
      requestedByName: 'Sara Ahmadi',
    },
  ],
  review: null,
};

export const refusedDetail: EventDetail = { ...refused, reruns: [], review: null };

export const reviewedDetail: EventDetail = {
  ...refused,
  actions: ['open'],
  reviewedAt: '2026-12-27T00:10:00Z',
  reruns: [],
  review: {
    reviewedAt: '2026-12-27T00:10:00Z',
    reviewedBy: '01990000-0000-7000-8000-000000000001',
    reviewedByName: 'Sara Ahmadi',
    note: 'The money was taken, but the order is not ours any more. Gave all of it back in the Stripe Dashboard.',
  },
};
