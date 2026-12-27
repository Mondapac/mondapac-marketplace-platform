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
const never = { version: 0, reason: null, lastChanged: null };
const TIMES = {
  welcome: { startHours: 1, stopHours: null, minHours: 1, maxHours: 72, ...never },
  'coupon-ending': { startHours: 72, stopHours: 12, minHours: 6, maxHours: 168, ...never },
  'win-back': { startHours: 1440, stopHours: null, minHours: 720, maxHours: 4320, ...never },
};
const email = (message: AutomaticEmail['message'], patch: Partial<AutomaticEmail> = {}) => ({
  message,
  isOn: false,
  version: 0,
  lastChanged: null,
  times: TIMES[message],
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

  describe('when each one goes out', () => {
    const open = (name: string) =>
      act(() => fireEvent.click(screen.getByRole('button', { name: `Change time: ${name}` })));
    const type = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const save = () => act(() => fireEvent.click(screen.getByRole('button', { name: 'Save' })));
    const START = 'Earliest: hours before the coupon ends';
    const STOP = 'Latest: hours before the coupon ends';
    const WHY = 'Why are you changing it?';

    it('shows the times in force, and who changed them why', () => {
      show(
        answer({
          messages: [
            email('welcome', { times: { ...TIMES.welcome, startHours: 48 } }),
            email('coupon-ending', { times: { ...TIMES['coupon-ending'], startHours: 100 } }),
            email('win-back', {
              times: {
                ...TIMES['win-back'],
                startHours: 2160,
                version: 1,
                reason: 'Too early for most',
                lastChanged: { at: '2026-12-20T00:00:00Z', byDisplayName: 'Ada', byKind: 'member' },
              },
            }),
          ],
        }),
      );
      expect(screen.getByText(/^From 2 days after a customer first agrees/)).toBeTruthy();
      expect(
        screen.getByText(/^Up to 100 hours before a coupon.*the last 12 hours\.$/),
      ).toBeTruthy();
      expect(screen.getByText(/^From 90 days after the last paid order, for a week/)).toBeTruthy();
      expect(screen.getByText(/^Time changed by Ada, .*: Too early for most$/)).toBeTruthy();
    });

    it('sends the hours and the reason with the version seen, and reads the page again', async () => {
      const after = answer({
        messages: [email('win-back', { times: { ...TIMES['win-back'], startHours: 2160 } })],
      });
      call.mockImplementation((method) =>
        Promise.resolve({ ok: true, body: method === 'GET' ? after : {} } as never),
      );
      show();
      await open('It has been a while');
      type('Days after the last paid order', '90');
      type(WHY, '  Two months is\ntoo early ');
      await save();
      await waitFor(() => expect(screen.getByText(/^From 90 days after/)).toBeTruthy());
      expect(call.mock.calls[0]?.slice(0, 4)).toEqual([
        'PUT',
        `${PAGE}/win-back/times`,
        {
          startHours: 2160,
          stopHours: null,
          reason: 'Two months is too early',
          expectedVersion: 0,
        },
        'csrf',
      ]);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    it('says what is wrong before it asks the server', async () => {
      show();
      await open('Coupon ends soon');
      await save();
      expect(screen.getByText('Write a reason of 10 to 300 characters.')).toBeTruthy();
      type(WHY, 'Because customers asked for it');
      await save();
      expect(screen.getByText(/^This is the time it has now/)).toBeTruthy();
      type(START, '29');
      expect(screen.getByText('Enter a whole number from 30 to 168.')).toBeTruthy();
      type(START, '30');
      type(STOP, '7');
      expect(screen.getByText('Enter a whole number from 6 to 6.')).toBeTruthy();
      await save();
      expect(call).not.toHaveBeenCalled();
    });

    it('keeps the dialog when the save fails, and shows the latest when another admin was first', async () => {
      call.mockResolvedValueOnce({ ok: false, failure: { status: 0, code: 'network' } } as never);
      show();
      await open('Welcome');
      type('Hours after the customer agrees to marketing email', '5');
      type(WHY, 'One hour is too soon');
      await save();
      expect(screen.getByText('There is no connection. Nothing was changed.')).toBeTruthy();
      const after = answer({
        messages: [email('welcome', { times: { ...TIMES.welcome, startHours: 9 } })],
      });
      call.mockImplementation((method) =>
        Promise.resolve(
          (method === 'GET'
            ? { ok: true, body: after }
            : { ok: false, failure: { status: 409, code: 'notifications.conflict' } }) as never,
        ),
      );
      await save();
      await waitFor(() => expect(screen.getByText(/^From 9 hours after/)).toBeTruthy());
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('says when nothing is sent in this market, and lets a viewer only look', () => {
    const { unmount } = show(answer({ mode: 'off' }), false);
    expect(screen.getByText(/switched off for this market/)).toBeTruthy();
    expect(screen.getByText('You can see this page, but not change it.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Change time/ })).toBeNull();
    expect(screen.getAllByRole<HTMLButtonElement>('switch').every((one) => one.disabled)).toBe(
      true,
    );
    unmount();
    show(answer({ mode: 'test', senderReady: false }));
    expect(screen.getByText(/^Nothing is sent until the business name/)).toBeTruthy();
    expect(screen.getByText(/test accounts only/)).toBeTruthy();
  });
});
