// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { SecondFactorEnrolmentFlow } from './second-factor-enrolment-flow.tsx';

const call = vi.mocked(callApi);
const started = {
  ok: true as const,
  status: 200,
  body: {
    code: 'second-factor-enrolment-started',
    challengeToken: 'the-challenge',
    expiresAt: '2026-12-22T01:30:00Z',
    secret: 'ABCDEFGHIJKLMNOP',
    otpauthUri: 'otpauth://totp/Mondapac?secret=ABCDEFGHIJKLMNOP',
  },
};
const confirmed = {
  ok: true as const,
  status: 200,
  body: { code: 'second-factor.active', recoveryCodes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] },
};
const fail = (code: string) => ({ ok: false as const, failure: { status: 400, code } });

function mount() {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <SecondFactorEnrolmentFlow />
    </NextIntlClientProvider>,
  );
}
async function enterPassword() {
  fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'my password' } });
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
}
async function enterCode(code = '123 456') {
  fireEvent.change(await screen.findByLabelText('6-digit code'), { target: { value: code } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/second-factor/enrol#the-token');
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('admin two-step verification set up from the mailed link', () => {
  it('asks for the password, shows the key, takes the first code and ends at sign-in', async () => {
    call.mockResolvedValueOnce(started).mockResolvedValueOnce(confirmed);
    mount();
    await enterPassword();
    expect(await screen.findByText('ABCD EFGH IJKL MNOP')).toBeTruthy();
    expect(screen.getByText('Step 2 of 3')).toBeTruthy();
    expect(window.location.hash).toBe('');
    expect(call).toHaveBeenNthCalledWith(1, 'POST', 'identity/admin/second-factor/enrolment', {
      token: 'the-token',
      password: 'my password',
    });
    await enterCode();
    expect(await screen.findByText('AAAAA-BBBBB')).toBeTruthy();
    expect(call).toHaveBeenNthCalledWith(
      2,
      'POST',
      'identity/admin/second-factor/enrolment/confirm',
      { challengeToken: 'the-challenge', code: '123456' },
    );
    expect(screen.queryByText('ABCD EFGH IJKL MNOP')).toBeNull();
    const finish = screen.getByRole<HTMLButtonElement>('button', { name: 'Continue to sign in' });
    expect(finish.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText("I've saved these codes"));
    fireEvent.click(finish);
    expect(router.replace).toHaveBeenCalledWith('/sign-in?notice=two-step-ready');
  });

  it('says the link cannot be used when it has no token, and calls nothing', async () => {
    window.history.replaceState(null, '', '/second-factor/enrol');
    mount();
    expect(await screen.findByText("This link can't be used")).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
  });

  it('sends nothing without a password or a code', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'Continue' }));
    expect(await screen.findByText('Enter your password.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();
    call.mockResolvedValueOnce(started);
    await enterPassword();
    await enterCode(' ');
    expect(await screen.findByText('Enter the code.')).toBeTruthy();
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('keeps the link after a wrong password, and says a used link cannot be used', async () => {
    call.mockResolvedValueOnce(fail('credentials.invalid'));
    mount();
    await enterPassword();
    expect(
      await screen.findByText('That password is incorrect. Check it and try again.'),
    ).toBeTruthy();
    call.mockResolvedValueOnce(fail('link.rejected'));
    await enterPassword();
    expect(await screen.findByText("This link can't be used")).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/sign-in',
    );
  });

  it('stays on the key after a wrong code, and asks for a new sign-in when the attempt ended', async () => {
    call
      .mockResolvedValueOnce(started)
      .mockResolvedValueOnce(fail('second-factor.invalid'))
      .mockResolvedValueOnce(fail('challenge.rejected'));
    mount();
    await enterPassword();
    await enterCode();
    expect(
      await screen.findByText("That code didn't work. Enter the newest code from your app."),
    ).toBeTruthy();
    expect(screen.getByText('ABCD EFGH IJKL MNOP')).toBeTruthy();
    await enterCode('654321');
    // The link was used up by the accepted password: no form is left, only the way to a new link.
    expect(await screen.findByText('This setup has ended')).toBeTruthy();
    expect(screen.queryByText('ABCD EFGH IJKL MNOP')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.getByRole('link', { name: 'Back to sign in' }).getAttribute('href')).toBe(
      '/sign-in',
    );
  });

  it('says so when wrong codes paused two-step sign-in', async () => {
    call.mockResolvedValueOnce(started).mockResolvedValueOnce(fail('second-factor.locked'));
    mount();
    await enterPassword();
    await enterCode();
    expect(await screen.findByText('This setup has ended')).toBeTruthy();
    expect(screen.getByText(/Two-step sign-in is paused for 24 hours/)).toBeTruthy();
  });
});
