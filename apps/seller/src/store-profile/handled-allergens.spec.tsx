// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StoreProfile } from './store-profile.tsx';
import type { StoreSettingsView } from './minimum-order.ts';
import type { StoreProfileView } from './types.ts';

const call = vi.mocked(callApi);
const profile: StoreProfileView = {
  version: 2,
  about: { 'en-AU': 'Family bakery.' },
  defaultLocale: 'en-AU',
  locales: ['en-AU'],
  logo: null,
  banner: null,
  aboutMaxLength: 2000,
  imageMaxBytes: 4 * 1024 * 1024,
};
const settings = (over: Partial<StoreSettingsView> = {}): StoreSettingsView => ({
  version: 3,
  minimumOrder: null,
  currency: 'AUD',
  maximumAmount: 100_000_00,
  handledAllergens: [],
  ...over,
});
const ALLERGENS = [
  { code: 'peanut', name: 'Peanut' },
  { code: 'milk', name: 'Milk' },
  { code: 'sesame', name: 'Sesame' },
];
const mount = (
  initial: StoreSettingsView | null = settings(),
  allergens: typeof ALLERGENS | null = ALLERGENS,
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <StoreProfile
        initial={profile}
        csrfToken="csrf"
        canEdit
        settings={initial}
        allergens={allergens}
      />
    </NextIntlClientProvider>,
  );
const save = () => screen.getByRole('button', { name: 'Save changes' });
const ok = (body: unknown) => ({ ok: true as const, status: 200, body });

beforeEach(() => {
  call.mockReset();
  call.mockResolvedValue({ ok: false, failure: { status: 0, code: 'network' } });
});
afterEach(cleanup);

describe('Allergens handled on site', () => {
  it('lists the Market allergens as ticks and says nothing is ticked yet', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Allergens handled on site' })).toBeTruthy();
    expect(screen.getAllByRole('checkbox')).toHaveLength(3);
    expect(screen.getByText(/None ticked/)).toBeTruthy();
  });

  it('is left out without the allergen list or the store settings', () => {
    mount(settings(), null);
    expect(screen.queryByRole('heading', { name: 'Allergens handled on site' })).toBeNull();
    cleanup();
    mount(null);
    expect(screen.queryByRole('heading', { name: 'Allergens handled on site' })).toBeNull();
  });

  it('saves the whole list in the Market order with the settings version', async () => {
    mount();
    call.mockResolvedValueOnce(
      ok(settings({ version: 4, handledAllergens: ['peanut', 'sesame'] })),
    );
    fireEvent.click(screen.getByRole('checkbox', { name: 'Sesame' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Peanut' }));
    fireEvent.click(save());
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'sellers/store-settings/handled-allergens',
        { expectedVersion: 3, handledAllergens: ['peanut', 'sesame'] },
        'csrf',
      ),
    );
    await screen.findByText('Saved now: Peanut, Sesame');
  });

  it('saves after the minimum order with the version that save answered', async () => {
    mount();
    call
      .mockResolvedValueOnce(
        ok(settings({ version: 4, minimumOrder: { amount: 5000, currency: 'AUD' } })),
      )
      .mockResolvedValueOnce(ok(settings({ version: 5, handledAllergens: ['milk'] })));
    fireEvent.change(screen.getByRole('textbox', { name: /Minimum order/ }), {
      target: { value: '50' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Milk' }));
    fireEvent.click(save());
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'sellers/store-settings/handled-allergens',
        { expectedVersion: 4, handledAllergens: ['milk'] },
        'csrf',
      ),
    );
  });

  it('tells a stale save and shows what is saved now', async () => {
    mount();
    call
      .mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'conflict.stale' } })
      .mockResolvedValueOnce(ok(settings({ version: 6, handledAllergens: ['milk'] })));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Peanut' }));
    fireEvent.click(save());
    await screen.findByText(/This setting was changed somewhere else\. Saved now: Milk/);
  });

  it('saves the minimum, then the allergens later, each with the version the last save answered', async () => {
    mount();
    call.mockResolvedValueOnce(
      ok(settings({ version: 4, minimumOrder: { amount: 5000, currency: 'AUD' } })),
    );
    fireEvent.change(screen.getByRole('textbox', { name: /Minimum order/ }), {
      target: { value: '50' },
    });
    fireEvent.click(save());
    await screen.findByText(/Current minimum/);
    call.mockResolvedValueOnce(ok(settings({ version: 5, handledAllergens: ['milk'] })));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Milk' }));
    fireEvent.click(save());
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'sellers/store-settings/handled-allergens',
        { expectedVersion: 4, handledAllergens: ['milk'] },
        'csrf',
      ),
    );
    await screen.findByText('Saved now: Milk');
    call.mockResolvedValueOnce(ok(settings({ version: 6 })));
    fireEvent.change(screen.getByRole('textbox', { name: /Minimum order/ }), {
      target: { value: '' },
    });
    fireEvent.click(save());
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'sellers/store-settings/minimum-order',
        { expectedVersion: 5, minimumOrder: null },
        'csrf',
      ),
    );
  });

  it('sends no allergen save when the minimum order save fails', async () => {
    mount();
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 503, code: 'sellers.unavailable' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /Minimum order/ }), {
      target: { value: '50' },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Milk' }));
    fireEvent.click(save());
    await waitFor(() => expect(call).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(
      call.mock.calls.some(([, path]) => path === 'sellers/store-settings/handled-allergens'),
    ).toBe(false);
  });

  it('discards the ticks', () => {
    mount(settings({ handledAllergens: ['milk'] }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Peanut' }));
    fireEvent.click(screen.getByRole('button', { name: /Discard/ }));
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Peanut' }).checked).toBe(false);
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Milk' }).checked).toBe(true);
  });

  it('tells "not on the list" only for a refused allergen', async () => {
    mount();
    call.mockResolvedValueOnce({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'expectedVersion', code: 'format' }] },
      },
    });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Peanut' }));
    fireEvent.click(save());
    await screen.findByText('Something went wrong. Try again.');
    expect(screen.queryByText(/not on the list any more/)).toBeNull();
  });

  it("lists a group's members together under its name", () => {
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <StoreProfile
          initial={profile}
          csrfToken="csrf"
          canEdit
          settings={settings()}
          allergens={[
            ...ALLERGENS,
            { code: 'almond', name: 'Almond' },
            { code: 'cashew', name: 'Cashew' },
          ]}
          allergenGroups={[{ code: 'tree-nuts', members: ['almond', 'cashew'] }]}
        />
      </NextIntlClientProvider>,
    );
    expect(screen.getByRole('group', { name: 'Tree nuts' })).toBeTruthy();
  });
});
