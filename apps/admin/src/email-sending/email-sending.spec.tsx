// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const guarded = vi.hoisted(() => vi.fn());
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../step-up/step-up.tsx', () => ({
  useGuardedCall: () => guarded,
  isStepUpCancelled: (answer: { cancelled?: boolean }) => answer.cancelled === true,
}));

import { expectToast } from '../../test/toast-spy.ts';
import { callApi } from '../api/client.ts';
import { EmailSendingPanel } from './email-sending-panel.tsx';
import {
  BLOCKED_ADDRESS_PATH,
  EMAIL_SENDING_PATH,
  EMAIL_TEST_PATH,
  emailSendingOf,
  RELEASE_ADDRESS_PATH,
  type EmailSendingAnswer,
} from './types.ts';

const call = vi.mocked(callApi);
const row = (value: string, version: number) => ({
  code: 'mail-sending-ses',
  value,
  version,
  review: { reviewed: false, risk: 'high' },
});
const OFF: EmailSendingAnswer = { on: false, version: 3, reviewed: false, missing: null };
const mount = (
  initial: Partial<EmailSendingAnswer> = {},
  { canManage = true, canRelease = true } = {},
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <EmailSendingPanel
        initial={{ ...OFF, ...initial }}
        canManage={canManage}
        canRelease={canRelease}
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const toggle = () => screen.getByRole('switch', { name: 'Send email through Amazon SES' });
const press = (name: string, inside: HTMLElement = document.body) =>
  fireEvent.click(within(inside).getByRole('button', { name }));
const refused = (code: string, status = 409) => ({ ok: false, failure: { status, code } }) as never;
const good = (body: unknown) => ({ ok: true, status: 200, body }) as never;

beforeEach(() => {
  vi.resetAllMocks();
  // jsdom has no dialog methods.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

describe('emailSendingOf', () => {
  it('reads the switch and what is missing, and nothing from another answer', () => {
    expect(emailSendingOf({ setting: row('on', 2), missing: 'key' })).toEqual({
      ...{ on: true, version: 2, reviewed: false, missing: 'key' },
    });
    expect(emailSendingOf({ setting: row('off', 0), missing: null })?.missing).toBeNull();
    for (const bad of [null, {}, { setting: row('yes', 1) }])
      expect(emailSendingOf(bad)).toBeNull();
  });
});

describe('the switch', () => {
  it('goes on with the version it was read with', async () => {
    guarded.mockResolvedValue(good({ settings: [row('on', 4)] }));
    mount();
    fireEvent.click(toggle());
    press('Save changes');
    await expectToast('Saved.');
    expect(guarded).toHaveBeenCalledWith(
      'PUT',
      EMAIL_SENDING_PATH,
      { changes: [{ code: 'mail-sending-ses', value: 'on', expectedVersion: 3 }] },
      'csrf',
    );
    expect(toggle().getAttribute('aria-checked')).toBe('true');
  });

  it.each([
    ['server', /MAIL_SES_EVENTS_TOPIC_ARN/, false],
    ['key', /Add the Amazon SES key first/, true],
    ['key-not-working', /last test of the Amazon SES key did not work/, true],
  ] as const)('stays off while something is missing (%s)', (missing, words, link) => {
    mount({ missing });
    expect(toggle().hasAttribute('disabled') || toggle().ariaDisabled === 'true').toBe(true);
    expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    const target = screen.queryByRole('link', { name: 'Open Amazon SES connection' });
    expect(target?.getAttribute('href') ?? null).toBe(
      link ? '/settings/connections/amazon-ses' : null,
    );
  });

  it('says that email stopped when the key is gone, and can still go off', async () => {
    guarded.mockResolvedValue(good({ settings: [row('off', 4)] }));
    mount({ on: true, missing: 'key' });
    expect(screen.getByText(/The Amazon SES key is gone/)).toBeTruthy();
    fireEvent.click(toggle());
    press('Save changes');
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    expect(guarded.mock.calls[0]![2]).toMatchObject({ changes: [{ value: 'off' }] });
  });

  it('keeps the choice when the code is cancelled, and says why a save was refused', async () => {
    guarded.mockResolvedValueOnce({
      ok: false,
      cancelled: true,
      failure: { status: 0, code: 'step-up.cancelled' },
    });
    guarded.mockResolvedValueOnce(refused('settings.mail-sending-not-ready'));
    mount();
    fireEvent.click(toggle());
    press('Save changes');
    await waitFor(() => expect(guarded).toHaveBeenCalledTimes(1));
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    await waitFor(() => press('Save changes'));
    expect(await screen.findByText(/can't go out through Amazon SES yet/)).toBeTruthy();
  });

  it('can only be read without the manage key, and shows no blocked address form without its key', () => {
    mount({}, { canManage: false, canRelease: false });
    expect(screen.getByText('View only')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send test email' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Look up' })).toBeNull();
  });
});

describe('the test email', () => {
  const { 'blocked-ask': ask, ...outcomes } = messages['email-sending'].test.outcome;
  it.each(Object.entries(outcomes))('says what became of it: %s', async (outcome, words) => {
    call.mockResolvedValue(good({ outcome }));
    mount();
    press('Send test email');
    expect(await screen.findByText(words)).toBeTruthy();
    expect(call).toHaveBeenCalledWith('POST', EMAIL_TEST_PATH, {}, 'csrf');
  });

  it('names somebody who can help when the admin may not look an address up', async () => {
    call.mockResolvedValue(good({ outcome: 'blocked' }));
    mount({}, { canRelease: false });
    press('Send test email');
    expect(await screen.findByText(ask)).toBeTruthy();
  });

  it.each(['server', 'key'] as const)('says why it cannot be sent yet (%s)', (missing) => {
    mount({ missing });
    const button = screen.getByRole('button', { name: 'Send test email' });
    fireEvent.click(button);
    expect(call).not.toHaveBeenCalled();
    expect(document.getElementById(button.getAttribute('aria-describedby')!)?.textContent).toMatch(
      missing === 'server' ? /isn't set up/ : /Add the Amazon SES key/,
    );
  });

  it('says when the tests of the hour are used up', async () => {
    call.mockResolvedValue(refused('notifications.mail-delivery-limit', 429));
    mount();
    press('Send test email');
    expect(await screen.findByText(/used all your tries/)).toBeTruthy();
  });
});

describe('a blocked address', () => {
  const address = 'ada@example.com';
  const field = () => screen.getByLabelText<HTMLInputElement>('Email address');

  it('is looked up, and released only after a confirmation that names it', async () => {
    call.mockResolvedValueOnce(
      good({ blocks: [{ reason: 'bounce', lastEventAt: '2026-12-27T01:00:00Z' }] }),
    );
    call.mockResolvedValueOnce(good({ released: true }));
    mount();
    fireEvent.change(field(), { target: { value: ` ${address} ` } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(await screen.findByText(/^Bounced on/)).toBeTruthy();
    press('Send again');
    expect(call).toHaveBeenCalledTimes(1);
    const dialog = (await screen.findByText(`Send email to ${address} again?`)).closest('dialog')!;
    press('Send again', dialog);
    await expectToast('We no longer stop email to this address.');
    expect(call.mock.calls).toEqual([
      ['POST', BLOCKED_ADDRESS_PATH, { address }, 'csrf'],
      ['POST', RELEASE_ADDRESS_PATH, { address }, 'csrf'],
    ]);
    expect(screen.getByText(/not stopping any email/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field()));
  });

  it('shows what stands now when another bounce came in before the release', async () => {
    const block = { reason: 'bounce', lastEventAt: '2026-12-27T01:00:00Z' };
    call.mockResolvedValue(good({ released: false, blocks: [block] }));
    mount();
    fireEvent.change(field(), { target: { value: address } });
    press('Look up');
    fireEvent.click(await screen.findByRole('button', { name: 'Send again' }));
    const title = await screen.findByText(`Send email to ${address} again?`);
    press('Send again', title.closest('dialog')!);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(await screen.findByText(/^Bounced on/)).toBeTruthy();
  });

  it('asks nothing for an empty field, and marks one that is not an address', async () => {
    call.mockResolvedValue(refused('validation.failed', 400));
    mount();
    press('Look up');
    expect(screen.getByText('Enter an email address.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: 'ada' } });
    press('Look up');
    expect(await screen.findByText(/doesn't look like an email address/)).toBeTruthy();
  });
});
