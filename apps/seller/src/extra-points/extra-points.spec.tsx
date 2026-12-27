// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ExtraPoints } from './extra-points.tsx';
import { costOf, type OwnShopPoints } from './types.ts';

const call = vi.mocked(callApi);
const PRODUCT = '01990000-0000-7000-8000-00000000d001';
const NONE: OwnShopPoints = {
  open: true,
  maxPerMajor: 5,
  price: { version: 0, pricePer100Minor: '100', currency: 'AUD' },
  taxRateBps: 1000,
  terms: null,
};
const terms = {
  version: 1,
  perMajor: 2,
  productIds: null,
  pricePer100Minor: '100',
  currency: 'AUD',
};
let own: OwnShopPoints;
let answer: Awaited<ReturnType<typeof callApi>>;

const show = async (seesProducts = false) => {
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="UTC">
      <ExtraPoints marketId="AU" seesProducts={seesProducts} csrfToken="csrf-1" />
    </NextIntlClientProvider>,
  );
  await screen.findByRole('switch');
};
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
const saves = () =>
  call.mock.calls.filter(([method]) => method === 'PUT').map(([, , body]) => body);

beforeEach(() => {
  own = NONE;
  answer = { ok: true, status: 200, body: terms };
  call.mockReset();
  call.mockImplementation((method) =>
    Promise.resolve(method === 'GET' ? { ok: true, status: 200, body: own } : answer),
  );
});
afterEach(cleanup);

it('counts what a sale costs as the server does', () => {
  expect(costOf(80, 2, '100', 1000)).toEqual({ points: 160, price: '160', tax: '16', all: '176' });
  expect(costOf(80, 1, '1', 1000)).toMatchObject({ price: '1', tax: '0' });
});

describe('Extra points', () => {
  it('turns them on at the price of today, with what they cost', async () => {
    await show();
    expect(button('Save').disabled).toBe(true);
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.change(screen.getByLabelText('Extra points for each $1.00'), {
      target: { value: '2' },
    });
    for (const text of ['160 points', '$1.60', '$0.16', '$1.76']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    fireEvent.click(button('Save'));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()).toEqual([
      { perMajor: 2, productIds: null, pricePer100Minor: 100, expectedVersion: 0 },
    ]);
  });

  it('wants a product once Chosen products is on', async () => {
    own = { ...NONE, terms };
    await show(true);
    fireEvent.click(screen.getByRole('radio', { name: 'Chosen products' }));
    fireEvent.click(button('Save'));
    expect(screen.getByText(/Choose at least one product/)).toBeTruthy();
    expect(saves()).toEqual([]);
  });

  it('keeps the agreed price until it is saved again, also with nothing else changed', async () => {
    own = {
      ...NONE,
      price: { version: 1, pricePer100Minor: '150', currency: 'AUD' },
      terms: { ...terms, productIds: [PRODUCT] },
    };
    await show();
    expect(screen.getByText(/You pay \$1\.00 for 100 points.*now \$1\.50/)).toBeTruthy();
    expect(screen.getByText('$1.60')).toBeTruthy();
    const per = screen.getByLabelText(/Extra points for each/);
    fireEvent.change(per, { target: { value: '3' } });
    expect(screen.getByText(/also changes your price .* from \$1\.00 to \$1\.50/)).toBeTruthy();
    fireEvent.change(per, { target: { value: '2' } });
    fireEvent.click(button('Save at the new price'));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()).toEqual([
      { perMajor: 2, productIds: [PRODUCT], pricePer100Minor: 150, expectedVersion: 1 },
    ]);
  });

  it('can only be turned off while closed', async () => {
    own = { ...NONE, open: false, taxRateBps: null, terms };
    await show();
    expect(screen.getByLabelText<HTMLSelectElement>(/Extra points for each/).disabled).toBe(true);
    expect(screen.queryByText('Tax on top')).toBeNull();
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(button('Save'));
    await waitFor(() => expect(saves()).toHaveLength(1));
    expect(saves()[0]).toMatchObject({ perMajor: 0, productIds: null, expectedVersion: 1 });
  });

  it('says what to do when the price changed meanwhile, and keeps the choice', async () => {
    await show();
    fireEvent.click(screen.getByRole('switch'));
    answer = { ok: false, failure: { status: 409, code: 'loyalty.shop-points-changed' } };
    fireEvent.click(button('Save'));
    await screen.findByText(/just changed/);
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
    own = { ...NONE, price: { version: 1, pricePer100Minor: '150', currency: 'AUD' } };
    fireEvent.click(button('Load again'));
    await waitFor(() => expect(screen.queryByText(/just changed/)).toBeNull());
  });
});
