// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { PopupsCalendar } from './popups-calendar.tsx';
import type { PopupCalendar, PopupRow, PopupWhere } from './popup-types.ts';

const call = vi.mocked(callApi);
const HOME: PopupWhere = {
  scope: 'home',
  scopeId: null,
  includeSubcategories: false,
  names: [],
  state: 'ok',
};
const row = (n: number, name: string, patch: Partial<PopupRow>): PopupRow => ({
  id: `0190a000-0000-7000-8000-00000000000${n}`,
  format: 'modal',
  internalName: name,
  status: 'live',
  startsAt: '2026-11-30T14:00:00Z',
  endsAt: '2027-01-30T14:00:00Z',
  priority: 50,
  hasDraft: false,
  updatedAt: '2026-12-02T00:00:00Z',
  attention: [],
  where: [HOME],
  devices: 'all',
  offer: null,
  views: { shown: 0, used: 0 },
  ...patch,
});
const welcome = row(1, 'Welcome', {});
// From 31 December to the end of 2 January on the Brisbane clock.
const newYear = row(2, 'New year sale', {
  status: 'draft',
  startsAt: '2026-12-30T14:00:00Z',
  endsAt: '2027-01-02T14:00:00Z',
});
const CALENDAR: PopupCalendar = {
  popups: [welcome, newYear],
  overlaps: [
    {
      first: newYear,
      second: welcome,
      startsAt: newYear.startsAt,
      endsAt: newYear.endsAt,
      pages: [HOME],
    },
  ],
  moreOverlaps: false,
  complete: true,
};
const answer = (body: PopupCalendar | null) =>
  call.mockResolvedValue(
    body === null
      ? ({ ok: false, failure: { status: 503, code: 'unavailable' } } as never)
      : ({ ok: true, status: 200, body } as never),
  );
const mount = () =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupsCalendar zone="Australia/Brisbane" />
    </NextIntlClientProvider>,
  );
const asked = () =>
  call.mock.calls.map((args) => new URL(String(args[1]), 'http://x').searchParams.get('from'));

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-23T01:00:00Z'), toFake: ['Date'] });
  answer(CALENDAR);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the calendar of the popups', () => {
  it('shows 14 days of the Market, and says which popup comes first where two meet', async () => {
    mount();
    expect((await screen.findAllByRole('link', { name: 'New year sale' })).length).toBe(3);
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('20 Dec – 2 Jan');
    expect(asked()).toEqual(['2026-12-19T14:00:00.000Z']);
    const notes = screen.getAllByText(/is ordered before/u).map((note) => note.textContent);
    expect(new Set(notes)).toEqual(
      new Set([
        'Home, 31 Dec – 2 Jan: “New year sale” is ordered before “Welcome”. A buyer who closed the first sees the second after the rest between popups.',
      ]),
    );
  });

  it('never writes a far date for a popup without an end', async () => {
    const endless = { endsAt: '9999-12-31T00:00:00Z', noEnd: true };
    const [form, other] = [row(1, 'Guest sign-up', endless), row(2, 'Second form', endless)];
    answer({
      ...CALENDAR,
      popups: [form, other],
      overlaps: [
        { first: form, second: other, startsAt: form.startsAt, ...endless, pages: [HOME] },
      ],
    });
    mount();
    expect((await screen.findAllByText(/^Home, from 1 Dec on: “Guest sign-up”/u)).length).toBe(2);
    expect(screen.getAllByText(/^1 Dec.* – no end date$/u)).toHaveLength(2);
    expect(document.body.textContent).not.toContain('9999');
  });

  it('lists on a phone the days on which something changes, today with what is live', async () => {
    mount();
    await screen.findAllByText('Welcome');
    const days = screen.getAllByRole('heading', { level: 3 }).map((day) => day.textContent);
    expect(days).toEqual([
      expect.stringMatching(/^Today, .*23 Dec/u),
      expect.stringContaining('31 Dec'),
      expect.stringContaining('2 Jan'),
    ]);
  });

  it('names on a phone what runs through a span without today, and its overlap', async () => {
    const clubNight = row(3, 'Club night', { startsAt: '2026-12-10T14:00:00Z' });
    answer({
      ...CALENDAR,
      popups: [welcome, clubNight],
      overlaps: [
        {
          first: clubNight,
          second: welcome,
          startsAt: clubNight.startsAt,
          endsAt: welcome.endsAt,
          pages: [HOME],
        },
      ],
    });
    mount();
    await screen.findAllByText('Welcome');
    fireEvent.click(screen.getByRole('button', { name: 'Next 14 days' }));
    const day = await screen.findByRole('heading', { level: 3, name: /3 Jan/u });
    const entry = within(day.closest('li')!);
    expect(entry.getByRole('link', { name: 'Welcome' })).toBeTruthy();
    expect(entry.getByRole('link', { name: 'Club night' })).toBeTruthy();
    expect(entry.getByText(/“Club night” is ordered before “Welcome”/u)).toBeTruthy();
    expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(1);
  });

  it('names on a phone a paused popup that covers the whole span, and an overlap now over', async () => {
    const paused = row(3, 'Paused one', { status: 'paused' });
    const over = row(4, 'Short sale', {
      status: 'ended',
      startsAt: '2026-12-15T14:00:00Z',
      endsAt: '2026-12-21T14:00:00Z',
    });
    answer({
      ...CALENDAR,
      popups: [paused, over],
      overlaps: [
        {
          first: over,
          second: paused,
          startsAt: over.startsAt,
          endsAt: over.endsAt,
          pages: [HOME],
        },
      ],
    });
    mount();
    const today = await screen.findByRole('heading', { level: 3, name: /^Today/u });
    expect(within(today.closest('li')!).getByRole('link', { name: 'Paused one' })).toBeTruthy();
    const first = screen.getByRole('heading', { level: 3, name: /20 Dec/u });
    expect(within(first.closest('li')!).getByText(/“Short sale” is ordered before/u)).toBeTruthy();
  });

  it('moves by 14 days and comes back to today', async () => {
    mount();
    await screen.findAllByText('Welcome');
    fireEvent.click(screen.getByRole('button', { name: 'Next 14 days' }));
    await waitFor(() => expect(asked().at(-1)).toBe('2027-01-02T14:00:00.000Z'));
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('3 Jan – 16 Jan');
    fireEvent.click(await screen.findByRole('button', { name: 'Today' }));
    await waitFor(() => expect(asked().at(-1)).toBe('2026-12-19T14:00:00.000Z'));
  });

  it('says when it cannot be loaded, is empty, or may miss an overlap', async () => {
    answer(null);
    mount();
    expect(await screen.findByText('The calendar could not be loaded.')).toBeTruthy();
    answer({ ...CALENDAR, popups: [], overlaps: [], moreOverlaps: true, complete: false });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('No popups in these days')).toBeTruthy();
    expect(screen.getByText(/More popups overlap/u)).toBeTruthy();
    expect(screen.getByText(/could not be checked/u)).toBeTruthy();
  });
});
