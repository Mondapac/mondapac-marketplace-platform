// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { recallSignUp } from './pending-sign-up.ts';
import { SignUpCode } from './sign-up-code.tsx';

// Seller sign-up with an emailed code (ADR-0071 decision 6, sign-up journey PR 1.2): the code,
// then the password, once, then the panel.

const call = vi.mocked(callApi);
const EMAIL = 'maryam@example.com';
const REFERENCE = 'sr1_secret-reference';
const CODE = 'identity/seller/sign-up/code';
const OPENED = {
  ok: true,
  status: 200,
  body: { email: EMAIL, expiresInSeconds: 300, resendAfterSeconds: 45 },
} as const;
const VERIFIED = {
  ok: true,
  status: 200,
  body: { code: 'password-required', email: EMAIL, windowSeconds: 1800 },
} as const;
const refused = (status: number, code: string, details?: object) =>
  ({ ok: false, failure: { status, code, ...(details ? { details } : {}) } }) as never;

const arrive = (reference: string) =>
  window.history.replaceState(null, '', `/sign-up/code${reference ? `#${reference}` : ''}`);
const show = () =>
  render(
    <StrictMode>
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SignUpCode rules={{ passwordMin: 16, passwordMax: 100 }} />
      </NextIntlClientProvider>
    </StrictMode>,
  );
const box = (n: number) => screen.getByLabelText<HTMLInputElement>(`Digit ${n} of 6`);
const typeCode = (digits: string) =>
  digits.split('').forEach((digit, index) => fireEvent.keyDown(box(index + 1), { key: digit }));
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });
const sentTo = (path: string) => call.mock.calls.filter(([, to]) => to === path);

async function toCode() {
  arrive(REFERENCE);
  call.mockResolvedValueOnce(OPENED);
  const view = show();
  await screen.findByRole('heading', { name: 'Enter your code' });
  return view;
}
async function toPassword() {
  const view = await toCode();
  call.mockResolvedValueOnce(VERIFIED);
  typeCode('123456');
  await screen.findByRole('heading', { name: 'Choose a password' });
  return view;
}
function save(password: string) {
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(button('Save and start'));
}

beforeEach(() => {
  call.mockReset();
  vi.clearAllMocks();
  sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('opening the sign-up', () => {
  it('sends the reference once, takes it out of the address bar and keeps it nowhere', async () => {
    await toCode();
    expect(sentTo(`${CODE}/open`)).toEqual([['POST', `${CODE}/open`, { reference: REFERENCE }]]);
    expect(window.location.href).not.toContain('sr1_');
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('sr1_');
    expect(screen.getByText(EMAIL).tagName).toBe('BDI');
    expect(document.body.textContent).toContain('It works for 5 more minutes.');
    await waitFor(() => expect(document.activeElement).toBe(box(1)));
  });

  it('comes back to the code step after a reload, without a second call', async () => {
    const { unmount } = await toCode();
    unmount();
    show();
    await screen.findByRole('heading', { name: 'Enter your code' });
    expect(screen.getByText(EMAIL)).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('asks before it goes on with the open sign-up when a new reference opens nothing', async () => {
    // It may be somebody else's, up to choosing the password (Hassan, PR 1.2 finding 1).
    const first = await toPassword();
    first.unmount();
    arrive('sr1_second');
    call.mockResolvedValueOnce(refused(400, 'reference.rejected'));
    const second = show();
    await screen.findByRole('heading', { name: 'You have a sign-up open' });
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByText(EMAIL)).toBeTruthy();
    // A reload asks again.
    second.unmount();
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue with this email' }));
    expect(await screen.findByRole('heading', { name: 'Choose a password' })).toBeTruthy();
  });

  it('asks first also when the new reference got no answer and the page was loaded again', async () => {
    const first = await toPassword();
    first.unmount();
    arrive('sr1_second');
    call.mockResolvedValueOnce(refused(0, 'network'));
    const second = show();
    await screen.findByRole('button', { name: 'Try again' });
    second.unmount();
    show();
    await screen.findByRole('heading', { name: 'You have a sign-up open' });
    expect(screen.queryByLabelText('Password')).toBeNull();
  });

  it('asks first also when the new reference came while sign-up was closed', async () => {
    const first = await toPassword();
    first.unmount();
    arrive('sr1_second');
    const closed = render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SignUpCode rules={null} />
      </NextIntlClientProvider>,
    );
    await waitFor(() => expect(recallSignUp()?.ask).toBe(true));
    closed.unmount();
    show();
    expect(await screen.findByRole('heading', { name: 'You have a sign-up open' })).toBeTruthy();
  });

  it.each(['not json', '{"step":"code"}', '{"step":"password","email":1,"endsAt":9e15}'])(
    'removes a malformed entry (%s)',
    (entry) => {
      sessionStorage.setItem('mp.pending-sign-up', entry);
      expect(recallSignUp()).toBeNull();
      expect(sessionStorage).toHaveLength(0);
    },
  );

  it('forgets the open sign-up when the person wants another email', async () => {
    const { unmount } = await toCode();
    unmount();
    arrive('sr1_second');
    call.mockResolvedValueOnce(refused(400, 'reference.rejected'));
    show();
    fireEvent.click(await screen.findByRole('link', { name: 'Wrong address? Use another email' }));
    expect(recallSignUp()).toBeNull();
  });

  it('removes a kept sign-up that can no longer go on', async () => {
    const { unmount } = await toCode();
    unmount();
    expect(recallSignUp(Date.now() + 34 * 60_000)).not.toBeNull();
    expect(recallSignUp(Date.now() + 36 * 60_000)).toBeNull();
    expect(sessionStorage).toHaveLength(0);
  });

  it.each([
    ['a refused reference', 'sr1_old'],
    ['no reference at all', ''],
  ])('offers to start again with %s', async (_case, reference) => {
    arrive(reference);
    call.mockResolvedValue(refused(400, 'reference.rejected'));
    show();
    const title = await screen.findByRole('heading', { name: "Let's start again" });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.getByRole('link', { name: 'Start again' }).getAttribute('href')).toBe('/sign-up');
    await waitFor(() => expect(document.title).toBe('Start again – Seller account – Mondapac'));
  });

  it('keeps the reference for another try when the connection dropped', async () => {
    arrive(REFERENCE);
    call.mockResolvedValueOnce(refused(0, 'network')).mockResolvedValueOnce(OPENED);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeTruthy();
    expect(sentTo(`${CODE}/open`)).toHaveLength(2);
  });

  it('shows the closed message, and calls nothing, while the Market takes no new sellers', () => {
    arrive(REFERENCE);
    render(
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <SignUpCode rules={null} />
      </NextIntlClientProvider>,
    );
    expect(document.body.textContent).toContain('until we open again');
    expect(window.location.hash).toBe('');
    expect(call).not.toHaveBeenCalled();
  });
});

describe('the code', () => {
  it('goes by itself with the sixth digit, once, and asks for a password next', async () => {
    await toCode();
    let answer: (result: never) => void = () => undefined;
    call.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    typeCode('123456');
    fireEvent.submit(box(1).closest('form')!);
    expect(sentTo(`${CODE}/verify`)).toEqual([['POST', `${CODE}/verify`, { code: '123456' }]]);
    answer(VERIFIED as never);
    expect(await screen.findByRole('heading', { name: 'Choose a password' })).toBeTruthy();
    await waitFor(() =>
      expect(document.title).toBe('Choose a password – Seller account – Mondapac'),
    );
    expect(JSON.stringify({ ...sessionStorage })).not.toContain('123456');
  });

  it('clears a wrong code and says how many tries are left', async () => {
    await toCode();
    call.mockResolvedValueOnce(refused(400, 'code.invalid', { attemptsLeft: 4 }));
    typeCode('111111');
    expect((await screen.findByRole('alert')).textContent).toContain('4 tries left.');
    expect(box(1).value).toBe('');
    await waitFor(() => expect(document.activeElement).toBe(box(1)));
  });

  it.each([
    ['code.attempts-exhausted', 'Too many wrong codes. Send a new code to try again.'],
    ['code.expired', 'This code has ended. Send a new one.'],
  ])('puts a message in place of the boxes after %s', async (code, message) => {
    await toCode();
    call.mockResolvedValueOnce(refused(400, code));
    typeCode('111111');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(message);
    expect(screen.queryByLabelText('Digit 1 of 6')).toBeNull();
    await waitFor(() => expect(document.activeElement?.contains(alert)).toBe(true));
  });

  it('offers no more tries for an email that is paused', async () => {
    await toCode();
    call.mockResolvedValueOnce(refused(429, 'code.locked', { retryAfterSeconds: 80_000 }));
    typeCode('111111');
    expect((await screen.findByRole('alert')).textContent).toContain(
      `Sign-up with ${EMAIL} is paused for 23 hours.`,
    );
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Use another email' })).toBeTruthy();
    // A reload says the same, not "ask for a new code".
    cleanup();
    show();
    expect((await screen.findByRole('alert')).textContent).toContain('paused for 23 hours');
  });

  it('takes no code during a wait after too many requests, then starts with empty boxes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCode();
    call.mockResolvedValueOnce(refused(429, 'request.throttled', { retryAfterSeconds: 60 }));
    typeCode('123456');
    expect((await screen.findByRole('alert')).textContent).toContain('Try again in 1 minute.');
    typeCode('123456');
    expect(box(1).value).toBe('');
    expect(sentTo(`${CODE}/verify`)).toHaveLength(1);
    await act(() => vi.advanceTimersByTimeAsync(61_000));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(box(1).readOnly).toBe(false);
  });

  it('shows one message when a new code cannot be asked for', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCode();
    await act(() => vi.advanceTimersByTimeAsync(301_000));
    call.mockResolvedValueOnce(refused(429, 'request.throttled', { retryAfterSeconds: 120 }));
    fireEvent.click(button('Send a new code'));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('2 minutes'));
    expect(button('Send a new code').disabled).toBe(true);
  });

  it('asks for a new code only after the wait, also right after a return from the mail app', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCode();
    expect(button('Send a new code in 0:45').disabled).toBe(true);
    // The phone slept: no tick ran, the clock went on.
    vi.setSystemTime(Date.now() + 50_000);
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await screen.findByRole('button', { name: 'Send a new code' });
    call.mockResolvedValueOnce({
      ok: true,
      status: 202,
      body: { expiresInSeconds: 300, resendAfterSeconds: 45 },
    });
    fireEvent.click(button('Send a new code'));
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('We asked for a new code.'),
    );
    expect(sentTo(`${CODE}/resend`)).toHaveLength(1);
    expect(button(/^Send a new code in 0:4/).disabled).toBe(true);
    // Whether the mail went out is not known, also after a reload.
    expect(document.body.textContent).not.toContain('more minute');
    expect(recallSignUp()).toMatchObject({ askedAgain: true });
    await waitFor(() => expect(document.activeElement).toBe(box(1)));
  });

  it.each([
    ['a wrong code', refused(400, 'code.invalid', { attemptsLeft: 4 })],
    ['a dropped connection', refused(0, 'network')],
  ])('replaces the boxes and the message about %s when the code ends', async (_, failure) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await toCode();
    call.mockResolvedValueOnce(failure);
    typeCode('111111');
    await screen.findByRole('alert');
    await act(() => vi.advanceTimersByTimeAsync(301_000));
    expect(screen.queryByLabelText('Digit 1 of 6')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('This code has ended. Send a new one.');
    call.mockResolvedValueOnce(refused(400, 'code.expired'));
    fireEvent.click(button('Send a new code'));
    expect(await screen.findByRole('heading', { name: "Let's start again" })).toBeTruthy();
  });

  it('tells the holder of the address, after the right code, that the account exists', async () => {
    await toCode();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'account-exists' } });
    typeCode('123456');
    await screen.findByRole('heading', { name: 'You already have a seller account' });
    expect(screen.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe('/sign-in');
    expect(recallSignUp()).toBeNull();
  });
});

describe('the password', () => {
  it('is saved once, then the panel opens and nothing is left in the browser', async () => {
    await toPassword();
    expect(document.body.textContent).toContain('At least 16 characters.');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Password')));
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    save('river stone apple tea');
    fireEvent.submit(screen.getByLabelText('Password').closest('form')!);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(sentTo(`${CODE}/password`)).toEqual([
      ['POST', `${CODE}/password`, { password: 'river stone apple tea' }],
    ]);
    expect(sessionStorage).toHaveLength(0);
  });

  it('comes back after a reload', async () => {
    const { unmount } = await toPassword();
    unmount();
    show();
    expect(await screen.findByRole('heading', { name: 'Choose a password' })).toBeTruthy();
  });

  it('says which rule a refused password broke, at the field', async () => {
    await toPassword();
    call.mockResolvedValueOnce(refused(400, 'password.rejected', { rule: 'length' }));
    save('short');
    expect(await screen.findByText('Use 16 to 100 characters.')).toBeTruthy();
    const field = screen.getByLabelText('Password');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it.each([
    ['code.expired', "Let's start again"],
    ['account-exists', 'You already have a seller account'],
  ])('ends on %s', async (code, heading) => {
    await toPassword();
    call.mockResolvedValueOnce(refused(409, code));
    save('river stone apple tea');
    expect(await screen.findByRole('heading', { name: heading })).toBeTruthy();
    expect(recallSignUp()).toBeNull();
  });

  it('keeps the step while the server is busy, and gives way when sign-up closes', async () => {
    await toPassword();
    call.mockResolvedValueOnce(refused(503, 'request.busy'));
    save('river stone apple tea');
    expect((await screen.findByRole('alert')).textContent).toContain("We're busy right now.");
    call.mockResolvedValueOnce(refused(403, 'seller-sign-up.closed'));
    fireEvent.click(button('Save and start'));
    await waitFor(() => expect(screen.queryByLabelText('Password')).toBeNull());
    expect(document.activeElement?.textContent).toContain('until we open again');
    expect(router.refresh).toHaveBeenCalled();
  });
});
