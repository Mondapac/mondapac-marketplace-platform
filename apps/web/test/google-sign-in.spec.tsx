// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { BEEN_HERE_KEY } from '../src/account/been-here.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { forgetPasswordRules } from '../src/account/password-rules.ts';
import { browser, forgetSignInProviders } from '../src/account/social-sign-in.tsx';
import { SocialReturnNote } from '../src/account/social-return.tsx';
import { clearSignUpMarker, keepSignUpMarker } from '../src/popup/sign-up-marker.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadAccount } from '../src/storefront/source.ts';

const replace = vi.fn();
const path = vi.hoisted(() => ({ now: '/account' }));
vi.mock('next/navigation', () => ({
  usePathname: () => path.now,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace, refresh: () => undefined }),
}));

// Continue with Google (buyer sign-in phase 1, PR 3), as the browser sees it through the relay:
// the button shows only when the Market names Google, it leaves for the API's start, and the way
// back (/account?social=<outcome>) says what happened.
type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer | (() => Answer)>;
let signedIn: boolean;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  const answer = answers[`${method} ${path}`] ?? { status: 404, body: { code: 'not-found' } };
  const { status, body } = typeof answer === 'function' ? answer() : answer;
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});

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
const GOOGLE = { status: 200, body: { providers: ['google'] } };
let assign: MockInstance<(url: string) => void>;

beforeEach(() => {
  signedIn = false;
  path.now = '/account';
  answers = {
    'GET identity/customer/session': () =>
      signedIn ? SESSION : { status: 401, body: { code: 'session.invalid' } },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET identity/customer/password-rules': { status: 200, body: { minLength: 10, maxLength: 64 } },
    'POST identity/customer/email-code': {
      status: 202,
      body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
    },
    'POST identity/customer/email-code/verify': () => {
      signedIn = true;
      return { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-1' } };
    },
  };
  forgetCsrfToken();
  forgetPasswordRules();
  forgetSignInProviders();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/account');
  replace.mockClear();
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  assign.mockRestore();
  vi.unstubAllGlobals();
});

const sample = await loadAccount();

function renderLive() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live initialCustomer={null}>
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
const logInPage = () =>
  screen.findByRole('heading', { level: 1, name: 'Log in or create account' });
/** Lets the providers read and the session read answer. */
const settle = () => act(async () => await new Promise((resolve) => setTimeout(resolve, 0)));

describe('Continue with Google', () => {
  it('stays hidden while the Market names no provider (no Google Cloud client yet)', async () => {
    answers['GET identity/customer/social/providers'] = { status: 200, body: { providers: [] } };
    renderLive();
    await logInPage();
    await settle();
    expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
    // The password form has none either.
    fireEvent.click(within(main()).getByRole('button', { name: 'Use password instead' }));
    expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
  });

  it('stays hidden when the providers read fails', async () => {
    answers['GET identity/customer/social/providers'] = { status: 503, body: {} };
    renderLive();
    await logInPage();
    await settle();
    expect(screen.queryByRole('button', { name: /Google/ })).toBeNull();
  });

  it('shows under the email form with "or" once the Market names Google, and leaves for the start', async () => {
    answers['GET identity/customer/social/providers'] = GOOGLE;
    renderLive();
    await logInPage();
    const button = await within(main()).findByRole('button', { name: 'Continue with Google' });
    const or = within(main()).getAllByText('or');
    expect(or.length).toBe(1);
    expect(screen.queryByRole('button', { name: /Apple/ })).toBeNull();
    fireEvent.click(button);
    expect(assign).toHaveBeenCalledWith(
      '/api/identity/customer/social/google/start?intent=sign-in',
    );
    expect(button.getAttribute('aria-busy')).toBe('true');
    // Pressed on the account page: nothing to go back to.
    expect(window.sessionStorage.getItem('mp.social-return')).toBeNull();
  });

  it('keeps the page it was pressed on and goes back there after the sign-in', async () => {
    answers['GET identity/customer/social/providers'] = GOOGLE;
    window.history.replaceState(null, '', '/products/dates?x=1');
    renderLive();
    await logInPage();
    fireEvent.click(await within(main()).findByRole('button', { name: 'Continue with Google' }));
    cleanup();
    // Back from Google, signed in.
    signedIn = true;
    window.history.replaceState(null, '', '/account?social=signed-in');
    renderLive();
    await screen.findByText('the account');
    await settle();
    expect(replace).toHaveBeenCalledWith('/products/dates?x=1');
    expect(window.location.search).toBe('');
    expect(window.sessionStorage.getItem('mp.social-return')).toBeNull();
  });

  it.each([
    ['signed-in', true, true],
    ['signed-up', true, true],
    // Nobody logged in: the session was already there, or could not be read.
    ['linked', true, false],
    ['cancelled', true, false],
    ['signed-in', false, false],
  ])('%s, signed in %s: remembers a log-in here: %s', async (outcome, member, kept) => {
    window.localStorage.removeItem(BEEN_HERE_KEY);
    signedIn = member;
    window.history.replaceState(null, '', `/account?social=${outcome}`);
    renderLive();
    if (member) await screen.findByText('the account');
    await settle();
    expect(window.localStorage.getItem(BEEN_HERE_KEY) !== null).toBe(kept);
  });

  it('counts the account a guest made at Google after the sign-up popup, once', async () => {
    const popup = { id: '0f8fad5b-d9cb-469f-a165-70867728950e', versionNo: 4 };
    keepSignUpMarker(popup, 'B', 'away');
    signedIn = true;
    window.history.replaceState(null, '', '/account?social=signed-up');
    renderLive();
    await screen.findByText('the account');
    await settle();
    const sent = fetchMock.mock.calls.filter(([url]) => url === '/api/popup/sign-up-step');
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]![1]!.body as string)).toMatchObject({
      popupId: popup.id,
      arm: 'B',
      step: 'account-created',
    });
    clearSignUpMarker();
  });

  it('never goes back to a path that leaves the site', async () => {
    window.sessionStorage.setItem(
      'mp.social-return',
      JSON.stringify({ path: '//evil.example/x', at: Date.now() }),
    );
    signedIn = true;
    window.history.replaceState(null, '', '/account?social=signed-in');
    renderLive();
    await screen.findByText('the account');
    await settle();
    expect(replace).not.toHaveBeenCalled();
  });

  it('welcomes a new account made with Google', async () => {
    signedIn = true;
    window.history.replaceState(null, '', '/account?social=signed-up');
    renderLive();
    await screen.findByText('the account');
    expect((await screen.findByRole('status')).textContent).toContain('Your account is ready');
  });

  it.each([
    ['cancelled', 'Google sign-in was cancelled'],
    ['expired', 'That took too long'],
    ['email-unverified', 'Google has not confirmed the email'],
    ['account-disabled', 'This account is not available'],
    ['not-configured', 'not available right now'],
    ['failed', 'could not log you in with Google'],
    ['nonsense', null],
  ])('says %s above the log-in form', async (outcome, words) => {
    window.history.replaceState(null, '', `/account?social=${outcome}`);
    renderLive();
    await logInPage();
    await settle();
    if (words === null) expect(screen.queryByRole('alert')).toBeNull();
    else expect(screen.getByRole('alert').textContent).toContain(words);
    // The outcome leaves the address: a reload does not repeat it.
    expect(window.location.search).toBe('');
  });

  it.each([
    ['cancelled', 'Google sign-in was cancelled'],
    ['failed', 'could not log you in with Google'],
  ])(
    '%s: a guest is back on the page they pressed it on, which says so',
    async (outcome, words) => {
      answers['GET identity/customer/social/providers'] = GOOGLE;
      window.history.replaceState(null, '', '/checkout');
      renderLive();
      await logInPage();
      fireEvent.click(await within(main()).findByRole('button', { name: 'Continue with Google' }));
      cleanup();
      window.history.replaceState(null, '', `/account?social=${outcome}&via=google`);
      renderLive();
      await logInPage();
      // The way back is read in an effect, which can run after the heading is on the page.
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/checkout'));
      // Said once, on the page they are back on.
      expect(screen.queryByRole('alert')).toBeNull();
      cleanup();
      path.now = '/checkout';
      const note = () =>
        render(
          <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
            <SocialReturnNote />
          </NextIntlClientProvider>,
        );
      note();
      expect(screen.getByRole('alert').textContent).toContain(words);
      cleanup();
      note();
      expect(screen.queryByRole('alert')).toBeNull();
    },
  );

  it('link-required: log in with a code first, then connect Google to the account', async () => {
    window.history.replaceState(null, '', '/account?social=link-required');
    renderLive();
    await logInPage();
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('You already have an account');
    fireEvent.change(within(main()).getByLabelText('Email'), {
      target: { value: 'jo.citizen@example.com' },
    });
    fireEvent.click(within(main()).getByRole('button', { name: 'Continue' }));
    const code = await screen.findByRole('group', { name: '6-digit code' });
    fireEvent.change(within(code).getAllByRole('textbox')[0]!, { target: { value: '123456' } });
    await screen.findByText('the account');
    const connect = await screen.findByRole('button', { name: 'Connect Google' });
    fireEvent.click(connect);
    expect(assign).toHaveBeenCalledWith('/api/identity/customer/social/google/start?intent=link');
  });

  it('"Not now" drops the waiting connect', async () => {
    window.sessionStorage.setItem('mp.social-link', `google:${Date.now()}`);
    signedIn = true;
    renderLive();
    await screen.findByText('the account');
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('button', { name: 'Connect Google' })).toBeNull();
    expect(window.sessionStorage.getItem('mp.social-link')).toBeNull();
  });

  it.each([
    ['linked', 'Google is now connected'],
    ['email-mismatch', 'uses a different email'],
    ['already-linked', 'already connected'],
  ])('signed in: says %s above the account page', async (outcome, words) => {
    signedIn = true;
    window.history.replaceState(null, '', `/account?social=${outcome}`);
    renderLive();
    await screen.findByText('the account');
    await settle();
    expect(main().textContent).toContain(words);
    expect(screen.queryByRole('button', { name: 'Connect Google' })).toBeNull();
  });
});

describe('Continue with Facebook', () => {
  it('shows under Google once an admin switched it on, and leaves for its own start', async () => {
    answers['GET identity/customer/social/providers'] = {
      status: 200,
      body: { providers: ['google', 'facebook'] },
    };
    renderLive();
    await logInPage();
    const buttons = await within(main()).findAllByRole('button', { name: /Continue with/ });
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Continue with Google',
      'Continue with Facebook',
    ]);
    fireEvent.click(buttons[1]!);
    expect(assign).toHaveBeenCalledWith(
      '/api/identity/customer/social/facebook/start?intent=sign-in',
    );
  });

  it('email-needed: confirm an email first, then connect Facebook to the account', async () => {
    // Facebook adds #_=_ to the address it sends the browser back to.
    window.history.replaceState(null, '', '/account?social=email-needed&via=facebook#_=_');
    renderLive();
    await logInPage();
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('Facebook does not give us your email');
    expect(window.location.search + window.location.hash).toBe('');
    fireEvent.change(within(main()).getByLabelText('Email'), {
      target: { value: 'jo.citizen@example.com' },
    });
    fireEvent.click(within(main()).getByRole('button', { name: 'Continue' }));
    const code = await screen.findByRole('group', { name: '6-digit code' });
    fireEvent.change(within(code).getAllByRole('textbox')[0]!, { target: { value: '123456' } });
    await screen.findByText('the account');
    fireEvent.click(await screen.findByRole('button', { name: 'Connect Facebook' }));
    expect(assign).toHaveBeenCalledWith('/api/identity/customer/social/facebook/start?intent=link');
  });

  it.each([
    ['linked', 'Facebook is now connected'],
    ['session-old', 'we need a recent log-in'],
    ['not-configured', 'Facebook cannot be connected right now'],
    ['already-linked', 'That Facebook account is connected to another'],
  ])('signed in: says %s in its own name', async (outcome, words) => {
    signedIn = true;
    window.history.replaceState(null, '', `/account?social=${outcome}&via=facebook`);
    renderLive();
    await screen.findByText('the account');
    await settle();
    expect(main().textContent).toContain(words);
    expect(screen.queryByRole('button', { name: /Connect/ })).toBeNull();
  });

  it.each([
    ['cancelled', 'Facebook was not connected'],
    ['expired', 'That took too long'],
    ['failed', 'We could not connect Facebook'],
  ])('a connect that ended as %s can be tried again', async (outcome, words) => {
    signedIn = true;
    window.sessionStorage.setItem('mp.social-link', `facebook:${Date.now()}`);
    window.history.replaceState(null, '', `/account?social=${outcome}&via=facebook`);
    renderLive();
    await screen.findByText('the account');
    expect((await screen.findByRole('alert')).textContent).toContain(words);
    fireEvent.click(screen.getByRole('button', { name: 'Connect Facebook' }));
    expect(assign).toHaveBeenCalledWith('/api/identity/customer/social/facebook/start?intent=link');
  });

  it('reads an unknown provider in the address as Google', async () => {
    window.history.replaceState(null, '', '/account?social=cancelled&via=myspace');
    renderLive();
    await logInPage();
    await settle();
    expect(screen.getByRole('alert').textContent).toContain('Google sign-in was cancelled');
  });
});
