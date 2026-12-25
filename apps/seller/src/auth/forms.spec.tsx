// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SignInForm } from './sign-in-form.tsx';
import { UserMenu } from './user-menu.tsx';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
});
afterEach(cleanup);

function fillSignIn(email: string, password: string) {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

function typeCode(digits: string) {
  digits.split('').forEach((digit, index) => {
    fireEvent.keyDown(screen.getByLabelText(`Digit ${index + 1} of 6`), { key: digit });
  });
}
const box = (position: number) => screen.getByLabelText<HTMLInputElement>(`Digit ${position} of 6`);
const secondFactorCalls = () =>
  call.mock.calls.filter(([, path]) => path === 'identity/seller/sign-in/second-factor');

async function toCodeStep(options: { keepSignedIn?: boolean } = {}) {
  call.mockResolvedValueOnce({
    ok: true,
    status: 200,
    body: { code: 'second-factor-required', challengeToken: 'chal' },
  });
  render(wrap(<SignInForm notice={null} />));
  if (options.keepSignedIn) {
    fireEvent.click(screen.getByLabelText('Keep me signed in on this device'));
  }
  fillSignIn('a@example.com', 'right password');
  await screen.findByText('Enter your 6-digit code');
  // The first box takes focus on arrival (owner request 2026-11-21).
  await waitFor(() => expect(document.activeElement).toBe(box(1)));
}

describe('SignInForm code step (six boxes, as on the admin panel)', () => {
  it('puts focus in the first box on arrival and keeps it there, not on the heading', async () => {
    await toCodeStep();
    // The heading's effect must not take focus back after the box got it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.activeElement).toBe(box(1));
  });

  it('describes the boxes with the step instructions and labels every box', async () => {
    await toCodeStep();
    const group = screen.getByRole('group', { name: '6-digit code' });
    const first = (group.getAttribute('aria-describedby') ?? '').split(' ')[0] ?? '';
    expect(document.getElementById(first)?.textContent).toContain('authenticator app');
    expect(screen.getAllByLabelText(/^Digit \d of 6$/)).toHaveLength(6);
  });

  it('lines up the Verify button and the links with the row of boxes', async () => {
    await toCodeStep();
    const column = screen.getByRole('button', { name: 'Verify' }).parentElement as HTMLElement;
    expect(column.style.maxWidth).toBe('20.5rem');
    expect(column.contains(screen.getByRole('group', { name: '6-digit code' }))).toBe(true);
    for (const name of ['Use a backup code instead', 'Use a different account']) {
      expect(column.contains(screen.getByRole('button', { name }))).toBe(true);
    }
  });

  it('signs in once the sixth digit is typed, with "keep me signed in"', async () => {
    await toCodeStep({ keepSignedIn: true });
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    typeCode('12345');
    expect(secondFactorCalls()).toHaveLength(0);
    typeCode('123456');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(secondFactorCalls()).toEqual([
      [
        'POST',
        'identity/seller/sign-in/second-factor',
        { challengeToken: 'chal', code: '123456', keepSignedIn: true },
      ],
    ]);
  });

  it('fills every box from a pasted code and submits once', async () => {
    await toCodeStep();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    fireEvent.paste(box(3), { clipboardData: { getData: () => '123 456' } });
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
    expect([1, 2, 3, 4, 5, 6].map((n) => box(n).value).join('')).toBe('123456');
    expect(secondFactorCalls()).toHaveLength(1);
  });

  it('goes back to the password step when the challenge has ended', async () => {
    await toCodeStep();
    call.mockResolvedValueOnce({ ok: false, failure: { status: 400, code: 'challenge.rejected' } });
    typeCode('000000');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Too many wrong codes. Sign in again to try once more.',
    );
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });

  it('clears the boxes and refocuses the first after a wrong code, then offers a backup code', async () => {
    await toCodeStep();
    call.mockResolvedValueOnce({
      ok: false,
      failure: { status: 400, code: 'second-factor.invalid' },
    });
    typeCode('111111');
    expect((await screen.findByRole('alert')).textContent).toBe(
      "That code didn't work. Enter the newest code from your app.",
    );
    await waitFor(() => expect(box(1).value).toBe(''));
    expect([2, 3, 4, 5, 6].every((n) => box(n).value === '')).toBe(true);
    expect(document.activeElement).toBe(box(1));
    fireEvent.click(screen.getByRole('button', { name: 'Use a backup code instead' }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Backup code')));
  });

  it('signs in with a backup code typed with hyphens', async () => {
    await toCodeStep();
    fireEvent.click(screen.getByRole('button', { name: 'Use a backup code instead' }));
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    fireEvent.change(screen.getByLabelText('Backup code'), { target: { value: 'abcd-efgh' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(secondFactorCalls()[0]?.[2]).toMatchObject({ code: 'abcdefgh' });
  });

  it('logs no duplicate-key warning on arrival or when switching between app and backup code', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await toCodeStep();
      fireEvent.click(screen.getByRole('button', { name: 'Use a backup code instead' }));
      fireEvent.click(screen.getByRole('button', { name: 'Use your authenticator app instead' }));
      const keyWarnings = errors.mock.calls.filter((args) =>
        args.some((arg) => typeof arg === 'string' && arg.includes('the same key')),
      );
      expect(keyWarnings).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('goes back to the password step with "Use a different account"', async () => {
    await toCodeStep();
    fireEvent.click(screen.getByRole('button', { name: 'Use a different account' }));
    expect(screen.getByLabelText('Email')).toBeTruthy();
  });
});

describe('SignInForm', () => {
  it('keeps the email, clears the password and says so after wrong credentials', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'credentials.invalid' } });
    render(wrap(<SignInForm notice={null} />));
    fillSignIn('a@example.com', 'wrong');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Email or password is incorrect. Check both and try again.',
    );
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('a@example.com');
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  });

  it('disables submit while throttled and points to the reset link', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 120 } },
    });
    render(wrap(<SignInForm notice={null} />));
    fillSignIn('a@example.com', 'x');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('2 minutes');
    expect(alert.textContent).toContain('You can still reset your password.');
    const submit = screen.getByRole<HTMLButtonElement>('button', { name: 'Sign in' });
    expect(submit.disabled).toBe(true);
  });

  it('sends an unverified account to the check-email page', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 403, code: 'email-verification-required' },
    });
    render(wrap(<SignInForm notice={null} />));
    fillSignIn('a@example.com', 'secret');
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/check-email?from=sign-in'));
  });

  it('goes home after a successful sign-in', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { code: 'signed-in' } });
    render(wrap(<SignInForm notice={null} />));
    fillSignIn('a@example.com', 'secret');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
  });

  it('opens the page asked for before sign-in', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { code: 'signed-in' } });
    render(wrap(<SignInForm notice={null} returnTo="/orders" />));
    fillSignIn('a@example.com', 'secret');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/orders'));
  });

  it('focuses the first invalid field after a validation failure', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'email', code: 'required' }] },
      },
    });
    render(wrap(<SignInForm notice={null} />));
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    const field = await screen.findByLabelText('Email');
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBeTruthy();
  });

  it('shows the notice it was given', () => {
    render(wrap(<SignInForm notice="session-ended" />));
    expect(screen.getByRole('status').textContent).toBe(
      'Your session has ended. Sign in again to continue.',
    );
  });
});

describe('UserMenu', () => {
  const menu = (security = true) => (
    <UserMenu
      name="Sam Lee"
      email="sam@example.test"
      theme="system"
      security={security}
      csrfToken="csrf-1"
    />
  );
  const open = () =>
    fireEvent.click(screen.getByRole('button', { name: 'Account menu for Sam Lee' }));

  it('shows who is signed in, their pages and the theme once opened', () => {
    render(wrap(menu()));
    expect(screen.queryByRole('button', { name: 'Sign out' })).toBeNull();
    open();
    expect(screen.getByText('sam@example.test')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'My profile' }).getAttribute('href')).toBe(
      '/account/profile',
    );
    expect(screen.getByRole('link', { name: 'Security' }).getAttribute('href')).toBe(
      '/account/security',
    );
    expect(screen.getByRole('radio', { name: 'System' }).getAttribute('aria-checked')).toBe('true');
  });

  it('leaves Security out while it is not open to the seller', () => {
    render(wrap(menu(false)));
    open();
    expect(screen.queryByRole('link', { name: 'Security' })).toBeNull();
  });

  it('closes on Escape and returns focus to the avatar', () => {
    render(wrap(menu()));
    open();
    fireEvent.keyDown(screen.getByRole('link', { name: 'My profile' }), { key: 'Escape' });
    expect(screen.queryByRole('link', { name: 'My profile' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Account menu for Sam Lee' }),
    );
  });

  it('moves through the themes with the arrow keys, one tab stop for the group', () => {
    render(wrap(menu()));
    open();
    const system = screen.getByRole('radio', { name: 'System' });
    expect(system.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('radio', { name: 'Dark' }).getAttribute('tabindex')).toBe('-1');
    fireEvent.keyDown(system, { key: 'ArrowRight' });
    const light = screen.getByRole('radio', { name: 'Light' });
    expect(light.getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(light);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
  });

  it('stays open after a click inside the panel', () => {
    render(wrap(menu()));
    open();
    fireEvent.click(screen.getByText('sam@example.test'));
    expect(screen.getByRole('link', { name: 'My profile' })).toBeTruthy();
  });

  it('signs out with the CSRF token and goes to sign-in', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: {} });
    render(wrap(menu()));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/sign-in?notice=signed-out'));
    expect(call).toHaveBeenCalledWith('POST', 'identity/seller/sign-out', {}, 'csrf-1');
  });

  it('treats an already ended session as signed out', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    render(wrap(menu()));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalled());
  });

  it('stays and says so when sign-out failed', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 0, code: 'network' } });
    render(wrap(menu()));
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect((await screen.findByRole('alert')).textContent).toContain("couldn't sign you out");
    expect(router.replace).not.toHaveBeenCalled();
  });
});
