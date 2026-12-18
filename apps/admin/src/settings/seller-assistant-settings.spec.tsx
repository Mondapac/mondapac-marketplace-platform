// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { SellerAssistantSettingsPanel } from './seller-assistant-settings-panel.tsx';
import {
  sellerFormOf,
  sellerRefusedFields,
  sellerSettingsOf,
  type SellerAssistantSettings,
  type SellerAssistantSettingsAnswer,
} from './seller-assistant-types.ts';

const isOn = (el: HTMLElement) => el.getAttribute('aria-checked') === 'true';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

const DEFAULTS: SellerAssistantSettings = {
  enabled: false,
  userMessagesPer10Minutes: 10,
  sellerFilesPerHour: 10,
  liveChangeSetsPerSeller: 20,
  maxRowsPerFile: 2000,
  features: ['price-list', 'bulk-edit', 'today'],
  retention: '30-days',
};
const answer = (
  settings: Partial<SellerAssistantSettings> = {},
  version = 0,
): SellerAssistantSettingsAnswer => ({
  version,
  settings: { ...DEFAULTS, ...settings },
  lastChanged: null,
});
const mount = (initial: SellerAssistantSettingsAnswer, canManage = true) =>
  render(
    wrap(
      <StepUpProvider>
        <SellerAssistantSettingsPanel initial={initial} canManage={canManage} csrfToken="csrf" />
      </StepUpProvider>,
    ),
  );
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const switchBox = () => screen.getByLabelText<HTMLInputElement>('Seller assistant');

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the seller assistant settings form', () => {
  it('checks the bounds and asks a reason only for switching off', () => {
    const on = { ...DEFAULTS, enabled: true };
    expect(sellerSettingsOf(DEFAULTS, sellerFormOf(DEFAULTS))).toEqual({
      ok: true,
      settings: DEFAULTS,
      reason: null,
    });
    expect(
      sellerSettingsOf(DEFAULTS, { ...sellerFormOf(DEFAULTS), maxRowsPerFile: '2001' }),
    ).toEqual({ ok: false, invalid: ['maxRowsPerFile'] });
    expect(sellerSettingsOf(on, { ...sellerFormOf(on), enabled: false })).toEqual({
      ok: false,
      invalid: ['reason'],
    });
    expect(
      sellerSettingsOf(on, { ...sellerFormOf(on), enabled: false, reason: ' Pilot paused ' }),
    ).toMatchObject({ ok: true, reason: 'Pilot paused' });
    expect(
      sellerRefusedFields({
        status: 400,
        code: 'validation.failed',
        details: {
          fields: [
            { path: 'reason', code: 'range' },
            { path: 'x', code: 'type' },
          ],
        },
      }),
    ).toEqual(['reason']);
  });
});

describe('SellerAssistantSettingsPanel', () => {
  it('shows the shipped defaults: off, three features, 30 days', () => {
    mount(answer());
    expect(isOn(switchBox())).toBe(false);
    expect(screen.getByLabelText<HTMLInputElement>('Price list to drafts').checked).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>('Photo and PDF lists').checked).toBe(false);
    expect(screen.getByLabelText<HTMLSelectElement>('Keep chat text').value).toBe('30-days');
    expect(screen.getByText(/Membership plans page/)).toBeTruthy();
    expect(screen.queryByRole('region', { name: 'Unsaved changes' })).toBeNull();
  });

  it('switches on with the two-step code in place, then saves', async () => {
    call
      .mockResolvedValueOnce({
        ok: false,
        failure: {
          status: 403,
          code: 'second-factor.required',
          details: { actionKey: 'assistant.seller-settings.change' },
        },
      })
      .mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'step-up-verified' } })
      .mockResolvedValueOnce({ ok: true, status: 200, body: answer({ enabled: true }, 1) });
    mount(answer());
    fireEvent.click(switchBox());
    save();
    const dialog = await screen.findByRole('dialog', { name: 'Confirm it is you' });
    expect(dialog.textContent).toContain('change the seller assistant settings');
    const [first] = screen.getAllByRole('textbox', { name: /Digit \d of 6/ });
    fireEvent.paste(first as HTMLElement, { clipboardData: { getData: () => '123456' } });
    await waitFor(() => expect(screen.getByText('Version 1')).toBeTruthy());
    expect(call.mock.calls.map(([method, path]) => [method, path])).toEqual([
      ['PUT', 'assistant/admin/seller-settings'],
      ['POST', 'identity/admin/step-up/verify'],
      ['PUT', 'assistant/admin/seller-settings'],
    ]);
    expect(call.mock.calls[0]![2]).toEqual({
      expectedVersion: 0,
      settings: { ...DEFAULTS, enabled: true },
    });
  });

  it('asks a reason to switch off and sends it with the change', async () => {
    call.mockResolvedValueOnce({ ok: true, status: 200, body: answer({ enabled: false }, 3) });
    mount(answer({ enabled: true }, 2));
    fireEvent.click(switchBox());
    save();
    expect(call).not.toHaveBeenCalled();
    expect(screen.getAllByText('Write a reason of 1 to 500 characters.').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText('Reason for switching off'), {
      target: { value: 'Pilot paused' },
    });
    save();
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]).toEqual([
      'PUT',
      'assistant/admin/seller-settings',
      { expectedVersion: 2, settings: DEFAULTS, reason: 'Pilot paused' },
      'csrf',
    ]);
  });

  it('names a limit out of bounds once it is left, before calling the API', () => {
    mount(answer());
    const rate = screen.getByLabelText('Messages per member, per 10 minutes');
    fireEvent.change(rate, { target: { value: '101' } });
    fireEvent.blur(rate);
    expect(screen.getAllByText('Enter a whole number from 1 to 100.').length).toBeGreaterThan(0);
    expect(call).not.toHaveBeenCalled();
  });

  it('shows a read-only summary without the manage permission', () => {
    mount(answer({ enabled: true }), false);
    expect(screen.queryByLabelText('Seller assistant')).toBeNull();
    expect(screen.getByText('Price list to drafts, Bulk edits, Today card')).toBeTruthy();
    expect(screen.getByText('On')).toBeTruthy();
  });
});
