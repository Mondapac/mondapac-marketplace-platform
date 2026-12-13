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
import { SignInFlow } from './sign-in-flow.tsx';

const call = vi.mocked(callApi);
const SUPPORT = 'help@mondapac.test';
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const flow = (props: { notice?: 'session-ended' | 'signed-out' | null; returnTo?: string }) =>
  render(
    wrap(
      <SignInFlow
        notice={props.notice ?? null}
        supportEmail={SUPPORT}
        {...(props.returnTo === undefined ? {} : { returnTo: props.returnTo })}
      />,
    ),
  );

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

function signIn() {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

function typeCode(digits: string) {
  digits.split('').forEach((digit, index) => {
    fireEvent.keyDown(screen.getByLabelText(`Digit ${index + 1} of 6`), { key: digit });
  });
}

const codeRequired = {
  ok: true as const,
  status: 200,
  body: { code: 'second-factor-required', challengeToken: 'tok' },
};

describe('agent sign-in', () => {
  it('calls the agent route only, and keeps the email after wrong credentials', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'credentials.invalid' } });
    flow({});
    signIn();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Email or password is incorrect. Check both and try again.',
    );
    expect(call).toHaveBeenCalledWith('POST', 'identity/agent/sign-in', {
      email: 'a@example.com',
      password: 'secret',
    });
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('a@example.com');
    expect(screen.getByLabelText<HTMLInputElement>('Password').value).toBe('');
  });

  it('offers no "keep me signed in", no sign-up and no reset link: help is the support address', () => {
    flow({});
    expect(screen.queryByText(/keep me signed in/i)).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    // The one link is the support address, so a phone can tap it.
    const links = screen.getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([`mailto:${SUPPORT}`]);
    expect(links[0]?.textContent).toBe(SUPPORT);
  });

  it('shows the notice it was opened with', () => {
    flow({ notice: 'session-ended' });
    expect(screen.getByText('Your session has ended. Sign in again to continue.')).toBeTruthy();
  });

  it('asks for the code after the password and signs in with it', async () => {
    call.mockResolvedValueOnce(codeRequired);
    flow({});
    signIn();
    expect(await screen.findByText('Enter your 6-digit code')).toBeTruthy();
    expect(screen.queryByLabelText('Password')).toBeNull();
    call.mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    typeCode('123456');
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/'));
    expect(call).toHaveBeenLastCalledWith('POST', 'identity/agent/second-factor', {
      challengeToken: 'tok',
      code: '123456',
    });
  });

  it('opens the page asked for before sign-in once the code is accepted', async () => {
    call
      .mockResolvedValueOnce(codeRequired)
      .mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    flow({ returnTo: '/statements' });
    signIn();
    await screen.findByText('Enter your 6-digit code');
    typeCode('123456');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/statements'));
  });

  it('accepts a backup code with spaces and hyphens removed', async () => {
    call
      .mockResolvedValueOnce(codeRequired)
      .mockResolvedValueOnce({ ok: true, status: 200, body: { code: 'signed-in' } });
    flow({});
    signIn();
    await screen.findByText('Enter your 6-digit code');
    fireEvent.click(screen.getByRole('button', { name: 'Use a backup code instead' }));
    fireEvent.change(screen.getByLabelText('Backup code'), { target: { value: 'abcd-ef 12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await waitFor(() =>
      expect(call).toHaveBeenLastCalledWith('POST', 'identity/agent/second-factor', {
        challengeToken: 'tok',
        code: 'abcdef12',
      }),
    );
  });

  it('says a wrong code was rejected and stays on the code step', async () => {
    call.mockResolvedValueOnce(codeRequired).mockResolvedValueOnce({
      ok: false,
      failure: { status: 400, code: 'second-factor.invalid' },
    });
    flow({});
    signIn();
    await screen.findByText('Enter your 6-digit code');
    typeCode('000000');
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      "That code didn't work. Enter the newest code from your app.",
    );
    expect(screen.getByText('Enter your 6-digit code')).toBeTruthy();
  });

  it.each([
    ['challenge.rejected', 'Too many wrong codes. Sign in again to try once more.'],
    [
      'agent-access.suspended',
      `Your agent account is paused, so you can't sign in right now. Email ${SUPPORT} and we'll explain what happens next.`,
    ],
    [
      'account.disabled',
      `This agent account has been closed. Email ${SUPPORT} if you think this is a mistake.`,
    ],
  ])('goes back to the password step on %s and says why', async (code, message) => {
    call
      .mockResolvedValueOnce(codeRequired)
      .mockResolvedValueOnce({ ok: false, failure: { status: 403, code } });
    flow({});
    signIn();
    await screen.findByText('Enter your 6-digit code');
    typeCode('123456');
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
    expect(screen.getByLabelText('Password')).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('tells an agent with no second factor to ask support (no enrolment here)', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 403, code: 'second-factor.not-enrolled' },
    });
    flow({});
    signIn();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      `Two-step verification isn't set up for this account yet. Email ${SUPPORT} and we'll send you a new setup link.`,
    );
  });

  it('blocks the button for the wait of a throttled sign-in', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: { status: 429, code: 'request.throttled', details: { retryAfterSeconds: 120 } },
    });
    flow({});
    signIn();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'Too many attempts. Try again in 2 minutes.',
    );
    expect(screen.getByRole('button', { name: 'Sign in' })).toHaveProperty('disabled', true);
  });

  it('shows field errors of validation.failed by field', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'email', code: 'format' }] },
      },
    });
    flow({});
    signIn();
    expect(await screen.findByText('Enter an email address like name@example.com.')).toBeTruthy();
  });

  it('posts both forms, so a submit before the scripts run never puts a secret in the address', async () => {
    call.mockResolvedValueOnce(codeRequired);
    const { container } = flow({});
    expect(container.querySelector('form')?.getAttribute('method')).toBe('post');
    signIn();
    await screen.findByText('Enter your 6-digit code');
    expect(container.querySelector('form')?.getAttribute('method')).toBe('post');
  });

  it('never puts the challenge token in the address or in browser storage', async () => {
    call.mockResolvedValueOnce(codeRequired);
    flow({});
    signIn();
    await screen.findByText('Enter your 6-digit code');
    expect(window.location.href).not.toContain('tok');
    expect(JSON.stringify({ ...window.localStorage })).not.toContain('tok');
    expect(JSON.stringify({ ...window.sessionStorage })).not.toContain('tok');
  });
});
