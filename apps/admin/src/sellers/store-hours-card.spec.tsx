// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../../messages/en.json';
import { StoreHoursCard } from './store-hours-card.tsx';
import { storeHoursOf, type SellerStoreHours } from './store-hours-types.ts';

const nineToFive = (startDay: number) => ({ startDay, startMinute: 540, lengthMinutes: 480 });
const HOURS: SellerStoreHours = {
  enabled: true,
  zone: 'Australia/Perth',
  week: [
    nineToFive(1),
    { startDay: 2, startMinute: 420, lengthMinutes: 300 },
    { startDay: 2, startMinute: 840, lengthMinutes: 240 },
    { startDay: 5, startMinute: 1080, lengthMinutes: 480 },
    { startDay: 6, startMinute: 0, lengthMinutes: 1440 },
  ],
  marketWeek: [nineToFive(1), nineToFive(3)],
  specialDays: [],
  status: 'open',
  openNow: true,
  changesAt: '2027-01-12T09:00:00Z',
  shortStatus: null,
  closedDays: null,
  pauses: { count: 0, minutes: 0, openMinutes: 0, reasons: [], more: false },
};

const view = (hours: SellerStoreHours | null) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StoreHoursCard hours={hours} />
    </NextIntlClientProvider>,
  );
/** The text of a row's value: the term's own list row. Its no-break spaces read as spaces. */
const valueOf = (label: string) =>
  screen
    .getByText(label, { selector: 'dt' })
    .parentElement?.querySelector('dd')
    ?.textContent.replaceAll('\u00a0', ' ');

afterEach(cleanup);

describe('seller Opening hours card (seller panel upgrade PR 1.7)', () => {
  it('writes the week on the store’s clock, over midnight and round the clock too', () => {
    view(HOURS);
    expect(valueOf('Monday')).toBe('9:00 am to 5:00 pm');
    expect(valueOf('Tuesday')).toBe('7:00 am to 12:00 pm, 2:00 pm to 6:00 pm');
    expect(valueOf('Wednesday')).toBe('Closed');
    expect(valueOf('Friday')).toBe('6:00 pm to 2:00 am (next day)');
    expect(valueOf('Saturday')).toBe('Open 24 hours');
    expect(screen.getByText("Times are on the store's clock (Australia/Perth).")).toBeTruthy();
    // 09:00 UTC is 17:00 in Perth.
    expect(valueOf('Now')).toMatch(/^Openuntil 12 Jan, 5:00.pm$/u);
    expect(screen.queryByText(/follows the Market's hours/)).toBeNull();
  });

  it('says whose week it is, and that the switch is off', () => {
    view({ ...HOURS, enabled: false, week: null });
    expect(screen.getByText(/It follows the Market's hours/)).toBeTruthy();
    expect(valueOf('Tuesday')).toBe('Closed');
    expect(valueOf('Wednesday')).toBe('9:00 am to 5:00 pm');
    expect(screen.getByText(/are off in this Market/)).toBeTruthy();
  });

  it('shows a pause with its reason, and the pauses of 30 days', () => {
    view({
      ...HOURS,
      status: 'paused',
      shortStatus: { until: '2027-01-12T05:00:00Z', extraMinutes: null, reason: 'equipment' },
      pauses: {
        count: 3,
        minutes: 260,
        openMinutes: 45,
        reasons: [
          { reason: 'equipment', count: 2, minutes: 240 },
          { reason: 'a-reason-of-tomorrow', count: 1, minutes: 20 },
        ],
        more: false,
      },
    });
    expect(valueOf('Now')).toMatch(/^Pauseduntil 12 Jan, 1:00.pm\. Reason: Equipment problem$/u);
    const pauses = valueOf('Paused in the last 30 days');
    expect(pauses).toContain('4 h 20 min in 3 pauses');
    expect(pauses).toContain("45 min of it in opening hours, by today's hours");
    expect(pauses).toContain('Equipment problem: 4 h (2 pauses)');
    expect(pauses).toContain('Another reason: 20 min (1 pause)');
  });

  it('says "at least" when some pauses were left out', () => {
    view({ ...HOURS, pauses: { ...HOURS.pauses, count: 500, minutes: 60, more: true } });
    expect(valueOf('Paused in the last 30 days')).toContain('At least 1 h in 500 pauses');
  });

  it('shows busy only while the store is open, and closed until it opens', () => {
    const busy = {
      ...HOURS,
      status: 'busy' as const,
      shortStatus: { until: '2027-01-12T05:00:00Z', extraMinutes: 30, reason: null },
    };
    view(busy);
    expect(valueOf('Now')).toMatch(/^Busy, \+30 minuntil 12 Jan, 1:00.pm$/u);
    cleanup();
    view({ ...busy, openNow: false });
    expect(valueOf('Now')).toMatch(/^Closeduntil 12 Jan, 5:00.pm$/u);
  });

  it('shows a closing for days now, or as planned, with its message', () => {
    const closedDays = {
      firstDate: '2027-01-20',
      lastDate: '2027-01-24',
      message: 'Back after the renovation',
    };
    view({ ...HOURS, closedDays });
    expect(valueOf('Planned closing')).toMatch(/^20.24 Jan 2027$/u);
    expect(valueOf('Message to buyers')).toBe('Back after the renovation');
    cleanup();
    view({ ...HOURS, status: 'closed', openNow: false, closedDays });
    expect(valueOf('Now')).toMatch(/^Closed for days20.24 Jan 2027$/u);
    expect(screen.queryByText('Planned closing')).toBeNull();
  });

  it('lists the first special days and the rest on request', () => {
    view({
      ...HOURS,
      specialDays: [1, 2, 3, 4, 5, 6, 7].map((day) => ({
        date: `2027-02-0${day}`,
        periods: day === 1 ? [{ startMinute: 600, lengthMinutes: 120 }] : [],
        label: day === 2 ? 'Stocktake' : null,
      })),
    });
    expect(valueOf('Mon, 1 Feb 2027')).toBe('10:00 am to 12:00 pm');
    expect(valueOf('Tue, 2 Feb 2027')).toBe('Closed · Stocktake');
    expect(screen.queryByText('Sun, 7 Feb 2027')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show all 7 days' }));
    expect(valueOf('Sun, 7 Feb 2027')).toBe('Closed');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says so when the hours could not be read', () => {
    view(null);
    expect(screen.getByText("This store's opening hours could not be read.")).toBeTruthy();
  });

  it('checks the answer, and refuses one it does not understand', () => {
    expect(storeHoursOf({ ...HOURS, version: 7 })).toEqual(HOURS);
    for (const broken of [
      null,
      { ...HOURS, status: 'asleep' },
      { ...HOURS, week: [{ startDay: 1 }] },
      { ...HOURS, marketWeek: null },
      { ...HOURS, specialDays: [{ date: '2027-02-01', periods: null, label: null }] },
      { ...HOURS, shortStatus: {} },
      { ...HOURS, closedDays: { firstDate: '2027-02-01' } },
      { ...HOURS, pauses: { ...HOURS.pauses, reasons: [{ reason: 'other' }] } },
    ]) {
      expect(storeHoursOf(broken)).toBeNull();
    }
  });
});
