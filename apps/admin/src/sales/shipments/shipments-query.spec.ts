import { describe, expect, it } from 'vitest';
import { queryString, type QueryContext } from './shipments-query.ts';
import {
  DEFAULT_QUERY,
  filtersOnTab,
  sortOnTab,
  startTab,
  tabCount,
  type Query,
} from './shipments-types.ts';

const CURSOR = '1763300000000.0190a000-0000-7000-8000-0000000000aa';
const SELLER = '0190a000-0000-7000-8000-0000000000b1';
const NOW = new Date('2026-11-16T20:30:00.000Z');
const pages: QueryContext = { paging: 'pages', zone: 'Australia/Brisbane', now: NOW };
const prevNext: QueryContext = { paging: 'prev-next', zone: 'Australia/Brisbane', now: NOW };
const COUNTS_FOR_CAP = {
  awaitingAcceptance: 0,
  toPrepare: 0,
  ready: 0,
  pickupWaiting: 0,
  shipped: 0,
  delivered: 0,
  cancelled: 0,
  refunded: 0,
  attention: 0,
  costOverCap: 0,
  courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 0, all: 0 },
  pickup: { waiting: 0, collected: 0, uncollected: 0, all: 0 },
};
const of = (over: Partial<Query>) => ({ ...DEFAULT_QUERY, ...over });
const params = (text: string) => Object.fromEntries(new URLSearchParams(text));

describe('Shipments query: page numbers', () => {
  it('asks for the first page, Paid newest first, 25 rows', () => {
    expect(params(queryString(DEFAULT_QUERY, pages))).toEqual({
      courier: 'all',
      page: '1',
      pageSize: '25',
      sort: 'paid',
      direction: 'desc',
    });
  });

  it('sends the page, the sort and the direction chosen', () => {
    const text = queryString(of({ page: 3, sort: 'total', direction: 'asc' }), pages);
    expect(params(text)).toMatchObject({ page: '3', sort: 'total', direction: 'asc' });
  });

  it('never sends a cursor or a limit', () => {
    const text = queryString(of({ cursors: [CURSOR] }), pages);
    expect(params(text)).not.toHaveProperty('cursor');
    expect(params(text)).not.toHaveProperty('limit');
  });
});

describe('Shipments query: Previous and next', () => {
  it('sends the limit alone on the first page', () => {
    expect(params(queryString(DEFAULT_QUERY, prevNext))).toEqual({ courier: 'all', limit: '25' });
  });

  it('sends the cursor of the page on show, never page, pageSize, sort or direction', () => {
    const text = queryString(
      of({ cursors: ['older', CURSOR], page: 4, sort: 'total', direction: 'asc' }),
      prevNext,
    );
    expect(params(text)).toEqual({ courier: 'all', limit: '25', cursor: CURSOR });
  });

  it('keeps the filters beside the cursor, and still never mixes in the page mode', () => {
    const text = queryString(
      of({ tab: 'courier-on-the-way', filters: { deliveryMethod: 'instant' }, cursors: [CURSOR] }),
      prevNext,
    );
    const sent = params(text);
    expect(sent).toEqual({
      courier: 'on-the-way',
      deliveryMethod: 'instant',
      limit: '25',
      cursor: CURSOR,
    });
  });
});

describe('Shipments query: tabs', () => {
  it('sends the courier of each tab, never a stage', () => {
    for (const [tab, courier] of [
      ['all', 'all'],
      ['courier-waiting', 'waiting'],
      ['courier-problems', 'problems'],
      ['courier-booked', 'booked'],
      ['courier-on-the-way', 'on-the-way'],
      ['courier-delivered', 'delivered'],
    ] as const) {
      const sent = params(queryString(of({ tab }), pages));
      expect(sent['courier']).toBe(courier);
      expect(sent).not.toHaveProperty('stage');
      expect(sent).not.toHaveProperty('costOverCap');
    }
  });

  it('narrows the Problems tab to one code with the problem filter, and sends nothing else for it', () => {
    const text = queryString(
      of({ tab: 'courier-problems', filters: { attention: 'no-carrier' } }),
      pages,
    );
    expect(params(text)).toMatchObject({ courier: 'problems', attention: 'no-carrier' });
    expect(params(queryString(of({ tab: 'courier-problems' }), pages))).not.toHaveProperty(
      'attention',
    );
  });

  it('drops "Any problem" as a filter on the Problems tab only', () => {
    expect(filtersOnTab({ attention: 'any', paid: 'today' }, 'courier-problems')).toEqual({
      paid: 'today',
    });
    expect(filtersOnTab({ attention: 'any' }, 'courier-booked')).toEqual({ attention: 'any' });
    expect(filtersOnTab({ attention: 'no-carrier' }, 'courier-problems')).toEqual({
      attention: 'no-carrier',
    });
  });

  it('counts each tab from the courier counts, and opens on the first one with something to do', () => {
    const courier = { waiting: 4, problems: 3, booked: 5, 'on-the-way': 9, delivered: 31, all: 52 };
    const counts = { ...COUNTS_FOR_CAP, courier };
    expect(tabCount(counts, 'courier-waiting')).toBe(4);
    expect(tabCount(counts, 'courier-problems')).toBe(3);
    expect(tabCount(counts, 'courier-booked')).toBe(5);
    expect(tabCount(counts, 'courier-on-the-way')).toBe(9);
    expect(tabCount(counts, 'courier-delivered')).toBe(31);
    expect(tabCount(counts, 'all')).toBe(52);
    expect(startTab(counts)).toBe('courier-waiting');
    expect(startTab({ ...counts, courier: { ...courier, waiting: 0 } })).toBe('courier-problems');
    expect(
      startTab({
        ...counts,
        courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 31, all: 31 },
      }),
    ).toBe('courier-delivered');
    expect(
      startTab({
        ...counts,
        courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 0, all: 0 },
      }),
    ).toBe('all');
  });

  it('opens Waiting for courier longest waiting first, and nothing else has its own sort', () => {
    expect(sortOnTab({ sort: 'paid', direction: 'desc' }, 'courier-waiting')).toEqual({
      sort: 'ready',
      direction: 'asc',
    });
    expect(sortOnTab({ sort: 'ready', direction: 'asc' }, 'courier-booked')).toEqual({
      sort: 'paid',
      direction: 'desc',
    });
    expect(sortOnTab({ sort: 'total', direction: 'asc' }, 'courier-waiting')).toEqual({
      sort: 'total',
      direction: 'asc',
    });
  });
});

describe('Shipments query: search', () => {
  const ID = '0190a000-0000-7000-8000-000000000001';

  it('sends a UUID as q and a name as search', () => {
    expect(params(queryString(of({ q: ID }), pages))['q']).toBe(ID);
    const name = params(queryString(of({ q: 'Cedar Lane' }), pages));
    expect(name['search']).toBe('Cedar Lane');
    expect(name).not.toHaveProperty('q');
  });

  it('sends an upper-case v7 id lower-cased, and a v4 UUID as search in the name scope', () => {
    expect(params(queryString(of({ q: ID.toUpperCase() }), pages))['q']).toBe(ID);
    const v4 = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    const sent = params(queryString(of({ q: v4 }), pages));
    expect(sent['search']).toBe(v4);
    expect(sent).not.toHaveProperty('q');
  });

  it('keeps sending a v4 UUID as q in the tracking scope (a reference the API may know)', () => {
    const v4 = '3f2b8c1e-5d4a-4b6f-9a7e-1c2d3e4f5a6b';
    expect(params(queryString(of({ q: v4, scope: 'tracking' }), pages))['q']).toBe(v4);
  });

  it('sends nothing for one character', () => {
    const sent = params(queryString(of({ q: 'a' }), pages));
    expect(sent).not.toHaveProperty('q');
    expect(sent).not.toHaveProperty('search');
  });

  it('sends the tracking scope as q as typed, from one character', () => {
    const sent = params(queryString(of({ q: 'AB 12 34', scope: 'tracking' }), pages));
    expect(sent['q']).toBe('AB 12 34');
    expect(sent).not.toHaveProperty('search');
    expect(params(queryString(of({ q: '7', scope: 'tracking' }), pages))['q']).toBe('7');
  });
});

describe('Shipments query: filters and dates', () => {
  it('sends the delivery method, the seller and the problem', () => {
    const text = queryString(
      of({
        filters: { deliveryMethod: 'scheduled', attention: 'cancel-unknown' },
        sellerId: SELLER,
      }),
      pages,
    );
    expect(params(text)).toMatchObject({
      deliveryMethod: 'scheduled',
      attention: 'cancel-unknown',
      sellerId: SELLER,
    });
  });

  it('turns a preset into instants on the clock of the list zone (Brisbane)', () => {
    const sent = params(
      queryString(of({ filters: { paid: 'today', shipped: 'yesterday' } }), pages),
    );
    expect(sent['paidFrom']).toBe('2026-11-16T14:00:00.000Z');
    expect(sent['paidTo']).toBe('2026-11-17T14:00:00.000Z');
    expect(sent['shippedFrom']).toBe('2026-11-15T14:00:00.000Z');
    expect(sent['shippedTo']).toBe('2026-11-16T14:00:00.000Z');
  });

  it('reads the same preset on another zone differently (Los Angeles)', () => {
    const text = queryString(of({ filters: { paid: 'today' } }), {
      ...pages,
      zone: 'America/Los_Angeles',
    });
    expect(params(text)['paidFrom']).toBe('2026-11-16T08:00:00.000Z');
    expect(params(text)['paidTo']).toBe('2026-11-17T08:00:00.000Z');
  });
});
