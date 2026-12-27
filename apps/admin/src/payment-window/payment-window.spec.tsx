// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';
import '../../test/confirm-question.ts';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { toast } from '@mondapac/ui';
import { callApi } from '../api/client.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { paymentWindowProof, type PaymentWindow } from './types.ts';
import { PaymentWindowPanel } from './window-panel.tsx';

const call = vi.mocked(callApi);
const PATH = 'ordering/admin/payment-window';
const setting = (patch: Partial<PaymentWindow> = {}): PaymentWindow => ({
  minutes: 30,
  version: 0,
  minMinutes: 10,
  maxMinutes: 60,
  reason: null,
  stockHoldMinutes: 15,
  lastChanged: null,
  ...patch,
});

describe('the payment time limit page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  const show = (initial = setting(), canManage = true) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <StepUpProvider>
          <PaymentWindowPanel initial={initial} canManage={canManage} csrfToken="csrf" />
        </StepUpProvider>
      </NextIntlClientProvider>,
    );
  const minutes = () => screen.getByLabelText<HTMLInputElement>('Minutes to pay');
  const type = (value: string) => fireEvent.change(minutes(), { target: { value } });
  const why = (value: string) =>
    fireEvent.change(screen.getByLabelText('Why are you changing it?'), { target: { value } });
  const save = () =>
    act(() => fireEvent.click(screen.getByRole('button', { name: 'Save changes' })));

  it('shows the limit, what it does to the goods, and who changed it why', () => {
    show(
      setting({
        minutes: 45,
        version: 1,
        reason: 'Bank checks take longer',
        lastChanged: { at: '2026-12-20T00:00:00Z', byDisplayName: 'Ada', byKind: 'member' },
      }),
    );
    expect(minutes().value).toBe('45');
    expect(screen.getByText(/^The goods of an unpaid order are kept for 15 minutes/)).toBeTruthy();
    expect(screen.getByText(/^Changed by Ada, .*: Bank checks take longer$/)).toBeTruthy();
    expect(screen.queryByLabelText('Why are you changing it?')).toBeNull();
  });

  it('saves with the reason and the version seen', async () => {
    call.mockResolvedValue({ ok: true, body: setting({ minutes: 45, version: 1 }) } as never);
    show();
    type('45');
    why('Bank checks take longer');
    await save();
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith('New orders now have 45 minutes to pay.'),
    );
    expect(call.mock.calls[0]?.slice(0, 4)).toEqual([
      'PUT',
      PATH,
      { minutes: 45, reason: 'Bank checks take longer', expectedVersion: 0 },
      'csrf',
    ]);
    expect(paymentWindowProof(45, 0)).toEqual({
      actionKey: 'ordering.payment-window.change',
      subject: '45:0',
    });
  });

  it('refuses other minutes and a save without a reason, before it asks the server', async () => {
    show();
    for (const wrong of ['9', '61', '12.5', '']) {
      type(wrong);
      await save();
      expect(screen.getByText('Enter a whole number of minutes from 10 to 60.')).toBeTruthy();
    }
    expect(document.activeElement).toBe(minutes());
    type('20');
    expect(screen.getByText('Write a reason of 10 to 300 characters.')).toBeTruthy();
    // Back at the saved value and away again: a fresh change shows no error yet.
    type('30');
    type('20');
    expect(screen.queryByText('Write a reason of 10 to 300 characters.')).toBeNull();
    await save();
    expect(call).not.toHaveBeenCalled();
  });

  it('offers the latest when another admin was first', async () => {
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'conflict.retry' },
    } as never);
    show();
    type('20');
    why('Shorter is better for stock');
    await save();
    expect(screen.getByText(/Another admin changed this setting first/)).toBeTruthy();
    call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } } as never);
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Reload latest' })));
    expect(screen.getByText(/^The payment time limit could not be loaded/)).toBeTruthy();
    // The next failed save says its own problem again.
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 409, code: 'conflict.retry' },
    } as never);
    await save();
    expect(screen.getByText(/Another admin changed this setting first/)).toBeTruthy();
    call.mockResolvedValueOnce({ ok: true, body: setting({ minutes: 50, version: 1 }) } as never);
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Reload latest' })));
    await waitFor(() => expect(minutes().value).toBe('50'));
  });

  it('is only to look at without the permission to change it', () => {
    show(setting({ stockHoldMinutes: null }), false);
    expect(minutes().disabled).toBe(true);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByText(/^The goods of an unpaid order/)).toBeNull();
    expect(screen.getByText(/^You can see this setting but not change it/)).toBeTruthy();
  });
});
