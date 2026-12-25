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
import type { AutomaticEmail, AutomaticEmails } from './automatic-emails-types.ts';
import { AutomaticEmailsView } from './automatic-emails.tsx';

const call = vi.mocked(callApi);
const PAGE = 'notifications/admin/automatic-emails';
const none = {
  sent: 0,
  heldOut: 0,
  weeklyLimit: 0,
  noConsent: 0,
  noAddress: 0,
  failed: 0,
  uncertain: 0,
};
const email = (message: AutomaticEmail['message'], patch: Partial<AutomaticEmail> = {}) => ({
  message,
  isOn: false,
  version: 0,
  lastChanged: null,
  counts: none,
  ...patch,
});
const answer = (patch: Partial<AutomaticEmails> = {}): AutomaticEmails => ({
  mode: 'live',
  senderReady: true,
  holdOutBps: 500,
  days: 30,
  messages: [
    email('welcome'),
    email('coupon-ending', {
      isOn: true,
      version: 3,
      lastChanged: { at: '2026-12-20T00:00:00Z', byDisplayName: 'Ada', byKind: 'member' },
      counts: { ...none, sent: 1240, heldOut: 61, uncertain: 2 },
    }),
    email('win-back'),
  ],
  ...patch,
});

describe('the automatic emails page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(cleanup);

  const show = (initial = answer(), manager = true) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <StepUpProvider>
          <AutomaticEmailsView initial={initial} manager={manager} csrfToken="csrf" />
        </StepUpProvider>
      </NextIntlClientProvider>,
    );
  const toggle = (name: string) => screen.getByRole<HTMLButtonElement>('switch', { name });
  const press = (name: string) => act(() => fireEvent.click(toggle(name)));

  it('shows each email with its state, who changed it and its numbers', () => {
    show();
    expect(screen.getAllByRole('switch').map((one) => one.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
      'false',
    ]);
    expect(screen.getByText('1,240')).toBeTruthy();
    expect(screen.getByText('61 left out to compare')).toBeTruthy();
    expect(screen.getByText('2 may not have arrived')).toBeTruthy();
    expect(screen.queryByText(/refused by the mail service/)).toBeNull();
    expect(screen.getByText(/^Ada, /)).toBeTruthy();
    expect(
      screen.getByText(/^They go only to customers.*For each email, 5% of the customers/),
    ).toBeTruthy();
    expect(screen.queryByText(/switched off for this market/)).toBeNull();
  });

  it('switches off at once with the version seen, and reads the page again', async () => {
    const after = answer({ messages: [email('coupon-ending', { version: 4 })] });
    call.mockImplementation((method) =>
      Promise.resolve({ ok: true, body: method === 'GET' ? after : {} } as never),
    );
    show();
    await press('Coupon ends soon');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Coupon ends soon is off'));
    expect(call.mock.calls[0]?.slice(0, 4)).toEqual([
      'PUT',
      `${PAGE}/coupon-ending`,
      { isOn: false, expectedVersion: 3 },
      'csrf',
    ]);
    await waitFor(() =>
      expect(toggle('Coupon ends soon').getAttribute('aria-checked')).toBe('false'),
    );
  });

  it('asks for a code to switch on, and stays off when the admin closes it', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 403,
        code: 'second-factor.required',
        details: { actionKey: 'notifications.automatic-mail.switch-on' },
      },
    } as never);
    show();
    await press('Welcome');
    expect(
      (await screen.findByRole('dialog')).textContent.includes('switch on this automatic email'),
    ).toBe(true);
    await act(() => fireEvent.click(screen.getByRole('button', { name: 'Cancel' })));
    await waitFor(() => expect(toggle('Welcome').disabled).toBe(false));
    expect(toggle('Welcome').getAttribute('aria-checked')).toBe('false');
    expect(call).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('says that another admin was first, and shows the latest', async () => {
    const after = answer({ messages: [email('welcome', { isOn: true, version: 1 })] });
    call.mockImplementation((method) =>
      Promise.resolve(
        (method === 'GET'
          ? { ok: true, body: after }
          : { ok: false, failure: { status: 409, code: 'notifications.conflict' } }) as never,
      ),
    );
    show();
    await press('Welcome');
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        'Another admin changed this first. The page now shows the latest.',
      ),
    );
    await waitFor(() => expect(toggle('Welcome').getAttribute('aria-checked')).toBe('true'));
  });

  it('says when nothing is sent in this market, and lets a viewer only look', () => {
    const { unmount } = show(answer({ mode: 'off' }), false);
    expect(screen.getByText(/switched off for this market/)).toBeTruthy();
    expect(screen.getByText('You can see this page, but not change it.')).toBeTruthy();
    expect(screen.getAllByRole<HTMLButtonElement>('switch').every((one) => one.disabled)).toBe(
      true,
    );
    unmount();
    show(answer({ mode: 'test', senderReady: false }));
    expect(screen.getByText(/^Nothing is sent until the business name/)).toBeTruthy();
    expect(screen.getByText(/test accounts only/)).toBeTruthy();
  });
});
