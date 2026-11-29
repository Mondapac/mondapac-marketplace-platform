// @vitest-environment jsdom
import { NavBadgeProvider, useNavBadges } from '@mondapac/ui';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { adminNav } from '../nav.ts';
import { INBOX_BADGE_SOURCES, inboxBadgesFromQueues, offerReviewsBadge } from './inbox-badges.ts';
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
    <output>
      {INBOX_BADGE_SOURCES.map(
        (s) => `${s}=${badges[s]?.count ?? '-'}/${badges[s]?.tone ?? '-'}`,
      ).join(';')}
    </output>
  );
}

function mount(workQueue: boolean, offerReviews: boolean) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <NavBadgeProvider>
        <InboxNavBadges workQueue={workQueue} offerReviews={offerReviews} />
        <Show />
      </NavBadgeProvider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe('Inbox menu items', () => {
  it('every Inbox item has a counter source (System requests keep their own)', () => {
    const sources = adminNav.items
      .filter((item) => item.group === 'inbox' && item.id !== 'system-requests')
      .map((item) => item.badgeSource);
    expect(sources.sort()).toEqual([...INBOX_BADGE_SOURCES].sort());
  });
});

describe('inboxBadgesFromQueues', () => {
  it('adds the catalogue queues, marks overdue, and drops zero, failed and malformed queues', () => {
    const found = inboxBadgesFromQueues(
      answer([
        queue('sellers.applications', 4, 1),
        queue('certification.seller-certificates', 0),
        queue('catalog.pending-revisions', 2),
        queue('catalog.pending-offers', 3, 1),
        queue('pricing.price-holds', 5, 0, 'error'),
        queue('catalog.brand-merges', 9),
      ]),
    );
    expect(found).toEqual({
      'inbox-seller-requests': { count: 4, overdue: 1 },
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

describe('InboxNavBadges', () => {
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
        'inbox-seller-requests=4/critical;inbox-certificates=-/-;inbox-review-queue=-/-;inbox-price-holds=2/info;inbox-offer-reviews=6/info',
      ),
    );
  });

  it('shows nothing when a read fails', async () => {
    call.mockResolvedValue({
      ok: false as const,
      failure: { status: 500, code: 'x' },
    });
    mount(true, true);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('status').textContent).not.toMatch(/=\d/);
  });
});
