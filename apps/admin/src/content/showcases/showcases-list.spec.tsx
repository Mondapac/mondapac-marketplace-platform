// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/content/showcases',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { gatesOf, SHOWCASE_EDIT_PERMISSION, type ShowcaseSummary } from './showcase-types.ts';
import { ShowcasesList } from './showcases-list.tsx';

const call = vi.mocked(callApi);

const row = (id: string, name: string, status: ShowcaseSummary['status']): ShowcaseSummary => ({
  id,
  content: 'product',
  internalName: name,
  status,
  startsAt: null,
  endsAt: null,
  hasDraft: false,
  updatedAt: '2026-12-02T00:00:00Z',
  layout: 'carousel',
  sourceKind: 'specials',
  publishedPages: 1,
  draftPages: 0,
});

const items = [
  row('0190a000-0000-7000-8000-0000000000a1', 'Weekend specials', 'live'),
  row('0190a000-0000-7000-8000-0000000000a2', 'Top brands', 'draft'),
];

function mount(keys: string[]) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ShowcasesList
        paging="pages"
        accountId="acc-1"
        marketId="AU"
        zone="Australia/Brisbane"
        csrfToken="csrf-1"
        gates={gatesOf(keys)}
        onOpen={vi.fn()}
        refreshKey={0}
        headerAction={<button type="button">New showcase</button>}
        dialogs={null}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => {
  // A time names its year only when that is not the year of today: the clock decides it.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-28T00:00:00.000Z') });
  vi.clearAllMocks();
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      String(path).includes('/counts')
        ? { ok: true, status: 200, body: { counts: { live: 1, draft: 1, all: 2 } } }
        : String(path).startsWith('engagement/admin/showcase-stats')
          ? {
              ok: true,
              status: 200,
              body: {
                from: '2026-11-23',
                to: '2026-12-22',
                truncated: false,
                showcases: [
                  {
                    showcaseId: items[0]!.id,
                    impressions: 12345,
                    clicks: 67,
                    cartAdds: 9,
                    fallbackImpressions: 3086,
                    days: [],
                  },
                  {
                    showcaseId: items[1]!.id,
                    impressions: 0,
                    clicks: 0,
                    cartAdds: 0,
                    fallbackImpressions: 0,
                    days: [],
                  },
                ],
              },
            }
          : {
              ok: true,
              status: 200,
              body: { items, total: 2, page: 1, pageSize: 25, paging: 'pages', hasNext: false },
            },
    ),
  );
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('showcases list', () => {
  it('shows the showcases of the Market with the header action', async () => {
    mount([SHOWCASE_EDIT_PERMISSION]);
    expect((await screen.findAllByText('Weekend specials')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('Top brands').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'New showcase' }).length).toBeGreaterThan(0);
    // The showcase page exists: each name leads to it.
    expect(document.querySelector('a[href^="/content/showcases/"]')).not.toBeNull();
  });

  it('says a live one is hidden while its campaign does not run, from one read for the page', async () => {
    const answer = call.getMockImplementation()!;
    call.mockImplementation((method, path, ...rest) =>
      String(path).startsWith('marketing/admin/content-campaigns?')
        ? Promise.resolve({
            ok: true,
            status: 200,
            body: {
              byCampaignDates: true,
              items: items
                .filter((_, index) => index < 2)
                .map(({ id }) => ({
                  id,
                  hidden: true,
                  campaigns: [
                    {
                      id: 'c1',
                      name: 'Ramadan 2027',
                      state: 'SCHEDULED',
                      startsAt: '2027-02-07T14:00:00Z',
                      endsAt: '2027-03-09T14:00:00Z',
                    },
                  ],
                })),
            },
          })
        : answer(method, path, ...rest),
    );
    mount([]);
    expect((await screen.findAllByText('Hidden by campaign')).length).toBeGreaterThan(0);
    const rowOf = (name: string) =>
      screen.getAllByRole('link', { name })[0]!.closest('tr')!.textContent;
    expect(rowOf('Weekend specials')).toContain('“Ramadan 2027” starts 8 Feb 2027');
    // A draft is not on the site anyway.
    expect(rowOf('Top brands')).not.toContain('Hidden by campaign');
    const reads = call.mock.calls.filter(([, path]) => String(path).startsWith('marketing/'));
    expect(reads).toHaveLength(1);
  });

  it('asks the showcases route for the list and the counts', async () => {
    mount([]);
    await screen.findAllByText('Weekend specials');
    await waitFor(() => {
      const paths = call.mock.calls.map((args) => String(args[1]));
      expect(
        paths.some((p) => p.startsWith('storefront/admin/showcases') && !p.includes('/counts')),
      ).toBe(true);
      expect(paths.some((p) => p.includes('storefront/admin/showcases/counts'))).toBe(true);
    });
  });

  it('shows Views and Clicks of the last 30 days from one read for the whole page', async () => {
    mount([]);
    expect((await screen.findAllByText('12,345')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('67').length).toBeGreaterThan(0);
    expect(screen.getAllByText('≈ Views (30d)').length).toBeGreaterThan(0);
    // Shown on fallback is a share of views: 3,086 of 12,345; none when there were no views.
    expect(screen.getAllByText('≈ Shown on fallback (30d)').length).toBeGreaterThan(0);
    expect(screen.getAllByText('25%').length).toBeGreaterThan(0);
    const reads = call.mock.calls
      .map((args) => String(args[1]))
      .filter((p) => p.startsWith('engagement/admin/showcase-stats'));
    expect(reads).toHaveLength(1);
    const query = new URLSearchParams(reads[0]!.split('?')[1]);
    expect(query.get('ids')!.split(',').sort()).toEqual(items.map((r) => r.id).sort());
  });

  it('says in words when the numbers could not be read, never zero', async () => {
    const list = call.getMockImplementation()!;
    call.mockImplementation((method, path, ...rest) =>
      String(path).startsWith('engagement/admin/showcase-stats')
        ? Promise.resolve({ ok: false, failure: { status: 500, code: 'internal' } })
        : list(method, path, ...rest),
    );
    mount([]);
    expect((await screen.findAllByText('Not loaded')).length).toBeGreaterThan(0);
    expect(screen.queryByText('12,345')).toBeNull();
  });
});
