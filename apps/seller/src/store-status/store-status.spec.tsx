// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StoreStatus } from './store-status.tsx';
import type { StoreStatusNow } from './types.ts';
import { forgetStoreStatus } from './use-store-status.ts';

const call = vi.mocked(callApi);
const READ = 'sellers/store-status';
/** Tuesday 12 January 2027, 2:40 pm in Brisbane. */
const NOW = '2027-01-12T04:40:00.000Z';
const BRISBANE = 'Australia/Brisbane';

const OPEN: StoreStatusNow = {
  enabled: true,
  zone: BRISBANE,
  status: 'open',
  openNow: true,
  changesAt: null,
  shortStatus: null,
  closedDays: null,
  // Wednesday 10:00 am, the next opening.
  latestShortEnd: '2027-01-13T00:00:00.000Z',
  openTimes: [
    { start: NOW, end: '2027-01-12T09:00:00.000Z' },
    { start: '2027-01-13T00:00:00.000Z', end: '2027-01-13T09:00:00.000Z' },
  ],
  limits: {
    periodsPerDayMax: 4,
    specialDaysMax: 60,
    daysAheadMax: 400,
    closedDaysMax: 30,
    pauseMaxMinutes: 720,
    busyStepsMinutes: [10, 15, 30],
  },
};
const pausedUntil = (until: string): StoreStatusNow => ({
  ...OPEN,
  status: 'paused',
  shortStatus: { id: 's1', kind: 'paused', until, extraMinutes: null },
});
const BUSY: StoreStatusNow = {
  ...OPEN,
  status: 'busy',
  shortStatus: { id: 's2', kind: 'busy', until: '2027-01-12T05:40:00.000Z', extraMinutes: 15 },
};
const CLOSED: StoreStatusNow = {
  ...OPEN,
  status: 'closed',
  openNow: false,
  closedDays: { id: 'c1', firstDate: '2027-01-12', lastDate: '2027-01-24', message: null },
  openTimes: [{ start: '2027-01-25T00:00:00.000Z', end: '2027-01-25T09:00:00.000Z' }],
};

type Answer = StoreStatusNow | { readonly status: number; readonly code: string; details?: object };
let now: Answer;
let next: Answer;
const reply = (answer: Answer) =>
  'code' in answer
    ? { ok: false as const, failure: answer as never }
    : { ok: true as const, status: 200, body: answer };

async function mount(
  props: Partial<Parameters<typeof StoreStatus>[0]> = {},
  locale = 'en-AU',
): Promise<void> {
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <StoreStatus sellerId="seller-1" csrfToken="csrf-1" canManage topbar {...props} />
    </NextIntlClientProvider>,
  );
  await pass(0);
}
const pass = (seconds: number) => act(() => vi.advanceTimersByTimeAsync(seconds * 1000));
const status = () => screen.getByRole('button', { name: /Store status$/ });
const choose = (name: RegExp) => {
  fireEvent.click(status());
  fireEvent.click(screen.getByRole('menuitemradio', { name }));
};
const press = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await pass(0);
};
const sent = () => call.mock.calls.filter(([method]) => method === 'POST');
const reads = () => call.mock.calls.filter(([method]) => method === 'GET').length;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW) });
  call.mockReset();
  forgetStoreStatus();
  now = OPEN;
  next = OPEN;
  call.mockImplementation((method) => {
    if (method === 'POST' && !('code' in next)) now = next;
    return Promise.resolve(reply(method === 'POST' ? next : now));
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(async () => {
  toast.dismiss();
  await vi.runOnlyPendingTimersAsync();
  cleanup();
  vi.useRealTimers();
});

describe('what the store is doing now', () => {
  it.each([
    ['open', OPEN, 'Open · closes 7:00 pm'],
    [
      'open round the clock',
      { ...OPEN, openTimes: [{ start: NOW, end: '2027-03-01T00:00:00Z' }] },
      'Open',
    ],
    [
      'outside its hours',
      { ...OPEN, openNow: false, openTimes: OPEN.openTimes.slice(1) },
      'Closed · opens Wed 10:00 am',
    ],
    ['busy', BUSY, 'Busy +15 min · until 3:40 pm'],
    ['paused', pausedUntil('2027-01-12T05:40:00.000Z'), 'Paused · back 3:40 pm'],
    // The pause outlasts today's hours: buyers find the store open again only tomorrow.
    [
      'paused past closing time',
      pausedUntil('2027-01-12T10:00:00.000Z'),
      'Paused · back Wed 10:00 am',
    ],
    ['closed for days', CLOSED, 'Closed · back 25 Jan 10:00 am'],
    ['closed with no opening known', { ...CLOSED, openTimes: [] }, 'Closed'],
  ])('says it when %s', async (_name, view, line) => {
    now = view;
    await mount();
    expect(status().getAttribute('aria-label')).toBe(`${line}. Store status`);
    expect(status().textContent).toBe(line);
  });

  it('writes the time of the store itself, in the language of its Market', async () => {
    now = { ...OPEN, zone: 'Europe/Berlin' };
    await mount({}, 'de-DE');
    expect(status().textContent).toBe('Open · closes 10:00');
  });

  it('only shows it to a member who may not change it', async () => {
    now = BUSY;
    await mount({ canManage: false });
    expect(screen.getByText('Busy +15 min · until 3:40 pm. Store status')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is not there while the switch of the Market is off, and does not ask again', async () => {
    now = { ...OPEN, enabled: false };
    await mount();
    expect(document.body.textContent).toBe('');
    await pass(300);
    expect(reads()).toBe(1);
  });
});

describe('keeping the status fresh', () => {
  it('asks when the status changes by itself, a moment after it', async () => {
    now = { ...BUSY, changesAt: '2027-01-12T04:40:30.000Z' };
    await mount();
    expect(reads()).toBe(1);
    now = OPEN;
    await pass(32);
    expect(status().textContent).toBe('Open · closes 7:00 pm');
    expect(reads()).toBe(2);
  });

  it('asks every minute, and does not hurry when this device runs ahead of the server', async () => {
    now = { ...BUSY, changesAt: '2027-01-12T04:39:00.000Z' };
    await mount();
    await pass(59);
    expect(reads()).toBe(1);
    await pass(2);
    expect(reads()).toBe(2);
  });

  it('keeps the last answer through a short outage, then says it is not known', async () => {
    await mount();
    now = { status: 503, code: 'access.unavailable' };
    await pass(121);
    expect(status().textContent).toContain('Open');
    await pass(60);
    now = OPEN;
    await press('Store status: try again');
    expect(status().textContent).toContain('Open');
  });

  it('shows the last answer at once on the next page, and never the one of another store', async () => {
    await mount();
    cleanup();
    call.mockReturnValue(new Promise(() => undefined));
    await mount();
    expect(status().textContent).toContain('Open');
    cleanup();
    await mount({ sellerId: 'seller-2' });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText('Checking the store status…')).toBeTruthy();
  });
});

describe('pausing', () => {
  it('says what buyers see and that orders keep their deadlines, then pauses', async () => {
    await mount();
    choose(/^Paused/);
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('Back at 3:40 pm')).toBeTruthy();
    expect(dialog.getByText('You can still order for later.')).toBeTruthy();
    expect(
      dialog.getByText(/^Orders you already have stay as they are, and so do their deadlines/),
    ).toBeTruthy();
    fireEvent.click(dialog.getByRole('radio', { name: 'Until I open tomorrow' }));
    expect(dialog.getByText('Back Wed 10:00 am')).toBeTruthy();
    expect(dialog.getByRole('button', { name: 'Pause until Wed 10:00 am' })).toBeTruthy();
    fireEvent.click(dialog.getByRole('radio', { name: '2 hours' }));
    fireEvent.change(dialog.getByRole('combobox'), { target: { value: 'equipment' } });
    next = pausedUntil('2027-01-12T06:40:00.000Z');
    await press('Pause for 2 hours');
    expect(sent()).toEqual([
      ['POST', `${READ}/pause`, { minutes: 120, reason: 'equipment' }, 'csrf-1'],
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(status().textContent).toBe('Paused · back 4:40 pm');
  });

  it('offers no length past the next opening', async () => {
    // 11:10 pm, open until midnight; the store opens again at 0:30 am.
    vi.setSystemTime(new Date('2027-01-12T13:10:00.000Z'));
    now = {
      ...OPEN,
      latestShortEnd: '2027-01-12T14:30:00.000Z',
      openTimes: [
        { start: NOW, end: '2027-01-12T14:00:00.000Z' },
        { start: '2027-01-12T14:30:00.000Z', end: '2027-01-12T20:00:00.000Z' },
      ],
    };
    await mount();
    choose(/^Paused/);
    for (const name of ['30 min', '1 hour', 'Until I open tomorrow']) {
      expect(screen.getByRole('radio', { name })).toBeTruthy();
    }
    expect(screen.queryByRole('radio', { name: '2 hours' })).toBeNull();
    // The hour runs out: the longest length left takes its place, and nothing else is sent.
    await pass(21 * 60);
    expect(screen.queryByRole('radio', { name: '1 hour' })).toBeNull();
    next = pausedUntil('2027-01-12T14:30:00.000Z');
    await press('Pause until Wed 12:30 am');
    expect(sent()[0]?.[2]).toEqual({ minutes: null, reason: 'too-many-orders' });
  });

  it('says when a pause changes nothing, because the store is closed until later anyway', async () => {
    // 8:00 am on Wednesday; the store opens at 10:00 am.
    vi.setSystemTime(new Date('2027-01-12T22:00:00.000Z'));
    now = {
      ...OPEN,
      openNow: false,
      openTimes: [
        ...OPEN.openTimes.slice(1),
        { start: '2027-01-14T00:00:00.000Z', end: '2027-01-14T09:00:00.000Z' },
      ],
      // Twelve hours at most: before the next day's opening.
      latestShortEnd: '2027-01-13T10:00:00.000Z',
    };
    await mount();
    choose(/^Paused/);
    expect(screen.getByText(/this pause changes nothing/)).toBeTruthy();
    expect(screen.getByText('Back at 10:00 am')).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Until 8:00 pm' }));
    expect(screen.queryByText(/this pause changes nothing/)).toBeNull();
    expect(screen.getByText('Back Thu 10:00 am')).toBeTruthy();
  });

  it.each([
    [{ status: 409, code: 'store-status.closed-now' }, /closed for days\. Open it again first/],
    [{ status: 409, code: 'conflict.stale' }, /Someone changed the store status/],
    [{ status: 409, code: 'store-hours.switched-off' }, /hours are switched off right now/],
    [{ status: 403, code: 'access.denied' }, /You don't have permission/],
    [{ status: 503, code: 'access.unavailable' }, /was not changed\. Try again/],
    [
      {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'minutes', code: 'past-next-opening' }] },
      },
      /opens before that/,
    ],
  ])('says why it was refused: %o', async (refusal, text) => {
    await mount();
    choose(/^Paused/);
    next = refusal;
    await press('Pause for 1 hour');
    expect(screen.getByRole('alert').textContent).toMatch(text);
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('busy', () => {
  it('gives new orders the extra time, and says that only they get it', async () => {
    await mount();
    choose(/^Busy/);
    expect(screen.getByText('Busy now: orders take about 10 min longer')).toBeTruthy();
    expect(screen.queryByText('You can still order for later.')).toBeNull();
    expect(
      screen.getByText('Orders you already have keep their times and deadlines.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: '+15 min' }));
    expect(screen.getByText('Busy now: orders take about 15 min longer')).toBeTruthy();
    next = BUSY;
    await press('Set busy for 1 hour');
    expect(sent()).toEqual([['POST', `${READ}/busy`, { minutes: 60, extraMinutes: 15 }, 'csrf-1']]);
    expect(status().textContent).toBe('Busy +15 min · until 3:40 pm');
  });
});

describe('changing over and pressing twice', () => {
  it('goes from paused to busy, and says that the pause ends', async () => {
    now = pausedUntil('2027-01-12T05:40:00.000Z');
    await mount();
    choose(/^Busy/);
    expect(screen.getByText(/^This ends the pause/)).toBeTruthy();
    next = BUSY;
    await press('Set busy for 1 hour');
    expect(sent().map(([, path]) => path)).toEqual([`${READ}/busy`]);
    expect(status().textContent).toBe('Busy +15 min · until 3:40 pm');
    choose(/^Busy/);
    expect(screen.queryByText(/^This ends the pause/)).toBeNull();
  });

  it('sends one request however fast the button is pressed', async () => {
    await mount();
    choose(/^Paused/);
    next = pausedUntil('2027-01-12T05:40:00.000Z');
    const confirm = screen.getByRole('button', { name: 'Pause for 1 hour' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    await pass(0);
    expect(sent()).toHaveLength(1);
  });
});

describe('back to normal', () => {
  it('ends a pause at once from the menu, or with End now, and keeps the focus', async () => {
    now = pausedUntil('2027-01-12T05:40:00.000Z');
    await mount();
    await press('End now');
    expect(sent()).toEqual([['POST', `${READ}/end`, { id: 's1' }, 'csrf-1']]);
    expect(status().textContent).toBe('Open · closes 7:00 pm');
    expect(document.activeElement).toBe(status());
    expect(screen.queryByRole('button', { name: 'End now' })).toBeNull();
  });

  it('does nothing when the store takes orders already', async () => {
    await mount();
    choose(/^Taking orders/);
    await pass(0);
    expect(sent()).toEqual([]);
  });

  it('asks before it opens a store that is closed for days; busy and paused wait for that', async () => {
    now = CLOSED;
    await mount();
    choose(/^Busy.*Choose Taking orders first/);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('menuitemradio', { name: /^Taking orders/ }));
    expect(sent()).toEqual([]);
    await press('Open again');
    expect(sent()).toEqual([['POST', `${READ}/end`, { id: 'c1' }, 'csrf-1']]);
    expect(status().textContent).toContain('Open');
  });

  it('cancels a planned closing after a question, and leaves today as it is', async () => {
    now = { ...OPEN, closedDays: { ...CLOSED.closedDays!, firstDate: '2027-01-20' } };
    await mount();
    expect(status().textContent).toBe('Open · closes 7:00 pm');
    fireEvent.click(status());
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cancel the planned closing' }));
    expect(sent()).toEqual([]);
    await press('Cancel closing');
    expect(sent()).toEqual([['POST', `${READ}/end`, { id: 'c1' }, 'csrf-1']]);
  });
});

it('opens the same dialog as the Opening hours page to close for days', async () => {
  await mount();
  choose(/^Closed for days/);
  expect(screen.getByRole('dialog').textContent).toContain('Close the store for some days');
});
