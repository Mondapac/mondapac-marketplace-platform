// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { ShopPriceCard } from './shop-price-card.tsx';
import type { ShopPointsPriceView } from './types.ts';

const call = vi.mocked(callApi);
const VIEW: ShopPointsPriceView = {
  version: 2,
  pricePer100Minor: '100',
  currency: 'AUD',
  open: false,
  maxPricePer100Minor: '1000',
  worthPer100Minor: '83',
};
const show = (over: Partial<ShopPointsPriceView> = {}, publisher = true) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <StepUpProvider>
        <ShopPriceCard initial={{ ...VIEW, ...over }} publisher={publisher} csrfToken="csrf-1" />
      </StepUpProvider>
    </NextIntlClientProvider>,
  );
const ACTION = 'loyalty.program.publish';
const LOSS = /Mondapac pays the difference/;
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const type = (value: string) =>
  fireEvent.change(screen.getByLabelText(/^Price of 100 points/), { target: { value } });

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  call.mockReset();
});
afterEach(cleanup);

it('shows the price beside the worth, and warns when Mondapac pays the difference', () => {
  show();
  expect(document.body.textContent).toContain('$1.00');
  expect(document.body.textContent).toContain('$0.83');
  expect(screen.queryByText(LOSS)).toBeNull();
  cleanup();
  show({ worthPer100Minor: '101' }, false);
  expect(screen.getByText(LOSS)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Change the price' })).toBeNull();
  cleanup();
  show({ worthPer100Minor: null });
  expect(screen.getByText('No reward gives money')).toBeTruthy();
});

it('saves a price in range with the version it read, after a two-step code, and warns before', async () => {
  const code = { status: 403, code: 'second-factor.required', details: { actionKey: ACTION } };
  call.mockResolvedValueOnce({ ok: false, failure: code });
  call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'step-up-verified' } });
  call.mockResolvedValue({
    ok: true,
    status: 200,
    body: { version: 3, pricePer100Minor: '80', currency: 'AUD' },
  });
  show();
  press('Change the price');
  for (const wrong of ['', '0', '10.01', '1.234']) {
    type(wrong);
    press('Save price');
    expect(screen.getByText('Enter an amount above zero, at most $10.00.')).toBeTruthy();
  }
  expect(call).not.toHaveBeenCalled();
  type('0.80');
  expect(within(screen.getByRole('dialog')).getByText(LOSS)).toBeTruthy();
  press('Save price');
  await screen.findByRole('dialog', { name: 'Confirm it is you' });
  fireEvent.change(document.querySelector('input[autocomplete="one-time-code"]')!, {
    target: { value: '123456' },
  });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  const put = [
    'PUT',
    'loyalty/admin/shop-points',
    { pricePer100Minor: 80, expectedVersion: 2 },
    'csrf-1',
  ];
  expect(call.mock.calls.filter(([method]) => method === 'PUT')).toEqual([put, put]);
  expect(document.body.textContent).toContain('$0.80');
});

it('loads the price again after another admin changed it', async () => {
  call.mockResolvedValueOnce({
    ok: false,
    failure: { status: 409, code: 'loyalty.shop-points-changed' },
  });
  call.mockResolvedValueOnce({
    ok: true,
    status: 200,
    body: { ...VIEW, version: 3, pricePer100Minor: '150' },
  });
  show();
  press('Change the price');
  type('2');
  press('Save price');
  await screen.findByText('Another admin changed the price. Load it again to see it.');
  press('Load again');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(document.body.textContent).toContain('$1.50');
});
