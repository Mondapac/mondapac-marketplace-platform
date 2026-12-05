// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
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
import { ReviewsSettingsPanel } from './reviews-settings-panel.tsx';
import {
  HISTORY_CODES,
  historyOf,
  numberValueOf,
  reviewsSettingsOf,
  type ReviewsSettingsAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const row = (code: string, value: string, version = 0, reviewed = false) => ({
  code,
  value,
  version,
  updatedAt: null,
  review: { reviewed, risk: 'low' },
});
const VALUES: Readonly<Record<string, string>> = {
  'reviews-status': 'off',
  'reviews-emergency-stop': 'off',
  'reviews-review-window-days': '60',
  'reviews-edit-window-days': '30',
  'reviews-title-max-length': '120',
  'reviews-body-max-length': '2000',
  'reviews-publish-mode': 'publish-clean',
  'reviews-repeated-char-run': '8',
  'reviews-repeated-word-share': '60',
  'reviews-daily-cap': '20',
  'reviews-reply-edit-window-days': '7',
  'reviews-reply-max-length': '2000',
};
const defaults = (overrides: Readonly<Record<string, string>> = {}, reviewed = false) => ({
  settings: HISTORY_CODES.map((code) =>
    row(code, overrides[code] ?? VALUES[code] ?? 'on', 0, reviewed),
  ),
});
const mount = (initial: ReviewsSettingsAnswer = defaults(), canManage = true) =>
  render(wrap(<ReviewsSettingsPanel initial={initial} canManage={canManage} csrfToken="csrf" />));
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const openTab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('buyer reviews settings answers', () => {
  it('takes whole numbers within the bounds only', () => {
    expect(numberValueOf('reviews-review-window-days', ' 90 ')).toBe('90');
    for (const typed of ['', '6', '181', '1.5', '060', 'ten']) {
      expect(numberValueOf('reviews-review-window-days', typed), typed).toBeNull();
    }
    expect(numberValueOf('reviews-edit-window-days', '0')).toBe('0');
    expect(numberValueOf('reviews-repeated-word-share', '49')).toBeNull();
  });

  it('refuses an answer that is malformed or misses a setting of the page', () => {
    expect(reviewsSettingsOf(defaults())).not.toBeNull();
    expect(reviewsSettingsOf({ settings: [{ code: 'x', value: 1, version: 0 }] })).toBeNull();
    expect(reviewsSettingsOf(null)).toBeNull();
    const withoutStop = defaults().settings.filter((one) => one.code !== 'reviews-emergency-stop');
    expect(reviewsSettingsOf({ settings: withoutStop })).toBeNull();
  });

  it('reads the history rows, and refuses a malformed one', () => {
    const entry = {
      code: 'reviews-status',
      version: 1,
      previousValue: null,
      value: 'on',
      changedAt: '2026-12-05T20:00:00Z',
      changedBy: 'Sara K.',
      note: 'Launch',
      current: true,
    };
    expect(historyOf({ history: [entry] })).toEqual([entry]);
    expect(historyOf({ history: [{ ...entry, version: 'x' }] })).toBeNull();
  });
});

describe('ReviewsSettingsPanel', () => {
  it('opens on General with the values in force, the emergency stop button and no save bar', () => {
    mount();
    expect(screen.getByRole('heading', { level: 1, name: 'Buyer reviews' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'General' }).getAttribute('aria-selected')).toBe('true');
    expect(field('Status').value).toBe('off');
    expect(
      screen.getByText('No one writes or sees reviews. Reviews already written are kept.'),
    ).toBeTruthy();
    expect(field('Product reviews').checked).toBe(true);
    expect(field('Time to review (days)').value).toBe('60');
    expect(screen.getByRole('button', { name: 'Emergency stop' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('saves changes from two tabs in one save, each with its version', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: {
        settings: [
          { ...row('reviews-status', 'internal', 1), request: null },
          { ...row('reviews-publish-mode', 'hold-text', 1), request: null },
        ],
      },
    });
    mount();
    fireEvent.change(field('Status'), { target: { value: 'internal' } });
    expect(
      screen.getByText('Only team accounts write and see reviews. Buyers see nothing.'),
    ).toBeTruthy();
    openTab('Moderation');
    fireEvent.change(field('Publish mode'), { target: { value: 'hold-text' } });
    save();
    await expectToast('Saved.', 'success');
    expect(call.mock.calls[0]?.[0]).toBe('PUT');
    expect(call.mock.calls[0]?.[1]).toBe('settings/admin/reviews');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [
        { code: 'reviews-status', value: 'internal', expectedVersion: 0 },
        { code: 'reviews-publish-mode', value: 'hold-text', expectedVersion: 0 },
      ],
    });
  });

  it('turns a check off on the Moderation tab', async () => {
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-check-phone-number', 'off', 1), request: null }] },
    });
    mount();
    openTab('Moderation');
    fireEvent.click(field('Phone numbers'));
    save();
    await expectToast('Saved.', 'success');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [{ code: 'reviews-check-phone-number', value: 'off', expectedVersion: 0 }],
    });
  });

  it('keeps a number outside its bounds on the page and shows its tab', async () => {
    mount();
    openTab('Sellers');
    type('Reply, longest (characters)', '50');
    call.mockResolvedValue({ ok: true, status: 200, body: { history: [] } });
    openTab('History');
    save();
    expect(await screen.findAllByText('Enter a whole number from 100 to 2000.')).not.toHaveLength(
      0,
    );
    expect(screen.getByRole('tab', { name: 'Sellers' }).getAttribute('aria-selected')).toBe('true');
    expect(call.mock.calls.every(([method]) => method === 'GET')).toBe(true);
  });

  it('asks for a note where the Market reviews these changes', async () => {
    mount(defaults({}, true));
    type('Time to review (days)', '90');
    save();
    expect(
      await screen.findByText('Write a note for the reviewers (1 to 500 characters).'),
    ).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-review-window-days', '90', 1, true), request: null }] },
    });
    type('Note for reviewers', 'Longer for slow deliveries');
    save();
    await expectToast('Saved.', 'success');
    expect(call.mock.calls[0]?.[2]).toEqual({
      changes: [{ code: 'reviews-review-window-days', value: '90', expectedVersion: 0 }],
      note: 'Longer for slow deliveries',
    });
  });

  it('switches the emergency stop on with a reason, on its own', async () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Emergency stop' }));
    const dialog = await screen.findByRole('dialog', { name: 'Turn on the emergency stop?' });
    expect(dialog).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(await screen.findByText('Enter a reason of up to 500 characters.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: { settings: [{ ...row('reviews-emergency-stop', 'on', 1), request: null }] },
    });
    type('Reason', 'Fake review wave');
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    await expectToast('Emergency stop is on.', 'success');
    expect(call.mock.calls[0]).toEqual([
      'PUT',
      'settings/admin/reviews/emergency-stop',
      { value: 'on', expectedVersion: 0, note: 'Fake review wave' },
      'csrf',
    ]);
    expect(screen.getByText('Emergency stop is on')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off emergency stop' })).toBeTruthy();
  });

  it('shows the history of the chosen setting on the History tab', async () => {
    call.mockResolvedValue({
      ok: true,
      status: 200,
      body: {
        history: [
          {
            code: 'reviews-emergency-stop',
            version: 1,
            previousValue: null,
            value: 'on',
            changedAt: '2026-12-05T20:00:00Z',
            changedBy: 'Sara K.',
            note: 'Fake review wave',
            current: true,
          },
        ],
      },
    });
    mount();
    openTab('History');
    expect(await screen.findByText('Version 1: Initial value → On')).toBeTruthy();
    expect(screen.getByText(/Fake review wave/)).toBeTruthy();
    expect(call.mock.calls[0]?.[1]).toBe(
      'settings/admin/reviews/history?code=reviews-emergency-stop',
    );
    fireEvent.change(field('Setting'), { target: { value: 'reviews-status' } });
    await vi.waitFor(() =>
      expect(call.mock.calls.at(-1)?.[1]).toBe(
        'settings/admin/reviews/history?code=reviews-status',
      ),
    );
  });

  it('is read-only without the manage key, with no emergency stop button', () => {
    mount(defaults(), false);
    expect(field('Status').disabled).toBe(true);
    expect(field('Product reviews').disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Emergency stop' })).toBeNull();
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
  });
});
