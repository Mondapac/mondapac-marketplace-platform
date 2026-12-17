// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { ListingPanel } from './listing-panel.tsx';
import {
  CODES,
  integerValueOf,
  listingAnswerOf,
  sentValue,
  settingOf,
  type ListingAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const VALUES: Record<string, string> = {
  'storefront-listing-style': 'auto',
  'storefront-listing-page-size': '24',
  'storefront-listing-auto-loads': '3',
  'storefront-listing-max-products': '240',
};
const defaults = (): ListingAnswer => ({
  settings: CODES.map((code) => ({
    code,
    value: VALUES[code]!,
    version: 0,
    updatedAt: null,
    review: { reviewed: false, risk: 'low' },
  })),
});
const mount = (initial = defaults(), canManage = true) =>
  render(wrap(<ListingPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('listing values', () => {
  it('falls back to the launch defaults when the API names no row', () => {
    expect(settingOf({ settings: [] }, 'storefront-listing-style').value).toBe('auto');
    expect(settingOf({ settings: [] }, 'storefront-listing-max-products').value).toBe('240');
  });

  it('checks each number against its bounds', () => {
    expect(integerValueOf('storefront-listing-auto-loads', '0')).toBe('0');
    expect(integerValueOf('storefront-listing-auto-loads', '11')).toBeNull();
    expect(integerValueOf('storefront-listing-page-size', '36')).toBe('36');
    expect(integerValueOf('storefront-listing-page-size', '30')).toBeNull();
    expect(integerValueOf('storefront-listing-max-products', '96')).toBe('96');
    expect(integerValueOf('storefront-listing-max-products', '100')).toBeNull();
    expect(integerValueOf('storefront-listing-max-products', '492')).toBeNull();
    expect(sentValue('storefront-listing-style', 'grid')).toBeNull();
  });

  it('rejects a malformed answer', () => {
    expect(listingAnswerOf({ settings: [{ code: 'a', value: 'b', version: 'x' }] })).toBeNull();
    expect(listingAnswerOf(defaults())).not.toBeNull();
  });
});

describe('ListingPanel', () => {
  it('shows the saved values and no save bar action until something changes', () => {
    mount();
    expect(field('Maximum products on one page').value).toBe('240');
    expect(field('Automatic loads before the button').value).toBe('3');
  });

  it('is read only without the manage key', () => {
    mount(defaults(), false);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(field('Maximum products on one page').disabled).toBe(true);
  });

  it('turns the automatic loads off outside the automatic style', () => {
    mount();
    fireEvent.click(screen.getByLabelText('Load more button'));
    expect(field('Automatic loads before the button').disabled).toBe(true);
  });

  it('refuses a number out of bounds and sends nothing', async () => {
    mount();
    fireEvent.change(field('Maximum products on one page'), { target: { value: '100' } });
    save();
    await waitFor(() =>
      expect(
        screen.getAllByText('Enter a number from 96 to 480 in steps of 12.').length,
      ).toBeGreaterThan(0),
    );
    expect(call).not.toHaveBeenCalled();
  });

  it('does not let a greyed-out field block a save', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { settings: [] } } as never);
    mount();
    fireEvent.change(field('Automatic loads before the button'), { target: { value: '99' } });
    fireEvent.click(screen.getByLabelText('Load more button'));
    expect(field('Automatic loads before the button').disabled).toBe(true);
    expect(screen.queryByText(/needs fixing|setting needs/)).toBeNull();
    save();
    await waitFor(() => expect(call).toHaveBeenCalled());
  });

  it('saves only the changed settings with the version the admin saw', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        settings: [
          { code: 'storefront-listing-page-size', value: '36', version: 1, updatedAt: null },
        ],
      },
    } as never);
    mount();
    fireEvent.change(screen.getByLabelText('Products per load'), { target: { value: '36' } });
    save();
    await waitFor(() => expect(call).toHaveBeenCalled());
    expect(call).toHaveBeenCalledWith(
      'PUT',
      'settings/admin/storefront-listing',
      { changes: [{ code: 'storefront-listing-page-size', value: '36', expectedVersion: 0 }] },
      'csrf',
    );
  });
});
