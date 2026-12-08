// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { tabVisible } from '../seller-tabs.ts';
import { exportParams } from './activity-export.tsx';
import { queryString, searchText } from './activity-query.ts';
import {
  actionWords,
  DEFAULT_QUERY,
  fieldWords,
  filtersOf,
  type ActivityPage,
  type ActivityRow,
} from './activity-types.ts';
import { ActivityList } from './activity-list.tsx';

// The seller page's Activity tab (seller page v2, phase 9): a super list of who changed what and
// when. Field names only: no value, amount or reason text ever reaches the panel.

const call = vi.mocked(callApi);
const BRISBANE = 'Australia/Brisbane';
const NOW = new Date('2026-12-08T02:00:00.000Z');
const SELLER = '0190a000-0000-7000-8000-0000000000c1';
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const LIST = `sellers/admin/${SELLER}/activity`;

const row = (n: number, over: Partial<ActivityRow> = {}): ActivityRow => ({
  id: id(n),
  occurredAt: '2026-12-01T01:00:00.000Z',
  actor: { kind: 'staff', name: 'Sara Admin' },
  actingAs: false,
  action: 'commission-payouts.commission-rate.set',
  area: 'money',
  fields: ['rateBps'],
  ...over,
});
const pageOf = (items: ActivityRow[], over: Partial<ActivityPage> = {}): ActivityPage => ({
  items,
  total: items.length,
  page: 1,
  pageSize: 25,
  paging: 'pages',
  hasNext: false,
  counts: { all: items.length, people: items.length, system: 0 },
  ...over,
});
const failure = (status: number, code: string) =>
  Promise.resolve({ ok: false, failure: { status, code, details: { fields: [] } } } as never);
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);

function serve(answer: () => ActivityPage | 'denied') {
  call.mockImplementation((method, path) => {
    if (method !== 'GET' || !path.startsWith(`${LIST}?`)) return failure(404, 'not-found');
    const result = answer();
    return result === 'denied' ? failure(403, 'access.denied') : ok(result);
  });
}
const listUrls = () =>
  call.mock.calls.filter((entry) => entry[1].startsWith(`${LIST}?`)).map((entry) => entry[1]);

const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ActivityList
        sellerId={SELLER}
        paging="pages"
        accountId={id(900)}
        marketId="AU"
        zone={BRISBANE}
        csrfToken="token"
      />
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  call.mockReset();
});
afterEach(() => {
  cleanup();
});

describe('seller Activity tab', () => {
  it('shows who, the action in words, the field names and no value', async () => {
    serve(() =>
      pageOf([
        row(1),
        row(2, {
          actor: { kind: 'system', name: null },
          action: 'identity.seller-access.suspended',
          area: 'access',
          fields: [],
        }),
      ]),
    );
    mount();
    const table = await screen.findByRole('table');
    expect(within(table).getByText('Sara Admin')).toBeTruthy();
    expect(within(table).getByText('Commission rate set')).toBeTruthy();
    expect(within(table).getByText('rate bps')).toBeTruthy();
    expect(within(table).getByText('Seller access suspended')).toBeTruthy();
    expect(within(table).getAllByText('System').length).toBeGreaterThan(0);
    const first = new URL(`http://x/${listUrls()[0]!}`).searchParams;
    expect(Object.fromEntries(first)).toEqual({
      view: 'all',
      sort: 'occurred',
      direction: 'desc',
      paging: 'pages',
      page: '1',
      pageSize: '25',
    });
  });

  it('says so when the admin lacks the protected key', async () => {
    serve(() => 'denied');
    mount();
    await waitFor(() =>
      expect(screen.getByText("You do not have access to this seller's activity.")).toBeTruthy(),
    );
  });

  it('shows the empty state of a seller with no activity', async () => {
    serve(() => pageOf([]));
    mount();
    await screen.findByText('No activity recorded for this seller yet.');
  });
});

describe('seller Activity query', () => {
  const context = { paging: 'prev-next' as const, zone: BRISBANE, now: NOW };

  it('sends the view, search, area and a date range in the list zone', () => {
    const params = new URLSearchParams(
      queryString(
        {
          ...DEFAULT_QUERY,
          view: 'people',
          q: ' rate set ',
          filters: filtersOf({ area: 'money', when: 'today' }),
        },
        context,
      ),
    );
    expect(params.get('view')).toBe('people');
    expect(params.get('q')).toBe('rate set');
    expect(params.get('area')).toBe('money');
    expect(params.get('from')).toBe('2026-12-07T14:00:00.000Z');
    expect(params.get('paging')).toBe('prev-next');
  });

  it('never sends a search with other characters, nor an unknown filter', () => {
    expect(searchText('<script>')).toBe('');
    expect(searchText('rate; drop')).toBe('');
    expect(filtersOf({ area: 'payout-holds', when: 'someday' })).toEqual({});
  });

  it('exports ticked rows by id, and all matching by the selector', () => {
    const ticked = new URLSearchParams(
      exportParams({
        query: DEFAULT_QUERY,
        paging: 'pages',
        zone: BRISBANE,
        format: 'csv',
        columns: ['area'],
        selection: { ids: [id(1), id(2)], allMatching: false, total: 2 },
        now: NOW,
      }),
    );
    expect(Object.fromEntries(ticked)).toEqual({
      ids: `${id(1)},${id(2)}`,
      format: 'csv',
      columns: 'area',
    });
    const all = new URLSearchParams(
      exportParams({
        query: { ...DEFAULT_QUERY, view: 'system' },
        paging: 'pages',
        zone: BRISBANE,
        format: 'xlsx',
        columns: [],
        selection: { ids: [], allMatching: true, total: 40 },
        now: NOW,
      }),
    );
    expect(Object.fromEntries(all)).toEqual({
      view: 'system',
      sort: 'occurred',
      direction: 'desc',
      format: 'xlsx',
    });
  });

  it('reads action codes and field names as words', () => {
    expect(actionWords('sellers.seller.store-details-changed')).toBe(
      'Seller store details changed',
    );
    expect(fieldWords('holdDaysCarrier')).toBe('hold days carrier');
  });
});

describe('seller tabs', () => {
  it('shows Activity only with the protected key', () => {
    expect(tabVisible('activity', ['sellers.seller.view'])).toBe(false);
    expect(tabVisible('activity', ['sellers.seller.view', 'sellers.seller-activity.view'])).toBe(
      true,
    );
  });
});
