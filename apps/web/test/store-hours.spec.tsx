// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { OpeningHoursBox, StoreStatus } from '../src/store-hours/store-hours-view.tsx';
import {
  storeHoursAnswerOf,
  storeHoursIds,
  type StoreHours,
  type StoreHoursAnswer,
} from '../src/store-hours/store-hours.ts';
import { useStoreHours } from '../src/store-hours/use-store-hours.ts';

// What a buyer reads of a store's opening hours, on the store's clock, and that an open page never
// keeps an old "open".

const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
// Tuesday 5 January 2027, 12:00 in Brisbane.
const NOW = '2027-01-05T02:00:00Z';
const brisbane = (local: string) => new Date(`${local}:00+10:00`).toISOString();

const hours = (over: Partial<StoreHours> = {}): StoreHours => ({
  asOf: NOW,
  zone: 'Australia/Brisbane',
  status: 'open',
  openNow: true,
  closesAt: brisbane('2027-01-05T19:00'),
  opensAt: null,
  changesAt: brisbane('2027-01-05T19:00'),
  extraMinutes: null,
  takesOrdersForLater: true,
  week: [{ startDay: 1, startMinute: 600, lengthMinutes: 540 }],
  specialDays: [],
  closedDays: null,
  ...over,
});
const closedNow = (opens: string | null, over: Partial<StoreHours> = {}) =>
  hours({
    openNow: false,
    closesAt: null,
    opensAt: opens === null ? null : brisbane(opens),
    ...over,
  });

const page = (children: React.ReactNode, locale = 'en') => (
  <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
    {children}
  </NextIntlClientProvider>
);
const lines = () => [...document.querySelectorAll('.sh-now p')].map((p) => p.textContent);

afterEach(cleanup);

describe('how a store stands now', () => {
  it.each<[string, StoreHours]>([
    ['Open now until 7:00 pm', hours()],
    ['Open now until 1:00 am', hours({ closesAt: brisbane('2027-01-06T01:00') })],
    ['Open now', hours({ closesAt: brisbane('2027-01-06T19:00') })],
    ['Open now', hours({ closesAt: null })],
    ['Busy now: orders take about 15 min longer', hours({ status: 'busy', extraMinutes: 15 })],
    ['Closed now. Opens 4:00 pm', closedNow('2027-01-05T16:00')],
    ['Closed now. Opens Mon 10:00 am', closedNow('2027-01-11T10:00')],
    ['Closed now. Opens Jan 12 10:00 am', closedNow('2027-01-12T10:00')],
    ['Closed now', closedNow(null)],
    ['Closed now', closedNow(null, { status: 'paused' })],
    // Busy, but outside its hours: only the hours count.
    ['Closed now. Opens 4:00 pm', closedNow('2027-01-05T16:00', { status: 'busy' })],
    ['Back at 3:40 pm', closedNow('2027-01-05T15:40', { status: 'paused' })],
    ['Back Wed 10:00 am', closedNow('2027-01-06T10:00', { status: 'paused' })],
    ['Back Mar 25 10:00 am', closedNow('2027-03-25T10:00', { status: 'paused' })],
    ['Closed until Thu Mar 25 10:00 am', closedNow('2027-03-25T10:00', { status: 'closed' })],
  ])('says "%s"', (text, value) => {
    render(page(<StoreStatus hours={value} />));
    expect(lines()).toEqual([text]);
  });

  it('adds the words of the store, and ordering ahead only when it is back within a week', () => {
    const closedDays = { firstDate: '2027-01-05', lastDate: '2027-01-07', message: 'Family day' };
    const { rerender } = render(
      page(
        <StoreStatus
          hours={closedNow('2027-01-08T10:00', { status: 'closed', closedDays })}
          ahead
          message
        />,
      ),
    );
    expect(lines()).toEqual([
      'Closed until Fri Jan 8 10:00 am',
      'Family day',
      'You can still order for later.',
    ]);
    rerender(
      page(<StoreStatus hours={closedNow('2027-02-08T10:00', { status: 'closed' })} ahead />),
    );
    expect(lines()).toHaveLength(1);
    for (const takesOrdersForLater of [false, null]) {
      const over = { status: 'paused', takesOrdersForLater } as const;
      rerender(page(<StoreStatus hours={closedNow('2027-01-05T16:00', over)} ahead />));
      expect(lines()).toHaveLength(1);
    }
    rerender(page(<StoreStatus hours={closedNow('2027-01-05T16:00')} ahead />));
    expect(lines()).toHaveLength(1);
    rerender(page(<StoreStatus hours={undefined} ahead message />));
    expect(lines()).toEqual([]);
  });
});

describe('the Opening hours box', () => {
  const rows = () =>
    [...document.querySelectorAll('.sh-box dl > div')].map((row) => [
      row.querySelector('dt')!.textContent,
      ...[
        ...(row.querySelectorAll('dd span').length
          ? row.querySelectorAll('dd span')
          : row.querySelectorAll('dd')),
      ].map((one) => one.textContent),
    ]);

  it('lists the week from Monday, then the closing and the special days outside it', () => {
    render(
      page(
        <OpeningHoursBox
          hours={hours({
            week: [
              { startDay: 1, startMinute: 960, lengthMinutes: 480 },
              { startDay: 1, startMinute: 540, lengthMinutes: 180 },
              { startDay: 5, startMinute: 1320, lengthMinutes: 240 },
              { startDay: 6, startMinute: 0, lengthMinutes: 1440 },
            ],
            closedDays: { firstDate: '2027-01-11', lastDate: '2027-01-12', message: null },
            specialDays: [
              { date: '2027-01-12', periods: [], label: null },
              {
                date: '2027-01-26',
                periods: [{ startMinute: 600, lengthMinutes: 120 }],
                label: 'Australia Day',
              },
            ],
          })}
        />,
      ),
    );
    expect(rows()).toEqual([
      ['Monday', '9:00 am to 12:00 pm', '4:00 pm to 12:00 am'],
      ['Tuesday', 'Closed'],
      ['Wednesday', 'Closed'],
      ['Thursday', 'Closed'],
      ['Friday', '10:00 pm to 2:00 am (next day)'],
      ['Saturday', 'Open 24 hours'],
      ['Sunday', 'Closed'],
      ['Mon Jan 11 to Tue Jan 12', 'Closed'],
      ['Tue Jan 26Australia Day', '10:00 am to 12:00 pm'],
    ]);
    expect(screen.getByText("Times are on the store's clock (Brisbane).")).toBeTruthy();
  });
});

describe('the answer of the API', () => {
  const { asOf, ...store } = hours();
  const body = { enabled: true, asOf, stores: [{ sellerId: SELLER, ...store }] };

  it('is taken whole or not at all', () => {
    expect(storeHoursAnswerOf(body)).toEqual({
      enabled: true,
      asOf,
      stores: { [SELLER]: hours() },
    });
    expect(storeHoursAnswerOf({ enabled: false, asOf, stores: [] })).toEqual({ enabled: false });
    for (const wrong of [
      null,
      {},
      { ...body, asOf: 'now' },
      { ...body, stores: [{ ...store }] },
      { ...body, stores: [{ sellerId: SELLER, ...store, zone: 'Mars/Base' }] },
      { ...body, stores: [{ sellerId: SELLER, ...store, status: 'gone' }] },
    ])
      expect(storeHoursAnswerOf(wrong)).toBeUndefined();
  });

  it('is asked for real seller ids only, each once', () => {
    expect(storeHoursIds(['kedron', undefined, SELLER.toUpperCase(), SELLER])).toEqual([SELLER]);
  });
});

describe('keeping the hours of an open page true', () => {
  const answers: (() => Response | Promise<Response>)[] = [];
  const asked = vi.fn(() => Promise.resolve((answers.shift() ?? down)()));
  const down = () => new Response('{}', { status: 503 });
  const says = (value: StoreHours) => () => {
    const asOf = new Date().toISOString();
    return Response.json({ enabled: true, asOf, stores: [{ sellerId: SELLER, ...value }] });
  };
  const initial = (value: StoreHours): StoreHoursAnswer => ({
    enabled: true,
    asOf: NOW,
    stores: { [SELLER]: value },
  });
  const Page = ({ start }: { readonly start?: StoreHoursAnswer | null }) => (
    <StoreStatus hours={useStoreHours([SELLER], start)[SELLER]} />
  );
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    answers.length = 0;
    asked.mockClear();
    vi.stubGlobal('fetch', asked);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('asks nothing when the server said that there is nothing to show', async () => {
    render(page(<Page start={null} />));
    await pass(600_000);
    expect(asked).not.toHaveBeenCalled();
    expect(lines()).toEqual([]);
  });

  it('asks once and stops while the Market does not use store hours', async () => {
    answers.push(() => Response.json({ enabled: false }));
    render(page(<Page />));
    await pass(600_000);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([]);
  });

  it('asks again at the next change, not a minute later', async () => {
    const soon = new Date(Date.parse(NOW) + 20_000).toISOString();
    answers.push(says(closedNow('2027-01-06T10:00')));
    render(page(<Page start={initial(hours({ closesAt: soon, changesAt: soon }))} />));
    await pass(19_000);
    expect(asked).not.toHaveBeenCalled();
    await pass(2_000);
    expect(lines()).toEqual(['Closed now. Opens Wed 10:00 am']);
  });

  it('takes an answer past its change off the page when it cannot be renewed, and tries again', async () => {
    const soon = new Date(Date.parse(NOW) + 90_000).toISOString();
    render(page(<Page start={initial(hours({ closesAt: soon, changesAt: soon }))} />));
    await pass(61_000);
    // Failed at the minute, but the answer still holds.
    expect(asked).toHaveBeenCalledTimes(1);
    expect(lines()).toHaveLength(1);
    await pass(31_000);
    expect(lines()).toEqual([]);
    answers.push(says(closedNow('2027-01-06T10:00')));
    await pass(31_000);
    expect(lines()).toHaveLength(1);
  });

  it('never shows the old state of a page that comes back hours later', async () => {
    let answer: (response: Response) => void = () => undefined;
    render(page(<Page start={initial(hours())} />));
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await pass(8 * 3_600_000);
    expect(asked).not.toHaveBeenCalled();
    answers.push(() => new Promise((resolve) => (answer = resolve)));
    seen.mockReturnValue('visible');
    await act(async () => {
      window.dispatchEvent(new Event('pageshow'));
      await Promise.resolve();
    });
    expect(lines()).toEqual([]);
    await act(async () => {
      answer(says(closedNow('2027-01-06T10:00', { asOf: new Date().toISOString() }))());
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(lines()).toHaveLength(1);
    seen.mockRestore();
  });
});
