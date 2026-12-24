// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agree } from '../../../test/confirm-question.ts';
import messages from '../../../messages/en.json';

vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { CloseForDays } from './close-for-days.tsx';
import {
  CLOSING_PATH,
  CLOSING_PREVIEW_PATH,
  closingPreviewOf,
  STATUS_END_PATH,
  storeStatusOf,
  type StoreClosing,
} from './types.ts';

const call = vi.mocked(callApi);
const TODAY = '2027-01-04';
const CLOSING: StoreClosing = {
  id: 'closing-1',
  firstDate: '2027-01-08',
  lastDate: '2027-01-10',
  message: 'Back on Monday',
};
const ORDER = {
  reference: 'MP-1-A',
  deliveryMethod: 'pickup',
  deliveryWindow: null,
  accepted: false,
  ready: false,
};
const preview = (orders: readonly object[], confirmation = 'token') => ({
  firstDate: '2027-01-04',
  lastDate: '2027-01-06',
  orders,
  total: orders.length,
  more: false,
  confirmation,
});
const ok = (body: unknown) => ({ ok: true, status: 200, body }) as never;
const refused = (failure: object) => ({ ok: false, failure }) as never;
const sent = (path: string) =>
  call.mock.calls.filter((one) => one[1] === path).map((one) => one[2]);

const onChange = vi.fn();
const mount = (closing: StoreClosing | null = null, over: object = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <CloseForDays
        closing={closing}
        readable
        today={TODAY}
        zone="Pacific/Auckland"
        limits={{ periodsPerDayMax: 4, specialDaysMax: 60, daysAheadMax: 400, closedDaysMax: 14 }}
        canClose
        csrfToken="csrf"
        onChange={onChange}
        {...over}
      />
    </NextIntlClientProvider>,
  );
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => {
  call.mockReset();
  onChange.mockReset();
});
afterEach(cleanup);

describe('closing for days', () => {
  it('shows the open orders and closes only when the member takes them on', async () => {
    call.mockResolvedValueOnce(ok(preview([ORDER])));
    mount();
    fireEvent.click(button('Close for days'));
    type('Last day', '2027-01-06');
    expect(await screen.findByText('1 order needs you before you close')).toBeTruthy();
    expect(screen.getByText('MP-1-A')).toBeTruthy();
    expect(sent(CLOSING_PREVIEW_PATH)).toEqual([{ firstDate: TODAY, lastDate: '2027-01-06' }]);
    expect(button('Close for 3 days').disabled).toBe(true);

    fireEvent.click(screen.getByRole('checkbox', { name: 'I will finish or reject these orders' }));
    type('Message for buyers', ' Back soon ');
    call.mockResolvedValueOnce(ok({ closedDays: CLOSING }));
    fireEvent.click(button('Close for 3 days'));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(CLOSING));
    expect(sent(CLOSING_PATH)).toEqual([
      { firstDate: TODAY, lastDate: '2027-01-06', message: 'Back soon', confirmation: 'token' },
    ]);
    expect(screen.queryByRole('dialog', { name: 'Close the store for some days' })).toBeNull();
  });

  it('asks again with the new list when the orders changed meanwhile', async () => {
    call.mockResolvedValueOnce(ok(preview([])));
    mount();
    fireEvent.click(button('Close for days'));
    type('Last day', '2027-01-06');
    await screen.findByText('You have no open orders on these days.');
    call.mockResolvedValueOnce(refused({ status: 409, code: 'store-status.orders-changed' }));
    call.mockResolvedValueOnce(ok(preview([ORDER], 'second')));
    fireEvent.click(button('Close for 3 days'));
    expect(await screen.findByText('MP-1-A')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Your open orders have changed');
    expect(button('Close for 3 days').disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('refuses dates by itself, and in words what the API refuses', async () => {
    mount();
    fireEvent.click(button('Close for days'));
    type('Last day', '2027-01-20');
    expect(screen.getByRole('alert').textContent).toContain('up to 14 days');
    type('First day', '2027-01-12');
    type('Last day', '2027-01-11');
    expect(screen.getByRole('alert').textContent).toBe('The last day is before the first day.');
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce(
      refused({
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'lastDate', code: 'too-little-open-time' }] },
      }),
    );
    type('Last day', '2027-01-13');
    expect(await screen.findByText(/Too little open time/)).toBeTruthy();
    expect(button('Close for 2 days').disabled).toBe(true);
  });
});

describe('a closing that is set', () => {
  it('is cancelled after a question', async () => {
    call.mockResolvedValue(ok({ closedDays: null }));
    mount(CLOSING);
    expect(screen.getByText('Planned')).toBeTruthy();
    expect(screen.getByText('Message for buyers: Back on Monday')).toBeTruthy();
    fireEvent.click(button('Cancel closing'));
    expect(call).not.toHaveBeenCalled();
    await agree('Cancel closing');
    await waitFor(() => expect(onChange).toHaveBeenCalledWith(null));
    expect(sent(STATUS_END_PATH)).toEqual([{ id: 'closing-1' }]);
  });

  it('in force keeps its first day', () => {
    call.mockResolvedValue(ok(preview([])));
    mount({ ...CLOSING, firstDate: '2027-01-02', lastDate: '2027-01-05' });
    expect(screen.getByText('Closed now')).toBeTruthy();
    expect(button('Open again')).toBeTruthy();
    fireEvent.click(button('Change dates'));
    const dialog = within(screen.getByRole('dialog', { name: 'Close the store for some days' }));
    expect(dialog.getByLabelText<HTMLInputElement>('First day').readOnly).toBe(true);
    expect(dialog.queryByRole('alert')).toBeNull();
  });

  it('has no button without the key, or when the status could not be read', () => {
    mount(CLOSING, { canClose: false });
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    mount(null, { readable: false });
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByText(/couldn't be loaded/)).toBeTruthy();
  });
});

describe('the answers of the API', () => {
  it('are taken only when they are whole', () => {
    expect(storeStatusOf({ status: 'open', closedDays: CLOSING })).toEqual({ closedDays: CLOSING });
    expect(storeStatusOf({})).toBeNull();
    expect(storeStatusOf({ closedDays: { id: 'x' } })).toBeNull();
    expect(closingPreviewOf(preview([ORDER]))).toEqual(preview([ORDER]));
    expect(closingPreviewOf({ ...preview([]), confirmation: null })).toBeNull();
    expect(closingPreviewOf(preview([{ ...ORDER, deliveryMethod: 'drone' }]))).toBeNull();
  });
});
