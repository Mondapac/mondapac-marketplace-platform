// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agree } from '../../test/confirm-question.ts';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { showStoreStatus } from '../store-status/use-store-status.ts';
import type { StoreStatusNow } from '../store-status/types.ts';
import { StoreHours } from './store-hours.tsx';
import { STORE_HOURS_PATH, type StoreHoursView } from './types.ts';

const call = vi.mocked(callApi);
const usual = [1, 2, 3, 4, 5].map((startDay) => ({
  startDay,
  startMinute: 540,
  lengthMinutes: 480,
}));
// 2027-01-04 is a Monday.
const TODAY = '2027-01-04';
const view = (over: Partial<StoreHoursView> = {}): StoreHoursView => ({
  enabled: true,
  version: 3,
  zone: 'Pacific/Auckland',
  week: usual,
  marketWeek: usual,
  specialDays: [],
  limits: { periodsPerDayMax: 2, specialDaysMax: 60, daysAheadMax: 400, closedDaysMax: 30 },
  calendar: {
    holidays: [
      { date: '2027-01-26', name: 'Harbour Day', note: 'Half of the region' },
      { date: '2027-02-01', name: 'Zed Day', note: null },
    ],
    occasions: ['Ramadan'],
  },
  ...over,
});
const mount = (initial = view(), canEdit = true, beforeApproval = false) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <StoreHours
        initial={initial}
        today={TODAY}
        csrfToken="csrf"
        canEdit={canEdit}
        status={{ closedDays: null }}
        canClose
        beforeApproval={beforeApproval}
      />
    </NextIntlClientProvider>,
  );
const card = (name: string) => within(screen.getByRole('region', { name }));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const type = (
  label: string,
  value: string,
  scope: Pick<typeof screen, 'getByLabelText'> = screen,
) => fireEvent.change(scope.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(button('Save changes'));
const sent = () => call.mock.calls.filter(([method]) => method === 'PUT').map(([, , body]) => body);
const answers = (body: unknown) => call.mockResolvedValue({ ok: true, status: 200, body } as never);
const refuses = (failure: object) => call.mockResolvedValueOnce({ ok: false, failure } as never);

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('the week', () => {
  it('follows Mondapac until the store turns its own hours on, and starts from the same hours', async () => {
    const own = view({ version: 1 });
    answers(own);
    mount(view({ version: 0, week: null }));
    expect(screen.queryByLabelText('Monday, opening time 1')).toBeNull();
    fireEvent.click(screen.getByRole('switch', { name: 'Use your own opening hours' }));
    expect(screen.getByLabelText<HTMLInputElement>('Monday, opening time 1').value).toBe('09:00');
    expect(screen.getByText('1 unsaved change')).toBeTruthy();
    save();
    await waitFor(() =>
      expect(sent()).toEqual([{ expectedVersion: 0, week: usual, specialDays: [] }]),
    );
    expect(call.mock.calls[0]?.[1]).toBe(STORE_HOURS_PATH);
    expect(call.mock.calls[0]?.[3]).toBe('csrf');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('sends null when the store goes back to Mondapac', async () => {
    answers(view({ version: 4, week: null }));
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Use your own opening hours' }));
    save();
    await waitFor(() => expect(sent()).toMatchObject([{ expectedVersion: 3, week: null }]));
  });

  it('opens and closes a day, and a second period of the day asks before it goes', async () => {
    mount();
    const saturday = screen.getByRole('switch', { name: 'Saturday' });
    fireEvent.click(saturday);
    expect(screen.getByLabelText<HTMLInputElement>('Saturday, opening time 1').value).toBe('09:00');
    fireEvent.click(button('Add hours to Saturday'));
    expect(screen.getByLabelText<HTMLInputElement>('Saturday, closing time 2').value).toBe('21:00');
    expect(screen.queryByRole('button', { name: 'Add hours to Saturday' })).toBeNull();
    fireEvent.click(button('Remove Saturday, 6:00 pm to 9:00 pm'));
    await agree();
    expect(screen.queryByLabelText('Saturday, opening time 2')).toBeNull();
    expect(document.activeElement).toBe(button('Add hours to Saturday'));
    fireEvent.click(button('Add hours to Saturday'));
    fireEvent.click(button('Remove Saturday, 9:00 am to 5:00 pm'));
    await agree();
    const left = screen.getByLabelText<HTMLInputElement>('Saturday, opening time 1');
    expect(document.activeElement).toBe(left);
    expect(left.value).toBe('18:00');
    fireEvent.click(saturday);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByText('With the changes on this page.')).toBeNull();
  });

  it('says when hours end the next day, and refuses the morning they run into', () => {
    mount();
    type('Monday, closing time 1', '01:00');
    expect(card('Weekly hours').getByText('Next day')).toBeTruthy();
    type('Tuesday, opening time 1', '00:30');
    expect(
      screen.getByText(
        'Tuesday starts before Monday ends at 1:00 am. Start Tuesday at 1:00 am or later.',
      ),
    ).toBeTruthy();
    const field = screen.getByLabelText('Tuesday, opening time 1');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain(
      'Tuesday starts before Monday ends',
    );
    expect(button('Save changes').disabled).toBe(true);
    type('Tuesday, opening time 1', '');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(
      screen.getByLabelText('Tuesday, closing time 1').getAttribute('aria-invalid'),
    ).toBeNull();
    type('Tuesday, opening time 1', '01:00');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    expect(button('Save changes').disabled).toBe(false);
  });

  it('before the approval has nothing to close, and says that no buyer sees the hours', async () => {
    answers(view({ version: 4 }));
    mount(view(), true, true);
    expect(screen.getByText(/Buyers can't see this until we approve your store/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: /Closed for days/ })).toBeNull();
    for (const day of screen.getAllByRole('switch', { name: /day$/, checked: true })) {
      fireEvent.click(day);
    }
    expect(screen.getByText('Turn on at least one day.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Closed for days' })).toBeNull();
  });

  it('cannot be saved with no open day', () => {
    mount(view({ week: usual.slice(0, 1) }));
    fireEvent.click(screen.getByRole('switch', { name: 'Monday' }));
    expect(screen.getByRole('alert').textContent).toBe(
      'Turn on at least one day. To stop orders for a while, use Closed for days.',
    );
    const target = screen.getByRole('link', { name: 'Closed for days' }).getAttribute('href')!;
    expect(document.querySelector(target)?.textContent).toContain('Closed for days');
    expect(button('Save changes').disabled).toBe(true);
  });

  it('copies the hours of one day to the ticked days', () => {
    mount();
    type('Monday, closing time 1', '20:00');
    fireEvent.click(button('Copy to other days'));
    const copy = dialog('Copy hours to other days');
    expect(copy.getByRole<HTMLButtonElement>('button', { name: 'Copy' }).disabled).toBe(true);
    fireEvent.click(copy.getByRole('checkbox', { name: 'Tuesday' }));
    fireEvent.click(copy.getByRole('checkbox', { name: 'Sunday' }));
    fireEvent.click(copy.getByRole('button', { name: 'Copy to 2 days' }));
    for (const day of ['Tuesday', 'Sunday']) {
      expect(screen.getByLabelText<HTMLInputElement>(`${day}, closing time 1`).value).toBe('20:00');
    }
    expect(screen.getByText('3 unsaved changes')).toBeTruthy();
  });
});

describe('special days', () => {
  it('takes several days with their own hours and a name, and shows them in the next 7 days', async () => {
    answers(view());
    mount();
    fireEvent.click(button('Add a day'));
    const add = dialog('Add a special day');
    fireEvent.click(add.getByRole('button', { name: 'Add' }));
    expect(add.getByRole('alert').textContent).toBe('Choose a date.');
    type('Date', '2027-01-05', add);
    type('Last date (optional)', '2027-01-06', add);
    fireEvent.click(add.getByRole('switch', { name: 'Open on this day' }));
    type('Special day, opening time 1', '15:00', add);
    type('Special day, closing time 1', '23:00', add);
    type('Name (optional)', 'Late days', add);
    fireEvent.click(add.getByRole('button', { name: 'Add' }));
    expect(card('Special days').getByText('3:00 pm to 11:00 pm')).toBeTruthy();
    expect(card('Next 7 days').getAllByText('Late days')).toHaveLength(2);
    save();
    const periods = [{ startMinute: 900, lengthMinutes: 480 }];
    await waitFor(() =>
      expect(sent()).toMatchObject([
        {
          specialDays: [
            { date: '2027-01-05', periods, label: 'Late days' },
            { date: '2027-01-06', periods, label: 'Late days' },
          ],
        },
      ]),
    );
  });

  it('refuses a date that is taken, and asks before one is removed', async () => {
    mount(
      view({
        specialDays: [
          { date: '2027-01-08', periods: [], label: 'Inventory' },
          { date: '2027-01-12', periods: [], label: 'Zed' },
        ],
      }),
    );
    fireEvent.click(button('Add a day'));
    const add = dialog('Add a special day');
    type('Date', '2027-01-08', add);
    fireEvent.click(add.getByRole('button', { name: 'Add' }));
    expect(add.getByRole('alert').textContent).toContain('is already a special day');
    fireEvent.click(add.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(button(/^Remove Inventory/));
    await agree();
    expect(document.activeElement).toBe(button(/^Edit Zed/));
    fireEvent.click(button(/^Remove Zed/));
    await agree();
    expect(card('Special days').getByText(/No special days yet/)).toBeTruthy();
    expect(document.activeElement).toBe(button('Add a day'));
    expect(screen.getByText('2 unsaved changes')).toBeTruthy();
  });

  it('adds the ticked public holidays as closed days; an occasion only brings its name', () => {
    mount();
    fireEvent.click(button('Add from calendar'));
    const calendar = dialog('Add from calendar');
    expect(calendar.getByText('Half of the region')).toBeTruthy();
    fireEvent.click(calendar.getByRole('checkbox', { name: /Harbour Day/ }));
    fireEvent.click(calendar.getByRole('button', { name: 'Add 1 closed day' }));
    expect(card('Special days').getByText('Harbour Day')).toBeTruthy();

    fireEvent.click(button('Add from calendar'));
    const again = dialog('Add from calendar');
    expect(again.getByRole<HTMLInputElement>('checkbox', { name: /Harbour Day/ }).disabled).toBe(
      true,
    );
    fireEvent.click(again.getByRole('button', { name: 'Add Ramadan' }));
    const add = dialog('Add a special day');
    expect(add.getByLabelText<HTMLInputElement>('Name (optional)').value).toBe('Ramadan');
    expect(add.getByLabelText<HTMLInputElement>('Date').value).toBe('');
  });

  it('marks a special day that the evening before runs into', () => {
    mount(
      view({
        week: [{ startDay: 1, startMinute: 1080, lengthMinutes: 480 }],
        specialDays: [
          { date: '2027-01-05', periods: [{ startMinute: 60, lengthMinutes: 60 }], label: null },
        ],
      }),
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'The day before is open until 2:00 am. Start at 2:00 am or later.',
    );
  });
});

describe('what the API answers', () => {
  it('puts a refusal on its row until the next change', async () => {
    mount(view({ specialDays: [{ date: '2027-01-08', periods: [], label: 'Halal day' }] }));
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    refuses({
      status: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'specialDays.0.label', code: 'claim-term' }] },
    });
    save();
    expect(await screen.findByText(/can't mention a certification/)).toBeTruthy();
    expect(screen.getByText('The hours were not saved. Fix what is marked below.')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    expect(screen.queryByText(/can't mention a certification/)).toBeNull();
  });

  it('says so when Mondapac has switched opening hours off', async () => {
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    refuses({ status: 409, code: 'store-hours.switched-off' });
    save();
    expect(await screen.findByText(/Opening hours are switched off right now/)).toBeTruthy();
    expect(screen.queryByText(/Try again/)).toBeNull();
  });

  it('keeps the draft when someone saved first, and saves on the new version', async () => {
    mount();
    fireEvent.click(screen.getByRole('switch', { name: 'Friday' }));
    refuses({ status: 409, code: 'conflict.stale' });
    answers(view({ version: 8 }));
    save();
    expect(await screen.findByRole('button', { name: /Show what changed/ })).toBeTruthy();
    save();
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()[1]).toMatchObject({ expectedVersion: 8 });
  });

  it('shows the hours without a control to who may only look', () => {
    mount(view({ specialDays: [{ date: '2027-01-08', periods: [], label: 'Inventory' }] }), false);
    expect(screen.queryByLabelText('Monday, opening time 1')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add a day' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(
      screen.getByRole<HTMLButtonElement>('switch', { name: 'Use your own opening hours' })
        .disabled,
    ).toBe(true);
    expect(card('Weekly hours').getAllByText('9:00 am to 5:00 pm')).toHaveLength(5);
  });
});

it('follows the store status in the top bar when it closes the store for days', () => {
  mount();
  expect(screen.getByText("Your store isn't closed for any days.")).toBeTruthy();
  const closedDays = { id: 'c', firstDate: TODAY, lastDate: '2027-01-06', message: 'Back soon' };
  act(() => showStoreStatus({ closedDays } as StoreStatusNow));
  expect(screen.getByText('Message for buyers: Back soon')).toBeTruthy();
});
