// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { expectToast } from '../../test/toast-spy.ts';
import type { SellerReminders } from './progress-types.ts';
import { ReminderCard, reminderErrorOf } from './reminder-card.tsx';

const call = vi.mocked(callApi);
const SELLER = '0190a000-0000-7000-8000-0000000000a1';
const mount = (reminders: SellerReminders | null, csrfToken: string | null = 'csrf') =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <ReminderCard
        sellerId={SELLER}
        reminders={reminders}
        lastSent={reminders === null ? '' : '30 Nov 2026, 2:31 pm'}
        csrfToken={csrfToken}
      />
    </NextIntlClientProvider>,
  );
const button = () => screen.queryByRole('button', { name: 'Send reminder' });
const sent = (sentCount: number, stopped = false): SellerReminders => ({
  sentCount,
  stopped,
  lastSentAt: '2026-11-30T04:31:00.000Z',
});

describe('reminding a seller of an unfinished application', () => {
  beforeEach(() => {
    call.mockReset();
    router.refresh.mockReset();
  });
  afterEach(cleanup);

  it('sends one empty request, says so and reads the page again', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    mount(null);
    expect(screen.getByText('No reminder sent yet.')).toBeTruthy();
    fireEvent.click(button()!);
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call.mock.calls).toEqual([['POST', `sellers/admin/${SELLER}/reminder`, {}, 'csrf']]);
    await expectToast(/on its way/);
  });

  it('shows how many went out, and no button after the last, after a stop, or without the permission', () => {
    mount(sent(1));
    expect(screen.getByText('1 of 3 reminders sent. Last one: 30 Nov 2026, 2:31 pm.')).toBeTruthy();
    expect(button()).not.toBeNull();
    for (const [reminders, token] of [
      [sent(3), 'csrf'],
      [sent(1, true), 'csrf'],
      [sent(1), null],
    ] as const) {
      cleanup();
      mount(reminders, token);
      expect(button()).toBeNull();
    }
    cleanup();
    mount(sent(1, true));
    expect(screen.getByText(/The seller stopped the reminders\./)).toBeTruthy();
  });

  it('says why one was refused', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'reminder.too-soon' } });
    mount(sent(1));
    fireEvent.click(button()!);
    expect(await screen.findByText(/in the last 24 hours/)).toBeTruthy();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('reads the page again when it was out of date, and keeps the focus when the button goes', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'reminder.stopped' } });
    const card = (reminders: SellerReminders) => (
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <ReminderCard sellerId={SELLER} reminders={reminders} lastSent="30 Nov" csrfToken="csrf" />
      </NextIntlClientProvider>
    );
    const { rerender } = render(card(sent(1)));
    fireEvent.click(button()!);
    fireEvent.click(button()!);
    await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
    expect(call).toHaveBeenCalledOnce();
    await expectToast(/stopped the reminders/, 'error');
    rerender(card(sent(1, true)));
    expect(button()).toBeNull();
    expect(document.activeElement?.textContent).toMatch(/1 of 3 reminders sent/);
  });

  it('has words for every refusal', () => {
    const { error } = messages.sellers.progress.reminder;
    for (const code of [
      'reminder.not-needed',
      'reminder.stopped',
      'reminder.limit-reached',
      'reminder.too-soon',
      'conflict.stale',
      'file.not-found',
      'access.denied',
      'request.csrf',
    ]) {
      const key = reminderErrorOf({ status: 409, code });
      expect(key).not.toBe('unknown');
      expect(error).toHaveProperty(key);
    }
    expect(reminderErrorOf({ status: 503, code: 'sellers.unavailable' })).toBe('unavailable');
    expect(reminderErrorOf({ status: 500, code: 'x' })).toBe('unknown');
  });
});
