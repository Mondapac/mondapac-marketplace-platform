// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', async () => {
  const api = await import('../api/client.ts');
  return {
    useGuardedCall: () => api.callApi,
    isStepUpCancelled: (result: { ok: boolean; failure?: { code: string } }) =>
      !result.ok && result.failure?.code === 'step-up.cancelled',
  };
});

import { callApi } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { FoodDataPanel } from './food-data-panel.tsx';
import {
  BUYER_TEXTS,
  foodDataAnswerOf,
  numberValueOf,
  settingOf,
  textValueOf,
  type FoodDataAnswer,
} from './types.ts';

// Settings › Food data: the buyer site switch (owner request, 19 Dec 2026), the entry
// methods with their status, the label thresholds and the "free from" coverage.

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const row = (code: string, value: string, version = 0) => ({
  code,
  value,
  version,
  updatedAt: null,
});
const defaults = (over: Partial<FoodDataAnswer> = {}): FoodDataAnswer => ({
  settings: [
    row('food-buyer-display', 'off'),
    row('food-entry-label-photo', 'off'),
    row('food-entry-barcode', 'off'),
    row('food-low-sugar-max-g', '5'),
    row('food-low-salt-max-mg', '120'),
    row('food-low-carb-max-g', '5'),
    row('food-free-from-coverage-percent', '50'),
  ],
  labelRead: { ready: false, reason: 'method-off' },
  barcodeAvailable: false,
  ...over,
});
const mount = (initial = defaults(), canManage = true) =>
  render(wrap(<FoodDataPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const toggle = (label: string) => screen.getByRole<HTMLButtonElement>('switch', { name: label });
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('food data answers', () => {
  it('falls back to the starting values when the API names no row', () => {
    expect(settingOf({ settings: [] }, 'food-buyer-display')).toMatchObject({ value: 'off' });
    expect(settingOf({ settings: [] }, 'food-low-salt-max-mg')).toMatchObject({ value: '120' });
  });

  it('takes a whole number within the bounds only', () => {
    expect(numberValueOf('food-free-from-coverage-percent', ' 60 ')).toBe('60');
    for (const typed of ['0', '101', '1.5', 'ten']) {
      expect(numberValueOf('food-free-from-coverage-percent', typed), typed).toBeNull();
    }
  });

  it('reads a buyer text missing from the answer as the site text (none)', () => {
    expect(settingOf({ settings: [] }, 'food-text-match')).toMatchObject({ value: 'none' });
  });

  it('tidies a buyer text and checks its placeholder, braces, characters and length', () => {
    const match = BUYER_TEXTS[0];
    const count = BUYER_TEXTS.find((text) => text.key === 'cart-count')!;
    const footer = BUYER_TEXTS.find((text) => text.key === 'cart-footer')!;
    expect(textValueOf(match, '  Suits   you: {names}. ')).toEqual({
      value: 'Suits you: {names}.',
    });
    expect(textValueOf(match, '   ')).toEqual({ value: 'none' });
    expect(textValueOf(match, 'Suits you.')).toEqual({ problem: 'placeholder' });
    expect(textValueOf(match, '{names} and {names}')).toEqual({ problem: 'placeholder' });
    expect(textValueOf(count, '{names} items')).toEqual({ problem: 'placeholder' });
    expect(textValueOf(count, '{count} items for {name}')).toEqual({ problem: 'braces' });
    expect(textValueOf(footer, 'Read {it}')).toEqual({ problem: 'braces' });
    expect(textValueOf(footer, 'Read <b>it</b>')).toEqual({ problem: 'characters' });
    expect(textValueOf(footer, 'None')).toEqual({ problem: 'characters' });
    expect(textValueOf(footer, 'a'.repeat(201))).toEqual({ problem: 'too-long' });
    expect(textValueOf(footer, 'a'.repeat(200))).toEqual({ value: 'a'.repeat(200) });
  });

  it('refuses an answer that is not a list of rows, and reads a missing status as not ready', () => {
    expect(foodDataAnswerOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(foodDataAnswerOf({ settings: [] })).toEqual({
      settings: [],
      labelRead: { ready: false, reason: null },
      barcodeAvailable: false,
    });
  });
});

describe('FoodDataPanel', () => {
  it('shows the buyer site switch off by default, as a toggle', () => {
    mount();
    expect(toggle('Show diet and allergen data to buyers').getAttribute('aria-checked')).toBe(
      'false',
    );
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('switches the buyer site on and saves it with its version', async () => {
    call
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: { settings: [row('food-buyer-display', 'on', 1)] },
      })
      .mockResolvedValueOnce({ ok: true, status: 200, body: defaults() });
    mount();
    fireEvent.click(toggle('Show diet and allergen data to buyers'));
    save();
    await expectToast('Food data settings saved.', 'success');
    expect(call.mock.calls[0]?.[0]).toBe('PUT');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [{ code: 'food-buyer-display', value: 'on', expectedVersion: 0 }],
    });
  });

  it('keeps the barcode switch locked while its licence is pending', () => {
    mount();
    expect(toggle('Barcode lookup, seller confirms').disabled).toBe(true);
    expect(screen.getByText(/licence is still being checked/)).toBeTruthy();
  });

  it('lets a saved-on barcode switch go off and back on while its licence is pending', () => {
    const initial = defaults();
    mount({
      ...initial,
      settings: initial.settings.map((r) =>
        r.code === 'food-entry-barcode' ? row(r.code, 'on', 1) : r,
      ),
    });
    const barcode = () => toggle('Barcode lookup, seller confirms');
    expect(barcode().disabled).toBe(false);
    fireEvent.click(barcode());
    expect(barcode().getAttribute('aria-checked')).toBe('false');
    expect(barcode().disabled).toBe(false);
    fireEvent.click(barcode());
    expect(barcode().getAttribute('aria-checked')).toBe('true');
  });

  it('keeps a threshold outside its bounds on the page', async () => {
    mount();
    fireEvent.change(field('Low salt: maximum sodium (mg per 100 g or 100 mL)'), {
      target: { value: '5000' },
    });
    save();
    expect(await screen.findAllByText('Enter a whole number from 0 to 2000.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('is read-only without the manage key', () => {
    mount(defaults(), false);
    expect(toggle('Show diet and allergen data to buyers').disabled).toBe(true);
    expect(field('Low sugar: maximum sugars (g per 100 g or 100 mL)').disabled).toBe(true);
    expect(screen.getByText('You can see these settings but not change them.')).toBeTruthy();
  });

  it('sends the buyer switch and a changed number together, each with its version', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: { settings: [] } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: defaults() });
    mount();
    fireEvent.click(toggle('Show diet and allergen data to buyers'));
    fireEvent.change(field('Low salt: maximum sodium (mg per 100 g or 100 mL)'), {
      target: { value: '150' },
    });
    save();
    await expectToast('Food data settings saved.', 'success');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [
        { code: 'food-buyer-display', value: 'on', expectedVersion: 0 },
        { code: 'food-low-salt-max-mg', value: '150', expectedVersion: 0 },
      ],
    });
  });

  it('keeps the draft and says nothing when the two-step code is cancelled', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'step-up.cancelled' } });
    mount();
    fireEvent.click(toggle('Show diet and allergen data to buyers'));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(toggle('Show diet and allergen data to buyers').getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.queryByText(/Something went wrong/)).toBeNull();
  });

  it('keeps the draft and says so when the API refuses the save', async () => {
    call.mockResolvedValueOnce({ ok: false, failure: { status: 403, code: 'access.denied' } });
    mount();
    fireEvent.click(toggle('Show diet and allergen data to buyers'));
    save();
    expect(
      await screen.findByText("You don't have permission to change these settings."),
    ).toBeTruthy();
    expect(toggle('Show diet and allergen data to buyers').getAttribute('aria-checked')).toBe(
      'true',
    );
  });

  it('on a stale version reads the settings again to compare', async () => {
    call
      .mockResolvedValueOnce({ ok: false, failure: { status: 409, code: 'settings.conflict' } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: defaults() });
    mount();
    fireEvent.click(toggle('Show diet and allergen data to buyers'));
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call.mock.calls[1]).toEqual(['GET', 'settings/admin/food-data']);
  });

  it('shows each buyer text box empty with the site text, and saves a typed one', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: { settings: [] } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: defaults() });
    mount();
    const box = field('Cart: warning footer');
    expect(box.value).toBe('');
    expect(box.getAttribute('placeholder')).toBe(
      "Based on the seller's information. Always check the label before eating.",
    );
    fireEvent.change(box, { target: { value: ' Always read the label. ' } });
    save();
    await expectToast('Food data settings saved.', 'success');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [
        { code: 'food-text-cart-footer', value: 'Always read the label.', expectedVersion: 0 },
      ],
    });
  });

  it('sends none when a saved buyer text is emptied, so the site text comes back', async () => {
    call
      .mockResolvedValueOnce({ ok: true, status: 200, body: { settings: [] } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: defaults() });
    const initial = defaults();
    mount({ ...initial, settings: [...initial.settings, row('food-text-unknown', 'Not now.', 2)] });
    const box = field('Product page: cannot check now');
    expect(box.value).toBe('Not now.');
    fireEvent.change(box, { target: { value: '' } });
    save();
    await expectToast('Food data settings saved.', 'success');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [{ code: 'food-text-unknown', value: 'none', expectedVersion: 2 }],
    });
  });

  it('keeps a buyer text without its placeholder on the page', async () => {
    mount();
    fireEvent.change(field('Product page: matches food preferences'), {
      target: { value: 'This suits you.' },
    });
    save();
    expect(await screen.findAllByText('Keep {names} exactly once.')).not.toHaveLength(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('counts no change when a text differs from the saved one only by spaces', () => {
    const initial = defaults();
    mount({ ...initial, settings: [...initial.settings, row('food-text-unknown', 'Not now.', 1)] });
    fireEvent.change(field('Product page: cannot check now'), { target: { value: ' Not  now. ' } });
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });
});
