// @vitest-environment jsdom
import { NavBadgeProvider, useNavBadges } from '@mondapac/ui';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { adminNav } from '../nav.ts';
import {
  DIET_REVIEWS_BADGE_PATH,
  INBOX_BADGE_SOURCES,
  inboxBadgesFromQueues,
  workQueueBadge,
  offerReviewsBadge,
  offerReviewsTotalBadge,
  ordersNeedsActionBadge,
  SHIPMENTS_COURIER_PATH,
  shipmentsBadge,
  withIssuerRequests,
} from './inbox-badges.ts';
import { InboxNavBadges } from './inbox-badges.tsx';

const call = vi.mocked(callApi);
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });
const queue = (key: string, count: number, overdue = 0, status = 'ok') => ({
  key,
  level: 'review',
  status,
  count,
  overdue,
});
const answer = (queues: ReturnType<typeof queue>[]) => ({
  panel: 'admin' as const,
  generatedAt: 'x',
  queues,
});

function Show() {
  const badges = useNavBadges();
  return (
    <>
      <output>
        {INBOX_BADGE_SOURCES.map(
          (s) => `${s}=${badges[s]?.count ?? '-'}/${badges[s]?.tone ?? '-'}`,
        ).join(';')}
      </output>
      <p data-testid="disputes-words">{badges['disputes']?.label}</p>
    </>
  );
}

function mount(workQueue: boolean, offerReviews: boolean, issuerRequests = false) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NavBadgeProvider>
        <InboxNavBadges
          workQueue={workQueue}
          offerReviews={offerReviews}
          issuerRequests={issuerRequests}
        />
        <Show />
      </NavBadgeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

/** The sources of items outside the Inbox: Sales, Fulfilment and Accounting. */
const OTHER_GROUPS: readonly string[] = [
  'shipments',
  'orders',
  'payouts',
  'held-money',
  'disputes',
  'store-credit',
  'money-checks',
  'stripe-events',
];

describe('Inbox menu items', () => {
  it('every Inbox item has a counter source (System requests keep their own)', () => {
    const sources = adminNav.items
      .filter((item) => item.group === 'inbox' && item.id !== 'system-requests')
      .map((item) => item.badgeSource);
    expect(sources.sort()).toEqual(
      INBOX_BADGE_SOURCES.filter((source) => !OTHER_GROUPS.includes(source)).sort(),
    );
  });

  it('puts Work queue first in the Inbox, with the queue-count badge', () => {
    const inbox = adminNav.items.filter((item) => item.group === 'inbox');
    expect(inbox[0]?.id).toBe('work-queue');
    expect(inbox[0]?.href).toBe('/work-queue');
    expect(inbox[0]?.badgeSource).toBe('work-queue');
  });

  it('gives Held money under Accounting the count of active payout holds', () => {
    expect(adminNav.items.find((item) => item.id === 'held-money')?.badgeSource).toBe('held-money');
    expect(inboxBadgesFromQueues(answer([queue('commission-payouts.payout-holds', 5, 2)]))).toEqual(
      { 'held-money': { count: 5, overdue: 2 } },
    );
  });

  it('gives Shipments under Sales the counter of its admin queues', () => {
    const shipments = adminNav.items.find((item) => item.id === 'shipments');
    expect(shipments?.badgeSource).toBe('shipments');
  });
});

describe('Accounting menu items', () => {
  it('give Payouts, Held money, Disputes, Money checks, Stripe events and Store credit a counter, and the Overview, Seller accounts, Ledger and Month end none', () => {
    const accounting = adminNav.items.filter((item) => item.group === 'accounting');
    expect(accounting.map((item) => [item.id, item.badgeSource])).toEqual([
      ['accounting-overview', undefined],
      ['payouts', 'payouts'],
      ['held-money', 'held-money'],
      ['payout-accounts', undefined],
      ['disputes', 'disputes'],
      ['money-checks', 'money-checks'],
      ['stripe-events', 'stripe-events'],
      ['store-credit', 'store-credit'],
      ['ledger', undefined],
      ['month-end', undefined],
    ]);
  });

  it('count from the one work-queue read, in the words of their queue', async () => {
    call.mockImplementation((_m, path) =>
      Promise.resolve(
        ok(
          path.startsWith('dashboard/')
            ? answer([
                queue('commission-payouts.payouts-to-approve', 2),
                queue('commission-payouts.disputes-due', 3, 1),
                queue('commission-payouts.failed-payouts', 8),
                queue('wallet.credit-requests', 4, 0, 'error'),
              ])
            : {},
        ),
      ),
    );
    mount(true, false);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain(
        'payouts=2/info;held-money=-/-;disputes=3/critical;store-credit=-/-;money-checks=-/-;stripe-events=-/-',
      ),
    );
    expect(screen.getByTestId('disputes-words').textContent).toBe(
      '3 disputes due within 24 hours, 1 of them overdue',
    );
  });
});

describe('inboxBadgesFromQueues', () => {
  it('adds the catalogue queues, marks overdue, and drops zero, failed and malformed queues', () => {
    const found = inboxBadgesFromQueues(
      answer([
        queue('sellers.applications', 4, 1),
        queue('sellers.tax-checks', 2, 1),
        queue('certification.seller-certificates', 0),
        queue('catalog.pending-revisions', 2),
        queue('catalog.pending-offers', 3, 1),
        queue('pricing.price-holds', 5, 0, 'error'),
        queue('catalog.brand-merges', 9),
      ]),
    );
    expect(found).toEqual({
      'inbox-seller-requests': { count: 4, overdue: 1 },
      'inbox-tax-checks': { count: 2, overdue: 1 },
      'inbox-review-queue': { count: 5, overdue: 1 },
    });
  });

  it('gives nothing for a body that is not a list', () => {
    expect(inboxBadgesFromQueues({ queues: null } as never)).toEqual({});
  });
});

describe('offerReviewsBadge', () => {
  it('uses totalOpen only when it is a positive whole number', () => {
    expect(offerReviewsBadge({ totalOpen: 7 })).toEqual({ count: 7, overdue: 0 });
    expect(offerReviewsBadge({ totalOpen: 0 })).toBeNull();
    expect(offerReviewsBadge({ totalOpen: '7' })).toBeNull();
    expect(offerReviewsBadge({})).toBeNull();
  });
});

describe('offerReviewsTotalBadge', () => {
  it('adds first publications, held edits and post-publication reviews', () => {
    expect(
      offerReviewsTotalBadge({
        first: { totals: { 'offer-first-publication': 3 } },
        edits: { totalPending: 26 },
        after: { totalOpen: 2 },
      }),
    ).toEqual({ count: 31, overdue: 0 });
  });

  it('counts held edits alone and ignores a failed or malformed tab', () => {
    expect(
      offerReviewsTotalBadge({ first: null, edits: { totalPending: 26 }, after: null }),
    ).toEqual({
      count: 26,
      overdue: 0,
    });
    expect(
      offerReviewsTotalBadge({ edits: { totalPending: '26' }, after: { totalOpen: -1 } }),
    ).toBeNull();
    expect(offerReviewsTotalBadge({})).toBeNull();
  });
});

describe('ordersNeedsActionBadge', () => {
  it('uses the Needs action count only when it is a positive whole number', () => {
    expect(ordersNeedsActionBadge({ stages: { 'needs-action': 7 } })).toEqual({
      count: 7,
      overdue: 0,
    });
    expect(ordersNeedsActionBadge({ stages: { 'needs-action': 0 } })).toBeNull();
    expect(ordersNeedsActionBadge({ stages: { 'needs-action': '7' } })).toBeNull();
    expect(ordersNeedsActionBadge({})).toBeNull();
  });
});

describe('withIssuerRequests', () => {
  it('adds the open issuer requests to the certificate queue and keeps its overdue', () => {
    expect(withIssuerRequests({ count: 2, overdue: 1 }, { total: 4 })).toEqual({
      count: 6,
      overdue: 1,
    });
  });

  it('shows the issuer requests when no certificate waits, and nothing for 0 or a bad body', () => {
    expect(withIssuerRequests(undefined, { total: 4 })).toEqual({ count: 4, overdue: 0 });
    expect(withIssuerRequests(undefined, { total: 0 })).toBeNull();
    expect(withIssuerRequests(undefined, { total: null })).toBeNull();
    expect(withIssuerRequests(undefined, null)).toBeNull();
  });
});

describe('InboxNavBadges', () => {
  it('counts issuer requests and held edits in their menu items (BUG-053)', async () => {
    call.mockImplementation((_m, path) => {
      if (path.startsWith('dashboard/')) return Promise.resolve(ok(answer([])));
      if (path.startsWith('certification/')) return Promise.resolve(ok({ total: 4 }));
      if (path.startsWith('catalog/admin/offer-changes')) {
        return Promise.resolve(ok({ totalPending: 26 }));
      }
      if (path.startsWith('catalog/admin/review-queue')) {
        return Promise.resolve(ok({ totals: { 'offer-first-publication': 0 } }));
      }
      return Promise.resolve(ok({ totalOpen: 0 }));
    });
    mount(true, true, true);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'work-queue=-/-;inbox-seller-requests=-/-;inbox-tax-checks=-/-;inbox-certificates=4/info;inbox-review-queue=-/-;inbox-price-holds=-/-;inbox-offer-reviews=26/info;inbox-diet-reviews=-/-;shipments=-/-;orders=-/-;payouts=-/-;held-money=-/-;disputes=-/-;store-credit=-/-;money-checks=-/-;stripe-events=-/-',
      ),
    );
  });

  it('shows Waiting for courier plus Problems on Shipments, critical when a delivery has a problem', async () => {
    call.mockImplementation((_m, path) =>
      Promise.resolve(
        ok(
          path.startsWith('ordering/admin/shipments')
            ? { counts: { courier: { waiting: 4, problems: 3, booked: 5, all: 52 } } }
            : path.startsWith('dashboard/')
              ? answer([queue('ordering.late-deliveries', 9, 9)])
              : { totalOpen: 0 },
        ),
      ),
    );
    mount(true, false);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('shipments=7/critical'),
    );
    expect(call).toHaveBeenCalledWith('GET', SHIPMENTS_COURIER_PATH);
  });

  it('shows Shipments as info when only parcels are waiting, and none when nothing is', () => {
    expect(shipmentsBadge({ counts: { courier: { waiting: 2, problems: 0 } } })).toEqual({
      count: 2,
      overdue: 0,
    });
    expect(shipmentsBadge({ counts: { courier: { waiting: 0, problems: 0 } } })).toBeNull();
    expect(shipmentsBadge({ counts: { courier: { waiting: 'x', problems: 1 } } })).toBeNull();
    expect(shipmentsBadge({})).toBeNull();
  });

  it('shows the Needs action orders on the Orders item', async () => {
    call.mockImplementation((_m, path) =>
      Promise.resolve(
        ok(
          path.startsWith('ordering/')
            ? { stages: { 'needs-action': 7, all: 20 } }
            : path.startsWith('dashboard/')
              ? answer([])
              : { totalOpen: 0 },
        ),
      ),
    );
    mount(true, false);
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('orders=7/info'));
  });

  it('never calls the API without a permission', () => {
    mount(false, false);
    expect(call).not.toHaveBeenCalled();
  });

  it('shows each count on its own item, critical when overdue', async () => {
    call.mockImplementation((_m, path) =>
      Promise.resolve(
        ok(
          path.startsWith('dashboard/')
            ? answer([queue('sellers.applications', 4, 1), queue('pricing.price-holds', 2)])
            : { totalOpen: 6 },
        ),
      ),
    );
    mount(true, true);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'work-queue=2/critical;inbox-seller-requests=4/critical;inbox-tax-checks=-/-;inbox-certificates=-/-;inbox-review-queue=-/-;inbox-price-holds=2/info;inbox-offer-reviews=6/info;inbox-diet-reviews=6/info;shipments=-/-;orders=-/-;payouts=-/-;held-money=-/-;disputes=-/-;store-credit=-/-;money-checks=-/-;stripe-events=-/-',
      ),
    );
    expect(call).toHaveBeenCalledWith('GET', DIET_REVIEWS_BADGE_PATH);
  });

  it('shows nothing when a read fails', async () => {
    call.mockResolvedValue({
      ok: false as const,
      failure: { status: 500, code: 'x' },
    });
    mount(true, true);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(7));
    expect(screen.getByRole('status').textContent).not.toMatch(/=\d/);
  });
});

describe('workQueueBadge', () => {
  it('counts the queues that need action, marks overdue, none when all clear', () => {
    const badge = workQueueBadge(
      answer([
        queue('sellers.applications', 4, 1),
        queue('certification.seller-certificates', 0),
        queue('catalog.pending-revisions', 2),
      ]),
    );
    expect(badge).toEqual({ count: 2, overdue: 1 });
    expect(workQueueBadge(answer([queue('sellers.applications', 0)]))).toBeNull();
  });
});
