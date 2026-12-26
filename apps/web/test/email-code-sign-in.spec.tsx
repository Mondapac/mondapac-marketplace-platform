// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { forgetPasswordRules } from '../src/account/password-rules.ts';
import { forgetSignInProviders } from '../src/account/social-sign-in.tsx';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));

// The emailed-code sign-in (buyer sign-in phase 2), as the browser sees it through the relay.
type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
let calls: { method: string; path: string; body: unknown }[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
  });
  const answer = answers[`${method} ${path}`] ?? { status: 404, body: { code: 'not-found' } };
  const { status, body } = typeof answer === 'function' ? answer() : answer;
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});
const called = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);

const SENT = {
  status: 202,
  body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
};
const SIGNED_IN = { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-1' } };
const SESSION = {
  status: 200,
  body: {
    accountId: 'a1',
    email: 'jo.citizen@example.com',
    displayName: 'Jo',
    appearance: null,
    csrfToken: 'csrf-1',
  },
};
const WELCOME = {
  status: 200,
  body: { code: 'welcome-required', email: 'new@example.com', windowSeconds: 1800 },
};
const refused = (status: number, code: string, details: object = {}): Answer => ({
  status,
  body: { statusCode: status, code, details },
});

beforeEach(() => {
  calls = [];
  // Signed out until a code is accepted.
  let signedIn = false;
  answers = {
    'GET identity/customer/session': () =>
      signedIn ? SESSION : { status: 401, body: { code: 'session.invalid' } },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET identity/customer/password-rules': { status: 200, body: { minLength: 10, maxLength: 64 } },
    'POST identity/customer/email-code': SENT,
    'POST identity/customer/email-code/verify': () => {
      signedIn = true;
      return SIGNED_IN;
    },
  };
  forgetCsrfToken();
  forgetPasswordRules();
  forgetSignInProviders();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sample = await loadAccount();

function renderLive() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialCustomer={null}>
        <Header delivery={{ label: 'Kedron 4031' }} />
        <main>
          <AccountArea source={{ ...sample, live: true }}>
            <p>the account</p>
          </AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const main = () => screen.getByRole('main');
const start = async (email = 'jo.citizen@example.com') => {
  await screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
  fireEvent.change(within(main()).getByLabelText('Email'), { target: { value: email } });
  fireEvent.click(within(main()).getByRole('button', { name: 'Continue' }));
  return screen.findByRole('group', { name: '6-digit code' });
};
const boxesOf = (group: HTMLElement) => within(group).getAllByRole<HTMLInputElement>('textbox');
/** Types into the first box what a buyer types or autofills; a whole code fills every box. */
const typeCode = (group: HTMLElement, value: string) =>
  fireEvent.change(boxesOf(group)[0]!, { target: { value } });

describe('email code sign-in', () => {
  it('leads the log-in page: email and Continue, then the password link', async () => {
    renderLive();
    await screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
    expect(within(main()).getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(within(main()).getByRole('button', { name: 'Use password instead' })).toBeTruthy();
    expect(within(main()).queryByLabelText('Password')).toBeNull();
  });

  it('asks for the code with the email, then shows one numeric one-time-code input', async () => {
    renderLive();
    const input = (await start()) as HTMLInputElement;
    expect(called('POST', 'identity/customer/email-code')[0]?.body).toEqual({
      email: 'jo.citizen@example.com',
    });
    const boxes = boxesOf(input);
    expect(boxes).toHaveLength(6);
    expect(boxes[0]?.getAttribute('inputmode')).toBe('numeric');
    expect(boxes[0]?.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.querySelector('[dir="ltr"]')).toBeTruthy();
    expect(
      within(main()).getByText(/If we can email jo\.citizen@example\.com, a 6-digit code arrives/),
    ).toBeTruthy();
    expect(document.activeElement).toBe(boxes[0]);
  });

  it('signs in on the sixth digit, reads the session and shows the account', async () => {
    renderLive();
    const input = await start();
    typeCode(input, '123456');
    await screen.findByText('the account');
    expect(called('POST', 'identity/customer/email-code/verify')[0]?.body).toEqual({
      code: '123456',
    });
    expect(called('GET', 'identity/customer/session').length).toBeGreaterThan(0);
  });

  it('keeps digits only, and a pasted "123 456" or "123-456" is the six digits', async () => {
    renderLive();
    const input = await start();
    typeCode(input, '12a3');
    expect(
      boxesOf(input)
        .map((box) => box.value)
        .join(''),
    ).toBe('123');
    fireEvent.paste(boxesOf(input)[0]!, { clipboardData: { getData: () => '987-654' } });
    await screen.findByText('the account');
    expect(called('POST', 'identity/customer/email-code/verify')[0]?.body).toEqual({
      code: '987654',
    });
  });

  it('typing over a filled box on a soft keyboard keeps only the new digit', async () => {
    renderLive();
    const input = await start();
    typeCode(input, '1');
    fireEvent.change(boxesOf(input)[0]!, { target: { value: '19' } });
    expect(
      boxesOf(input)
        .map((box) => box.value)
        .join(''),
    ).toBe('9');
  });

  it('says how many tries are left on a wrong code, with the field marked invalid', async () => {
    answers['POST identity/customer/email-code/verify'] = refused(400, 'code.invalid', {
      attemptsLeft: 3,
    });
    renderLive();
    const input = await start();
    typeCode(input, '111111');
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('You have 3 tries left.');
    expect(boxesOf(input)[0]?.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain(alert.id);
    expect(
      boxesOf(input)
        .map((box) => box.value)
        .join(''),
    ).toBe('');
  });

  it.each([
    ['code.expired', 400, {}, 'This code has expired'],
    ['code.attempts-exhausted', 400, {}, 'Too many wrong tries for this code'],
    [
      'code.locked',
      429,
      { retryAfterSeconds: 86400 },
      'codes are off for this email for about 24 hours',
    ],
    ['account.disabled', 403, {}, 'This account is not available'],
  ])('shows %s in place', async (code, status, details, words) => {
    answers['POST identity/customer/email-code/verify'] = refused(status, code, details);
    renderLive();
    typeCode(await start(), '222222');
    expect((await screen.findByRole('alert')).textContent).toContain(words);
  });

  it('while codes are locked, offers a password reset with the address filled in', async () => {
    answers['POST identity/customer/email-code/verify'] = refused(429, 'code.locked', {
      retryAfterSeconds: 86400,
    });
    renderLive();
    const group = await start();
    expect(within(main()).queryByRole('button', { name: 'Reset your password' })).toBeNull();
    typeCode(group, '222222');
    const reset = await within(main()).findByRole('button', { name: 'Reset your password' });
    // Nothing that needs a code is left, and the message has the keyboard.
    expect(within(main()).queryByRole('button', { name: 'Continue' })).toBeNull();
    expect(within(main()).queryByRole('button', { name: /new code/ })).toBeNull();
    expect(within(main()).queryByLabelText('Digit 1 of 6')).toBeNull();
    expect(within(main()).getByRole('button', { name: 'Use password instead' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    fireEvent.click(reset);
    await screen.findByRole('button', { name: 'Send reset link' });
    expect(within(main()).getByLabelText<HTMLInputElement>('Email').value).toBe(
      'jo.citizen@example.com',
    );
  });

  it('never promises a code, and keeps the other ways in on the code step', async () => {
    answers['GET identity/customer/social/providers'] = {
      status: 200,
      body: { providers: ['google'] },
    };
    renderLive();
    await start();
    expect(within(main()).queryByText(/We sent/)).toBeNull();
    expect(within(main()).getByRole('button', { name: 'Use password instead' })).toBeTruthy();
    expect(
      await within(main()).findByRole('button', { name: 'Continue with Google' }),
    ).toBeTruthy();
  });

  it('Change email goes back with the address kept; Use password instead shows the password form', async () => {
    renderLive();
    await start();
    fireEvent.click(within(main()).getByRole('button', { name: 'Change email' }));
    const email = await within(main()).findByLabelText<HTMLInputElement>('Email');
    expect(email.value).toBe('jo.citizen@example.com');
    fireEvent.click(within(main()).getByRole('button', { name: 'Use password instead' }));
    expect(await within(main()).findByLabelText('Password')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Email me a code instead' }));
    await screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
  });

  it('Send a new code waits for resendAfterSeconds, then asks again and says so', async () => {
    answers['POST identity/customer/email-code'] = {
      status: 202,
      body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 1 },
    };
    renderLive();
    await start();
    const waiting = within(main()).getByRole('button', { name: /Send a new code in \d+ s/ });
    expect((waiting as HTMLButtonElement).disabled).toBe(true);
    const ready = await within(main()).findByRole(
      'button',
      { name: 'Send a new code' },
      { timeout: 3000 },
    );
    expect(await within(main()).findByText('You can ask for a new code now.')).toBeTruthy();
    fireEvent.click(ready);
    await within(main()).findByText(/If we can send another code/);
    expect(called('POST', 'identity/customer/email-code')).toHaveLength(2);
    expect(main().querySelector('[role=status][aria-live=polite]')).toBeTruthy();
  });

  it('shows an invalid address on the field and a throttle as a note, never opening the code step', async () => {
    answers['POST identity/customer/email-code'] = refused(400, 'validation.failed', {
      fields: [{ path: 'email', code: 'format' }],
    });
    renderLive();
    await screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
    fireEvent.change(within(main()).getByLabelText('Email'), { target: { value: 'nope' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Continue' }));
    expect(await within(main()).findByText(/Enter an email address like/)).toBeTruthy();
    expect(screen.queryByRole('group', { name: '6-digit code' })).toBeNull();
  });

  it('Use password instead keeps the typed address', async () => {
    renderLive();
    await start();
    fireEvent.click(within(main()).getByRole('button', { name: 'Use password instead' }));
    expect((await within(main()).findByLabelText<HTMLInputElement>('Email')).value).toBe(
      'jo.citizen@example.com',
    );
  });

  it('a Market without the feature (404 email-code.unavailable) shows the password form with the typed address', async () => {
    answers['POST identity/customer/email-code'] = refused(404, 'email-code.unavailable');
    renderLive();
    await screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
    fireEvent.change(within(main()).getByLabelText('Email'), {
      target: { value: 'jo@example.com' },
    });
    fireEvent.click(within(main()).getByRole('button', { name: 'Continue' }));
    expect(await within(main()).findByLabelText('Password')).toBeTruthy();
    expect(within(main()).getByLabelText<HTMLInputElement>('Email').value).toBe('jo@example.com');
  });
});

describe('Welcome step', () => {
  beforeEach(() => {
    answers['POST identity/customer/email-code/verify'] = WELCOME;
  });

  it('opens for a new address; creates the account with the optional name; consent is not sent unticked', async () => {
    let signedIn = false;
    answers['GET identity/customer/session'] = () =>
      signedIn ? SESSION : { status: 401, body: { code: 'session.invalid' } };
    answers['POST identity/customer/email-code/sign-up'] = () => {
      signedIn = true;
      return { status: 200, body: { code: 'signed-in', created: true, csrfToken: 'csrf-1' } };
    };
    renderLive();
    typeCode(await start('new@example.com'), '123456');
    await screen.findByRole('heading', { level: 1, name: 'Welcome to Mondapac' });
    const box = within(main()).getByRole<HTMLInputElement>('checkbox');
    expect(box.checked).toBe(false);
    fireEvent.change(within(main()).getByLabelText(/First name/), { target: { value: ' Sam ' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Create account' }));
    await screen.findByText('the account');
    expect(called('POST', 'identity/customer/email-code/sign-up')[0]?.body).toEqual({
      firstName: 'Sam',
    });
    expect(called('PUT', 'customers/me/email-preferences')).toHaveLength(0);
  });

  it('sends the marketing consent after sign-in only when ticked', async () => {
    let signedIn = false;
    answers['GET identity/customer/session'] = () =>
      signedIn ? SESSION : { status: 401, body: { code: 'session.invalid' } };
    answers['POST identity/customer/email-code/sign-up'] = () => {
      signedIn = true;
      return { status: 200, body: { code: 'signed-in', created: true, csrfToken: 'csrf-1' } };
    };
    answers['PUT customers/me/email-preferences'] = { status: 200, body: { marketing: true } };
    renderLive();
    typeCode(await start('new@example.com'), '123456');
    await screen.findByRole('heading', { level: 1, name: 'Welcome to Mondapac' });
    fireEvent.click(within(main()).getByRole('checkbox'));
    fireEvent.click(within(main()).getByRole('button', { name: 'Create account' }));
    await screen.findByText('the account');
    expect(called('PUT', 'customers/me/email-preferences')[0]?.body).toEqual({
      marketing: true,
      source: 'sign-up',
    });
    expect(called('POST', 'identity/customer/email-code/sign-up')[0]?.body).toEqual({});
  });

  it('an expired window sends the buyer back to the email step with the reason', async () => {
    answers['POST identity/customer/email-code/sign-up'] = refused(400, 'code.expired');
    renderLive();
    typeCode(await start('new@example.com'), '123456');
    await screen.findByRole('heading', { level: 1, name: 'Welcome to Mondapac' });
    fireEvent.click(within(main()).getByRole('button', { name: 'Create account' }));
    expect((await screen.findByRole('alert')).textContent).toContain('This code has expired');
    expect(
      screen.getByRole('heading', { level: 1, name: 'Log in or create account' }),
    ).toBeTruthy();
  });
});
