// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { AccountAddresses } from '../src/account/addresses.tsx';
import { ConfirmEmail } from '../src/account/confirm-email.tsx';
import { ConfirmEmailChange } from '../src/account/confirm-email-change.tsx';
import { ResetPassword } from '../src/account/reset-password.tsx';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { forgetPasswordRules } from '../src/account/password-rules.ts';
import { AccountLists } from '../src/account/lists.tsx';
import { AccountSettings } from '../src/account/settings.tsx';
import { Header } from '../src/shell/header.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { keepInvite, readInvite } from '../src/invite/invite-cookie.ts';
import { loadAccount } from '../src/storefront/source.ts';
import type { AccountSource, DeliveryAreaAnswer } from '../src/storefront/types.ts';

const replaced = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  usePathname: () => '/account',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: replaced, refresh: () => undefined }),
}));

// These tests cover the password log-in and Create account forms (the code sign-in, which leads
// by default, has its own spec: email-code-sign-in.spec.tsx).
vi.mock('../src/storefront/features.ts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  EMAIL_CODE_SIGN_IN_SHOWN: false,
}));

/** What the postcode check answers; a postcode not listed is a failed read. */
let areas: Record<string, DeliveryAreaAnswer>;
vi.mock('../src/checkout/actions.ts', () => {
  const ask = (postcode: string) => Promise.resolve(areas[postcode] ?? { kind: 'failed' });
  return {
    deliveryAreaFor: vi.fn(ask),
    deliveryAreasFor: vi.fn((list: string[]) => Promise.all(list.map(ask))),
  };
});

interface Call {
  readonly method: string;
  readonly path: string;
  readonly headers: Record<string, string>;
  readonly body: unknown;
}
type Answer = { status: number; body?: unknown };

/** The API as the relay shows it: one answer per `METHOD path`, every call recorded. */
let answers: Record<string, Answer | (() => Answer)>;
let calls: Call[];
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const method = init?.method ?? 'GET';
  const path = url.replace(/^\/api\//, '');
  calls.push({
    method,
    path,
    headers: (init?.headers ?? {}) as Record<string, string>,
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

const address = (id: string, first: string, isDefault: boolean) => ({
  id,
  recipientFirstName: first,
  recipientLastName: 'Citizen',
  phone: '0400000000',
  line1: `${id} Example Street`,
  line2: null,
  suburb: 'Kedron',
  region: 'QLD',
  postcode: '4031',
  countryCode: 'AU',
  deliveryNotes: null,
  isDefault,
  createdAt: '2026-10-20T00:00:00Z',
  updatedAt: '2026-10-20T00:00:00Z',
});
const ONE = '11111111-1111-4111-8111-111111111111';
const TWO = '22222222-2222-4222-8222-222222222222';

const session = (extra: object = {}) => ({
  status: 200,
  body: {
    accountId: 'a1',
    email: 'jo.citizen@example.com',
    displayName: 'Jo Citizen',
    appearance: null,
    csrfToken: 'csrf-1',
    ...extra,
  },
});
const book = (...list: object[]) => ({ status: 200, body: { addresses: list, limit: 10 } });

beforeEach(() => {
  calls = [];
  answers = {};
  areas = {};
  forgetCsrfToken();
  forgetPasswordRules();
  fetchMock.mockClear();
  replaced.mockClear();
  window.localStorage.clear();
  vi.stubGlobal('fetch', fetchMock);
  delete document.documentElement.dataset.palette;
  delete document.documentElement.dataset.textSize;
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

/** The account as `loadAccount` gives it with the API on. */
const apiArea = (name: string | null): Partial<AccountSource> => ({
  areaCheck: 'api',
  serviceArea: { name, regionCode: null, postcodes: [] },
});

function renderLive(
  children: ReactNode,
  live = true,
  passwordSet?: boolean,
  extra: Partial<AccountSource> = {},
) {
  const source = {
    ...sample,
    live,
    ...extra,
    ...(passwordSet === undefined ? {} : { passwordSet }),
  };
  const tree = (content: ReactNode) => (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialCustomer={live ? null : sample.customer}>
        <Header delivery={{ label: 'Kedron 4031' }} />
        <main>
          <AccountArea source={source}>{content}</AccountArea>
        </main>
      </StoreProvider>
    </NextIntlClientProvider>
  );
  const view = render(tree(children));
  return { ...view, show: (content: ReactNode) => view.rerender(tree(content)) };
}

const main = () => screen.getByRole('main');
const type = (label: string, text: string) =>
  fireEvent.change(within(main()).getByLabelText(label), { target: { value: text } });
const called = (method: string, path: string) =>
  calls.filter((c) => c.method === method && c.path === path);

function signedIn(extra: Record<string, Answer | (() => Answer)> = {}) {
  answers = {
    'GET identity/customer/session': session(),
    'GET customers/me/addresses': book(address(ONE, 'Jo', true)),
    ...extra,
  };
}

describe('sample mode', () => {
  it('makes no request at all', async () => {
    renderLive(<AccountAddresses />, false);
    fireEvent.click(within(main()).getByRole('button', { name: 'Make Sam Nguyen the default' }));
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log out' }));
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('what the sample account never shows live', () => {
  it('offers no data download, only the support address to ask for a copy', async () => {
    signedIn();
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    const hint = await within(main()).findByText(/To ask for a copy of your data/);
    expect(within(hint).getByRole('link').getAttribute('href')).toBe(
      'mailto:support@mondapac.com.au',
    );
    expect(within(main()).queryByRole('button', { name: /download/i })).toBeNull();
  });

  it('shows no sample list and no create button on the lists page', async () => {
    signedIn();
    renderLive(<AccountLists />);
    expect(await within(main()).findByText(/Named lists are not available yet/)).toBeTruthy();
    expect(within(main()).queryByRole('button', { name: 'Create a list' })).toBeNull();
  });
});

describe('the marketing email choice', () => {
  const PATH = 'customers/me/email-preferences';
  const kept = (marketing: boolean) => ({ status: 200, body: { marketing, changedAt: null } });
  const offers = () => within(main()).findByRole('switch', { name: 'Offers and news' });

  it('shows what the account holds, and only the choice the API has', async () => {
    signedIn({ [`GET ${PATH}`]: kept(true) });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    expect(await offers()).toHaveProperty('checked', true);
    expect(
      within(main())
        .getAllByRole('switch')
        .map((s) => s.getAttribute('aria-label')),
    ).toEqual(['Order updates', 'Offers and news']);
  });

  it('saves a change with the session token and says so', async () => {
    signedIn({ [`GET ${PATH}`]: kept(false), [`PUT ${PATH}`]: kept(true) });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    fireEvent.click(await offers());
    expect(await within(main()).findByText('Saved')).toBeTruthy();
    expect(await offers()).toHaveProperty('checked', true);
    const [put] = called('PUT', PATH);
    expect(put?.body).toEqual({ marketing: true, source: 'account' });
    expect(put?.headers['x-csrf-token']).toBe('csrf-1');
  });

  it('puts the switch back and says so when the save fails', async () => {
    signedIn({ [`GET ${PATH}`]: kept(true), [`PUT ${PATH}`]: { status: 503 } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    fireEvent.click(await offers());
    expect((await within(main()).findByRole('alert')).textContent).toBe(
      'We could not save your changes. Try again in a moment.',
    );
    expect(await offers()).toHaveProperty('checked', true);
  });

  it('shows no switch when the choice cannot be read', async () => {
    signedIn({ [`GET ${PATH}`]: { status: 503 } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    expect(await within(main()).findByText(/could not load your email choices/)).toBeTruthy();
    expect(within(main()).queryByRole('alert')).toBeNull();
    expect(within(main()).queryByRole('switch', { name: 'Offers and news' })).toBeNull();
  });
});

describe('the marketing email choice per kind', () => {
  const PATH = 'customers/me/email-preferences';
  const NONE = { offers: false, news: false, 'cart-reminders': false, 'review-requests': false };
  const kept = (kinds: Partial<typeof NONE>) => ({
    status: 200,
    body: {
      marketing: Object.values(kinds).includes(true),
      kinds: { ...NONE, ...kinds },
      changedAt: null,
    },
  });
  const toggle = (name: string) => within(main()).findByRole('switch', { name });

  it('shows a switch per kind, each as the account holds it', async () => {
    signedIn({ [`GET ${PATH}`]: kept({ news: true }) });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await toggle('News');
    expect(
      within(main())
        .getAllByRole<HTMLInputElement>('switch')
        .map((s) => [s.getAttribute('aria-label'), s.checked]),
    ).toEqual([
      ['Order updates', true],
      ['Offers and coupons', false],
      ['News', true],
      ['Cart reminders', false],
      ['Review invitations', false],
    ]);
  });

  it('saves only the kind that changed, with the version of the words', async () => {
    signedIn({
      [`GET ${PATH}`]: kept({ news: true }),
      [`PUT ${PATH}`]: kept({ news: true, offers: true }),
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    fireEvent.click(await toggle('Offers and coupons'));
    expect(await within(main()).findByText('Saved')).toBeTruthy();
    expect(called('PUT', PATH)[0]?.body).toEqual({
      kinds: { offers: true },
      wording: 'kinds-1',
      source: 'account',
    });
    expect(await toggle('Offers and coupons')).toHaveProperty('checked', true);
    expect(await toggle('News')).toHaveProperty('checked', true);
  });

  it('turns every kind off with one button', async () => {
    signedIn({ [`GET ${PATH}`]: kept({ news: true, offers: true }), [`PUT ${PATH}`]: kept({}) });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await toggle('News');
    fireEvent.click(within(main()).getByRole('button', { name: 'Turn off all marketing emails' }));
    expect(await within(main()).findByText('Saved')).toBeTruthy();
    expect(called('PUT', PATH)[0]?.body).toEqual({ marketing: false, source: 'account' });
    expect(await toggle('News')).toHaveProperty('checked', false);
    // Nothing is left to turn off: the button says so and saves nothing.
    const none = within(main()).getByRole('button', { name: 'Turn off all marketing emails' });
    expect(none.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(none);
    expect(called('PUT', PATH)).toHaveLength(1);
  });

  it('puts a switch back when the save fails', async () => {
    signedIn({ [`GET ${PATH}`]: kept({ news: true }), [`PUT ${PATH}`]: { status: 503 } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    fireEvent.click(await toggle('News'));
    expect(await within(main()).findByRole('alert')).toBeTruthy();
    expect(await toggle('News')).toHaveProperty('checked', true);
  });
});

describe('session', () => {
  it('reads the session on first load, signs the buyer in and applies the account look', async () => {
    signedIn({
      'GET identity/customer/session': session({ appearance: { palette: 'A', textSize: 'large' } }),
    });
    renderLive(<p>Account page</p>);
    expect(await screen.findByText('Account page')).toBeTruthy();
    expect(document.documentElement.dataset.palette).toBe('A');
    expect(document.documentElement.dataset.textSize).toBe('large');
  });

  it('a 401 means signed out: the log-in page shows', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
    };
    renderLive(<p>Account page</p>);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(document.documentElement.dataset.palette).toBeUndefined();
  });

  it('falls back to the email name when the account has no display name', async () => {
    signedIn({ 'GET identity/customer/session': session({ displayName: null }) });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    expect((await screen.findByLabelText<HTMLInputElement>('Full name')).value).toBe('jo.citizen');
  });
});

describe('sign in', () => {
  const signedOut = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
  };
  const submit = async (password = 'a-long-password') => {
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    type('Email', 'jo.citizen@example.com');
    type('Password', password);
    fireEvent.click(
      within(main())
        .getAllByRole('button', { name: 'Log in' })
        .find((b) => b.getAttribute('type') === 'submit')!,
    );
  };

  it('signs in, reads the session and the address book, and shows the account', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/sign-in': {
        status: 200,
        body: { code: 'signed-in', csrfToken: 'c' },
      },
    };
    renderLive(<p>Account page</p>);
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    signedIn({
      'POST identity/customer/sign-in': {
        status: 200,
        body: { code: 'signed-in', csrfToken: 'c' },
      },
    });
    await submit();
    expect(await screen.findByText('Account page')).toBeTruthy();
    expect(called('POST', 'identity/customer/sign-in')[0]?.body).toEqual({
      email: 'jo.citizen@example.com',
      password: 'a-long-password',
    });
    expect(
      within(screen.getByRole('banner')).getByRole('button', { name: 'Log out' }),
    ).toBeTruthy();
  });

  it.each([
    [401, 'credentials.invalid', 'The email or password is not right'],
    [403, 'account.disabled', 'This account is not available'],
    [429, 'request.throttled', 'Too many attempts'],
  ])('%i %s shows its message and stays signed out', async (status, code, message) => {
    answers = { ...signedOut, 'POST identity/customer/sign-in': { status, body: { code } } };
    renderLive(<p>Account page</p>);
    await submit();
    expect((await within(main()).findByRole('alert')).textContent).toContain(message);
    expect(screen.queryByText('Account page')).toBeNull();
  });
});

describe('sign in with an unconfirmed email', () => {
  it('shows Check your email, and Send it again asks for a new link for that address', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
      'POST identity/customer/sign-in': {
        status: 403,
        body: { code: 'email-verification-required' },
      },
      'POST identity/customer/verification-email': {
        status: 202,
        body: { code: 'verification-resend.accepted' },
      },
    };
    renderLive(<p>Account page</p>);
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    type('Email', ' jo.citizen@example.com ');
    type('Password', 'a-long-password');
    fireEvent.click(
      within(main())
        .getAllByRole('button', { name: 'Log in' })
        .find((b) => b.getAttribute('type') === 'submit')!,
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Send it again' }));
    expect(await within(main()).findByText(/a new link is on its way/)).toBeTruthy();
    const resend = called('POST', 'identity/customer/verification-email')[0];
    expect(resend?.body).toEqual({ email: 'jo.citizen@example.com' });
    // Made without a session: no token is asked for or sent.
    expect(resend?.headers['x-csrf-token']).toBeUndefined();
    expect(screen.queryByText('Account page')).toBeNull();
  });
});

describe('create account', () => {
  const signedOut = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
    'GET identity/customer/password-rules': {
      status: 200,
      body: { minLength: 16, maxLength: 100 },
    },
  };
  const openCreate = async () => {
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    fireEvent.click(within(main()).getByRole('button', { name: 'Create account' }));
  };
  const submit = () =>
    fireEvent.click(
      within(main())
        .getAllByRole('button', { name: 'Create account' })
        .find((b) => b.getAttribute('type') === 'submit')!,
    );

  it("shows the Market's rule from the API, sends email and password only, then Check your email", async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/sign-up': { status: 202, body: { code: 'sign-up.accepted' } },
    };
    renderLive(<p>Account page</p>);
    await openCreate();
    // A Market with another rule than AU's: the form shows the API's numbers, never a constant.
    expect(await within(main()).findByText(/^16 to 100 characters\./)).toBeTruthy();
    expect(within(main()).getByLabelText('Password').getAttribute('minlength')).toBe('16');
    expect(within(main()).queryByLabelText('Full name')).toBeNull();
    type('Email', 'new.buyer@example.com');
    type('Password', 'correct horse battery staple');
    submit();
    expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toBeTruthy();
    expect(within(main()).getByText(/If new\.buyer@example\.com can be used/)).toBeTruthy();
    const sent = called('POST', 'identity/customer/sign-up')[0];
    expect(sent?.body).toEqual({
      email: 'new.buyer@example.com',
      password: 'correct horse battery staple',
    });
    expect(sent?.headers['x-csrf-token']).toBeUndefined();
    expect(screen.queryByText('Account page')).toBeNull();
  });

  it('shows no number until the API answers the rule, and still signs up', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
      'GET identity/customer/password-rules': { status: 503, body: { code: 'access.unavailable' } },
      'POST identity/customer/sign-up': { status: 202, body: { code: 'sign-up.accepted' } },
    };
    renderLive(<p>Account page</p>);
    await openCreate();
    await waitFor(() => expect(called('GET', 'identity/customer/password-rules')).toHaveLength(1));
    expect(within(main()).queryByText(/characters\./)).toBeNull();
    expect(within(main()).getByLabelText('Password').getAttribute('minlength')).toBeNull();
    type('Email', 'new.buyer@example.com');
    type('Password', 'correct horse battery staple');
    submit();
    expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toBeTruthy();
  });

  it.each([
    [
      { code: 'password.rejected', details: { rule: 'length' } },
      'Password',
      'Use 16 to 100 characters.',
    ],
    [
      { code: 'password.rejected', details: { rule: 'common' } },
      'Password',
      'This password is too common',
    ],
    [
      { code: 'password.rejected', details: { rule: 'contains-identity' } },
      'Password',
      'Do not use your email address',
    ],
    [
      { code: 'validation.failed', details: { fields: [{ path: 'email', code: 'format' }] } },
      'Email',
      'Enter an email address like',
    ],
  ])('a 400 %j shows its message on the %s field', async (body, field, message) => {
    answers = {
      ...signedOut,
      'POST identity/customer/sign-up': { status: 400, body: { statusCode: 400, ...body } },
    };
    renderLive(<p>Account page</p>);
    await openCreate();
    await within(main()).findByText(/^16 to 100 characters\./);
    type('Email', 'new.buyer@example.com');
    type('Password', 'correct horse battery staple');
    submit();
    await waitFor(() =>
      expect(within(main()).getByLabelText(field).getAttribute('aria-describedby') ?? '').not.toBe(
        '',
      ),
    );
    expect(await within(main()).findByText(new RegExp(message))).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Check your email' })).toBeNull();
  });

  it.each([
    [429, 'request.throttled', 'Too many attempts'],
    [503, 'request.busy', 'We could not create your account'],
  ])('%i %s shows its note', async (status, code, message) => {
    answers = { ...signedOut, 'POST identity/customer/sign-up': { status, body: { code } } };
    renderLive(<p>Account page</p>);
    await openCreate();
    type('Email', 'new.buyer@example.com');
    type('Password', 'correct horse battery staple');
    submit();
    expect((await within(main()).findByRole('alert')).textContent).toContain(message);
  });
});

describe('confirm email (the mailed link)', () => {
  const TOKEN = 'ml1_secret-token';
  function renderConfirm() {
    window.history.replaceState(null, '', `/account/confirm-email#${TOKEN}`);
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialCustomer={null}>
          <Header delivery={{ label: 'Kedron 4031' }} />
          <main>
            <ConfirmEmail />
          </main>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  }
  const confirm = (password: string) => {
    type('Password', password);
    fireEvent.click(within(main()).getByRole('button', { name: 'Confirm email' }));
  };

  it('takes the token from the fragment, removes it from the address, confirms and signs in', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
      'POST identity/customer/confirm-email': () => {
        // From now on the session exists.
        answers['GET identity/customer/session'] = session();
        answers['GET customers/me/addresses'] = book();
        return { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-9' } };
      },
    };
    renderConfirm();
    await screen.findByRole('heading', { level: 1, name: 'Confirm your email' });
    expect(window.location.hash).toBe('');
    confirm('correct horse battery staple');
    expect(await screen.findByRole('heading', { level: 1, name: 'Email confirmed' })).toBeTruthy();
    const sent = called('POST', 'identity/customer/confirm-email')[0];
    expect(sent?.body).toEqual({ token: TOKEN, password: 'correct horse battery staple' });
    expect(sent?.headers['x-csrf-token']).toBeUndefined();
    expect(
      await within(screen.getByRole('banner')).findByRole('button', { name: 'Log out' }),
    ).toBeTruthy();
  });

  describe('goes back to the page the account was created on', () => {
    const KEY = 'mp.sign-up-return';
    const HOUR = 60 * 60 * 1000;
    const accepted = () => {
      answers = {
        'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
        'POST identity/customer/sign-up': { status: 202, body: { code: 'sign-up.accepted' } },
        'POST identity/customer/confirm-email': () => {
          answers['GET identity/customer/session'] = session();
          answers['GET customers/me/addresses'] = book();
          return { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-9' } };
        },
      };
    };
    const confirmed = async () => {
      renderConfirm();
      await screen.findByRole('heading', { level: 1, name: 'Confirm your email' });
      confirm('correct horse battery staple');
      await screen.findByRole('heading', { level: 1, name: 'Email confirmed' });
    };

    it('from Create account to the mailed link in a new tab, once', async () => {
      accepted();
      window.history.replaceState(null, '', '/p/dates?size=1kg');
      renderLive(<p>Account page</p>);
      await screen.findByRole('heading', { level: 1, name: 'Log in' });
      fireEvent.click(within(main()).getByRole('button', { name: 'Create account' }));
      type('Email', 'new.buyer@example.com');
      type('Password', 'correct horse battery staple');
      fireEvent.click(
        within(main())
          .getAllByRole('button', { name: 'Create account' })
          .find((b) => b.getAttribute('type') === 'submit')!,
      );
      await screen.findByRole('heading', { level: 1, name: 'Check your email' });
      cleanup();
      // A new tab shares the browser's local storage, not the first tab's session storage.
      window.sessionStorage.clear();
      await confirmed();
      expect(replaced.mock.calls).toEqual([['/p/dates?size=1kg']]);
      expect(window.localStorage.getItem(KEY)).toBeNull();
    });

    it('goes to the home page in a browser that did not create the account', async () => {
      accepted();
      await confirmed();
      expect(replaced.mock.calls).toEqual([['/']]);
    });

    it.each([
      ['another site', '//evil.example', 0],
      ['another site with a backslash', '/\\evil.example', 0],
      ['another site behind a tab', '/\t/evil.example', 0],
      ['another site behind a line break', '/\n/evil.example', 0],
      ['a page kept too long ago', '/p/dates', 49 * HOUR],
      ['a page kept in the future', '/p/dates', -HOUR],
    ])('ignores %s and goes to the home page', async (_name, path, age) => {
      accepted();
      window.localStorage.setItem(KEY, JSON.stringify({ path, at: Date.now() - age }));
      await confirmed();
      expect(replaced.mock.calls).toEqual([['/']]);
    });

    /** Logs in with an unconfirmed email on the page `at`, which leads to Check your email. */
    const logInUnconfirmed = async (at: string) => {
      accepted();
      answers['POST identity/customer/sign-in'] = {
        status: 403,
        body: { code: 'email-verification-required' },
      };
      window.history.replaceState(null, '', at);
      renderLive(<p>Account page</p>);
      await screen.findByRole('heading', { level: 1, name: 'Log in' });
      type('Email', 'new.buyer@example.com');
      type('Password', 'correct horse battery staple');
      fireEvent.click(
        within(main())
          .getAllByRole('button', { name: 'Log in' })
          .find((b) => b.getAttribute('type') === 'submit')!,
      );
      await screen.findByRole('heading', { level: 1, name: 'Check your email' });
      cleanup();
    };

    it('a log-in with an unconfirmed email keeps the page it was tried on', async () => {
      window.localStorage.setItem(KEY, JSON.stringify({ path: '/p/dates', at: Date.now() }));
      await logInUnconfirmed('/cart');
      await confirmed();
      expect(replaced.mock.calls).toEqual([['/cart']]);
    });

    it('a mailed-link page is never kept: the earlier page stays', async () => {
      window.localStorage.setItem(KEY, JSON.stringify({ path: '/p/dates', at: Date.now() }));
      await logInUnconfirmed('/account/confirm-email');
      await confirmed();
      expect(replaced.mock.calls).toEqual([['/p/dates']]);
    });

    it('goes to the home page when the browser blocks storage', async () => {
      const blocked = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
        throw new DOMException('blocked', 'SecurityError');
      });
      try {
        await logInUnconfirmed('/cart');
        await confirmed();
        expect(replaced.mock.calls).toEqual([['/']]);
      } finally {
        blocked.mockRestore();
      }
    });
  });

  it('a wrong password says so and keeps the form', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
      'POST identity/customer/confirm-email': {
        status: 401,
        body: { code: 'credentials.invalid' },
      },
    };
    renderConfirm();
    await screen.findByRole('heading', { level: 1, name: 'Confirm your email' });
    confirm('not my password at all');
    expect((await within(main()).findByRole('alert')).textContent).toContain(
      'That password is not right',
    );
    expect(within(main()).getByRole('button', { name: 'Confirm email' })).toBeTruthy();
  });

  it('a link that cannot be used offers a new one for any address', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
      'POST identity/customer/confirm-email': { status: 400, body: { code: 'link.rejected' } },
      'POST identity/customer/verification-email': {
        status: 202,
        body: { code: 'verification-resend.accepted' },
      },
    };
    renderConfirm();
    await screen.findByRole('heading', { level: 1, name: 'Confirm your email' });
    confirm('correct horse battery staple');
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link cannot be used' }),
    ).toBeTruthy();
    type('Email', 'jo.citizen@example.com');
    fireEvent.click(within(main()).getByRole('button', { name: 'Send a new link' }));
    expect(await within(main()).findByText(/a new link is on its way/)).toBeTruthy();
    expect(called('POST', 'identity/customer/verification-email')[0]?.body).toEqual({
      email: 'jo.citizen@example.com',
    });
  });

  it('a page opened without a token says the link cannot be used', async () => {
    answers = {
      'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
    };
    window.history.replaceState(null, '', '/account/confirm-email');
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialCustomer={null}>
          <main>
            <ConfirmEmail />
          </main>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link cannot be used' }),
    ).toBeTruthy();
    expect(called('POST', 'identity/customer/confirm-email')).toHaveLength(0);
  });
});

describe('forgot password', () => {
  const signedOut = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
  };
  const ask = async (email: string) => {
    renderLive(<p>Account page</p>);
    await screen.findByRole('heading', { level: 1, name: 'Log in' });
    fireEvent.click(within(main()).getByRole('button', { name: 'Forgot password?' }));
    await screen.findByRole('heading', { level: 1, name: 'Reset your password' });
    type('Email', email);
    fireEvent.click(within(main()).getByRole('button', { name: 'Send reset link' }));
  };

  it('asks the API for a link without a session and says "sent" only after it answered', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/password-reset-email': {
        status: 202,
        body: { code: 'password-reset.accepted' },
      },
    };
    // The reset call waits until the test lets it answer: no "sent" before that.
    let answer: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const recorded = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url: string, init?: RequestInit) =>
      url === '/api/identity/customer/password-reset-email'
        ? answered.then(() => recorded(url, init))
        : recorded(url, init),
    );
    await ask(' jo.citizen@example.com ');
    expect(await within(main()).findByRole('button', { name: 'Sending…' })).toBeTruthy();
    expect(within(main()).queryByText(/If an account uses that email/)).toBeNull();
    answer();
    expect(await within(main()).findByText(/If an account uses that email/)).toBeTruthy();
    const sent = called('POST', 'identity/customer/password-reset-email')[0];
    expect(sent?.body).toEqual({ email: 'jo.citizen@example.com' });
    // Made without a session: no token is asked for or sent.
    expect(sent?.headers['x-csrf-token']).toBeUndefined();
    // The keyboard is on the message, so a screen reader reads it.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('If an account uses that email'),
    );
    fetchMock.mockImplementation(recorded);
  });

  it('"Send it again" on the sent step asks for a new link for the same address', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/password-reset-email': {
        status: 202,
        body: { code: 'password-reset.accepted' },
      },
    };
    await ask('jo.citizen@example.com');
    await within(main()).findByText(/If an account uses that email and we can send/);
    fireEvent.click(within(main()).getByRole('button', { name: 'Send it again' }));
    expect(await within(main()).findByText(/If we can send another link/)).toBeTruthy();
    const asked = called('POST', 'identity/customer/password-reset-email');
    expect(asked).toHaveLength(2);
    expect(asked[1]?.body).toEqual({ email: 'jo.citizen@example.com' });
  });

  it.each([
    [429, 'request.throttled', 'Too many requests'],
    [503, 'access.unavailable', 'We could not send the email'],
  ])('%i %s says so and keeps the form', async (status, code, message) => {
    answers = {
      ...signedOut,
      'POST identity/customer/password-reset-email': { status, body: { code } },
    };
    await ask('jo.citizen@example.com');
    expect((await within(main()).findByRole('alert')).textContent).toContain(message);
    expect(within(main()).queryByText(/If an account uses that email/)).toBeNull();
    expect(within(main()).getByRole('button', { name: 'Send reset link' })).toBeTruthy();
  });

  it('a refused address is shown on the field', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/password-reset-email': {
        status: 400,
        body: {
          code: 'validation.failed',
          details: { fields: [{ path: 'email', code: 'format' }] },
        },
      },
    };
    // The browser's own check would stop this address; the API's answer is the one shown.
    await ask('jo@localhost');
    expect(
      await within(main()).findByText('Enter an email address like name@example.com.'),
    ).toBeTruthy();
    expect(within(main()).getByLabelText('Email').getAttribute('aria-invalid')).toBe('true');
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() =>
      expect(document.activeElement).toBe(within(main()).getByLabelText('Email')),
    );
    // Typing again takes the error away.
    type('Email', 'jo.citizen@example.com');
    expect(within(main()).getByLabelText('Email').getAttribute('aria-invalid')).toBeNull();
  });
});

describe('reset password (the mailed link)', () => {
  const TOKEN = 'ml1_reset-token';
  const signedOut = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
    'GET identity/customer/password-rules': {
      status: 200,
      body: { minLength: 16, maxLength: 100 },
    },
  };
  function renderReset(fragment: string | null = TOKEN) {
    window.history.replaceState(
      null,
      '',
      fragment === null ? '/account/reset-password' : `/account/reset-password#${fragment}`,
    );
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialCustomer={null}>
          <Header delivery={{ label: 'Kedron 4031' }} />
          <main>
            <ResetPassword />
          </main>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  }
  const save = (password: string) => {
    type('New password', password);
    fireEvent.click(within(main()).getByRole('button', { name: 'Save new password' }));
  };

  it('takes the token from the fragment, removes it from the address, saves and leads to Log in', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/reset-password': {
        status: 200,
        body: { code: 'password-changed' },
      },
    };
    renderReset();
    await screen.findByRole('heading', { level: 1, name: 'Choose a new password' });
    expect(window.location.hash).toBe('');
    expect(await within(main()).findByText(/^16 to 100 characters\./)).toBeTruthy();
    save('correct horse battery staple');
    const done = await screen.findByRole('heading', { level: 1, name: 'Password changed' });
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(within(main()).getByRole('status').textContent).toContain('logged out on every device');
    expect(within(main()).getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe(
      '/account',
    );
    const sent = called('POST', 'identity/customer/reset-password')[0];
    expect(sent?.body).toEqual({ token: TOKEN, password: 'correct horse battery staple' });
    // Made without a session: no token is asked for or sent.
    expect(sent?.headers['x-csrf-token']).toBeUndefined();
  });

  it.each([
    ['signed in to the reset account', 401, false],
    ['signed in to another account', 200, true],
  ])('a tab %s shows the right state after the reset', async (_, after, stillIn) => {
    answers = {
      ...signedOut,
      'GET identity/customer/session': session(),
      'GET customers/me/addresses': book(),
      'POST identity/customer/reset-password': () => {
        if (after === 401)
          answers['GET identity/customer/session'] = {
            status: 401,
            body: { code: 'session.invalid' },
          };
        return { status: 200, body: { code: 'password-changed' } };
      },
    };
    renderReset();
    const banner = () => within(screen.getByRole('banner'));
    expect(await banner().findByRole('button', { name: 'Log out' })).toBeTruthy();
    await within(main()).findByText(/^16 to 100 characters\./);
    const reads = called('GET', 'identity/customer/session').length;
    save('correct horse battery staple');
    await screen.findByRole('heading', { level: 1, name: 'Password changed' });
    await waitFor(() =>
      expect(called('GET', 'identity/customer/session').length).toBeGreaterThan(reads),
    );
    if (stillIn) {
      expect(banner().getByRole('button', { name: 'Log out' })).toBeTruthy();
    } else {
      await waitFor(() => expect(banner().queryByRole('button', { name: 'Log out' })).toBeNull());
    }
  });

  it('a password shorter than the rule is refused before any call', async () => {
    answers = { ...signedOut };
    renderReset();
    await within(main()).findByText(/^16 to 100 characters\./);
    save('too short');
    expect(await within(main()).findByText('Use 16 to 100 characters.')).toBeTruthy();
    expect(called('POST', 'identity/customer/reset-password')).toHaveLength(0);
  });

  it.each([
    ['common', 'This password is too common'],
    ['contains-identity', 'Do not use your email address'],
  ])('a password the API refuses (%s) is shown on the field', async (rule, message) => {
    answers = {
      ...signedOut,
      'POST identity/customer/reset-password': {
        status: 400,
        body: { code: 'password.rejected', details: { rule } },
      },
    };
    renderReset();
    await within(main()).findByText(/^16 to 100 characters\./);
    save('correct horse battery staple');
    expect(await within(main()).findByText(new RegExp(message))).toBeTruthy();
    expect(within(main()).getByRole('button', { name: 'Save new password' })).toBeTruthy();
  });

  it('too many attempts says so and keeps the form', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/reset-password': {
        status: 429,
        body: { code: 'request.throttled', details: { retryAfterSeconds: 60 } },
      },
    };
    renderReset();
    await within(main()).findByText(/^16 to 100 characters\./);
    save('correct horse battery staple');
    expect((await within(main()).findByRole('alert')).textContent).toContain('Too many attempts');
  });

  it('a link that cannot be used offers a new one for any address, with one answer', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/reset-password': { status: 400, body: { code: 'link.rejected' } },
      'POST identity/customer/password-reset-email': {
        status: 202,
        body: { code: 'password-reset.accepted' },
      },
    };
    renderReset();
    await within(main()).findByText(/^16 to 100 characters\./);
    save('correct horse battery staple');
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'This link cannot be used',
    });
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(heading));
    type('Email', 'jo.citizen@example.com');
    fireEvent.click(within(main()).getByRole('button', { name: 'Send a new link' }));
    expect(await within(main()).findByText(/If an account uses that email/)).toBeTruthy();
    expect(called('POST', 'identity/customer/password-reset-email')[0]?.body).toEqual({
      email: 'jo.citizen@example.com',
    });
  });

  it('a page opened without a token says the link cannot be used', async () => {
    answers = { ...signedOut };
    renderReset(null);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link cannot be used' }),
    ).toBeTruthy();
    expect(called('POST', 'identity/customer/reset-password')).toHaveLength(0);
  });
});

describe('confirm a new email (the link support asked for)', () => {
  const TOKEN = 'ml1_change-token';
  const signedOut = {
    'GET identity/customer/session': { status: 401, body: { code: 'access.unauthenticated' } },
  };
  function renderChange(fragment: string | null = TOKEN) {
    window.history.replaceState(
      null,
      '',
      fragment === null
        ? '/account/confirm-email-change'
        : `/account/confirm-email-change#${fragment}`,
    );
    return render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialCustomer={null}>
          <Header delivery={{ label: 'Kedron 4031' }} />
          <main>
            <ConfirmEmailChange />
          </main>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
  }
  const confirm = async (password: string) => {
    await screen.findByRole('heading', { level: 1, name: 'Confirm your new email' });
    type('Password', password);
    fireEvent.click(within(main()).getByRole('button', { name: 'Confirm new email' }));
  };

  it('tells someone who did not ask for the change not to enter a password, with the support email', async () => {
    answers = { ...signedOut };
    renderChange();
    await screen.findByRole('heading', { level: 1, name: 'Confirm your new email' });
    expect(within(main()).getByText(/Did not ask for this\? Do not enter a password/)).toBeTruthy();
    expect(
      within(main()).getByRole('link', { name: 'support@mondapac.com.au' }).getAttribute('href'),
    ).toBe('mailto:support@mondapac.com.au');
  });

  it('takes the token from the fragment, removes it, confirms and leads to Log in', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/email-change/confirm': {
        status: 200,
        body: { code: 'email-change.confirmed' },
      },
    };
    renderChange();
    await confirm('correct horse battery staple');
    const done = await screen.findByRole('heading', { level: 1, name: 'Email changed' });
    expect(window.location.hash).toBe('');
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(within(main()).getByRole('status').textContent).toContain('logged out on every device');
    expect(within(main()).getByRole('link', { name: 'Log in' }).getAttribute('href')).toBe(
      '/account',
    );
    const sent = called('POST', 'identity/customer/email-change/confirm')[0];
    expect(sent?.body).toEqual({ token: TOKEN, password: 'correct horse battery staple' });
    // Made without a session: no token is asked for or sent.
    expect(sent?.headers['x-csrf-token']).toBeUndefined();
  });

  it('a wrong password is shown on the field, which gets the keyboard back', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/email-change/confirm': {
        status: 401,
        body: { code: 'credentials.invalid' },
      },
    };
    renderChange();
    await confirm('not my password at all');
    expect(await within(main()).findByText(/That password is not right/)).toBeTruthy();
    const field = within(main()).getByLabelText('Password');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(within(main()).getByRole('button', { name: 'Confirm new email' })).toBeTruthy();
  });

  it.each([
    [429, 'request.throttled', 'Too many attempts'],
    [503, 'request.busy', 'We could not confirm your new email'],
  ])('%i %s says so and keeps the form', async (status, code, message) => {
    answers = {
      ...signedOut,
      'POST identity/customer/email-change/confirm': { status, body: { code } },
    };
    renderChange();
    await confirm('correct horse battery staple');
    expect((await within(main()).findByRole('alert')).textContent).toContain(message);
  });

  it('a link that cannot be used says the email did not change and offers the support email', async () => {
    answers = {
      ...signedOut,
      'POST identity/customer/email-change/confirm': {
        status: 400,
        body: { code: 'link.rejected' },
      },
    };
    renderChange();
    await confirm('correct horse battery staple');
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'This link cannot be used',
    });
    // Focus moves in an effect after the new state is drawn: wait for it.
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(within(main()).getByText(/Your sign-in email has not changed/)).toBeTruthy();
    expect(
      within(main())
        .getByRole('link', { name: 'Email support@mondapac.com.au' })
        .getAttribute('href'),
    ).toBe('mailto:support@mondapac.com.au');
  });

  it('a page opened without a token says the link cannot be used', async () => {
    answers = { ...signedOut };
    renderChange(null);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'This link cannot be used' }),
    ).toBeTruthy();
    expect(called('POST', 'identity/customer/email-change/confirm')).toHaveLength(0);
  });
});

describe('settings', () => {
  it('saves the name with the CSRF token, hides the mobile field and keeps the email read-only', async () => {
    signedIn({ 'PUT identity/customer/profile/display-name': { status: 200 } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    const name = await screen.findByLabelText<HTMLInputElement>('Full name');
    expect(screen.queryByLabelText(/Mobile number/)).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Email').readOnly).toBe(true);
    expect(main().textContent).toContain(
      'Sellers you order from see your first name and last initial.',
    );
    fireEvent.change(name, { target: { value: 'Jo Q Citizen' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Save changes' }));
    expect(await within(main()).findByText('Saved')).toBeTruthy();
    const put = called('PUT', 'identity/customer/profile/display-name')[0];
    expect(put?.body).toEqual({ displayName: 'Jo Q Citizen' });
    expect(put?.headers['x-csrf-token']).toBe('csrf-1');
  });

  it('shows a refused name beside the field', async () => {
    signedIn({
      'PUT identity/customer/profile/display-name': {
        status: 400,
        body: {
          code: 'validation.failed',
          details: { fields: [{ path: 'displayName', code: 'length' }] },
        },
      },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    fireEvent.change(await screen.findByLabelText('Full name'), {
      target: { value: 'x'.repeat(101) },
    });
    fireEvent.click(within(main()).getByRole('button', { name: 'Save changes' }));
    expect(await within(main()).findByText('Use between 1 and 100 characters.')).toBeTruthy();
  });

  it('sends both look values on a change', async () => {
    signedIn({ 'PUT identity/customer/profile/appearance': { status: 200 } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await screen.findByLabelText('Full name');
    fireEvent.click(within(main()).getByRole('button', { name: 'Large' }));
    await waitFor(() =>
      expect(called('PUT', 'identity/customer/profile/appearance')).toHaveLength(1),
    );
    expect(called('PUT', 'identity/customer/profile/appearance')[0]?.body).toEqual({
      palette: 'B',
      textSize: 'large',
    });
  });

  it('keeps the chosen language on the account only when Save is pressed, and null for English', async () => {
    signedIn({ 'PUT identity/customer/profile/language': { status: 200 } });
    renderLive(<AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} />);
    await screen.findByLabelText('Full name');
    const select = within(main()).getByRole('combobox', { name: 'Site language' });
    const save = within(main()).getByRole('button', { name: 'Save language' });
    expect(save).toHaveProperty('disabled', true);

    fireEvent.change(select, { target: { value: 'fa' } });
    expect(called('PUT', 'identity/customer/profile/language')).toHaveLength(0);
    fireEvent.click(save);
    await waitFor(() =>
      expect(called('PUT', 'identity/customer/profile/language')).toHaveLength(1),
    );
    expect(called('PUT', 'identity/customer/profile/language')[0]?.body).toEqual({ locale: 'fa' });
    expect(await within(main()).findByText('Language saved to your account')).toBeTruthy();

    fireEvent.change(select, { target: { value: 'en' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Save language' }));
    await waitFor(() =>
      expect(called('PUT', 'identity/customer/profile/language')).toHaveLength(2),
    );
    expect(called('PUT', 'identity/customer/profile/language')[1]?.body).toEqual({ locale: null });
  });

  it('keeps a language chosen right after the first paint, before the first effects have run', async () => {
    // The card appears when the account has been read. A fast buyer, or a test on a loaded machine,
    // can choose and save while the mount effects still wait: outside act, as in a browser.
    signedIn({ 'PUT identity/customer/profile/language': { status: 200 } });
    const flag = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const before = flag.IS_REACT_ACT_ENVIRONMENT;
    renderLive(<AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} />);
    const find = () => within(document.body).queryByRole('combobox', { name: 'Site language' });
    expect(find()).toBeNull();
    flag.IS_REACT_ACT_ENVIRONMENT = false;
    try {
      // The observer answers in the microtask after the commit, before the passive effects.
      const select = await new Promise<HTMLElement>((resolve, reject) => {
        const watch = new MutationObserver(() => {
          const card = find();
          if (card === null) return;
          clearTimeout(missing);
          watch.disconnect();
          Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(
            card,
            'fa',
          );
          card.dispatchEvent(new Event('change', { bubbles: true }));
          resolve(card);
        });
        // Ends here, not at the test's own limit, so that the flag below is always put back.
        const missing = setTimeout(() => {
          watch.disconnect();
          reject(new Error('The Language card did not appear'));
        }, 3000);
        watch.observe(document.body, { childList: true, subtree: true });
      });
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(select).toHaveProperty('value', 'fa');
      within(main()).getByRole('button', { name: 'Save language' }).click();
      await waitFor(() =>
        expect(
          called('PUT', 'identity/customer/profile/language').map((call) => call.body),
        ).toEqual([{ locale: 'fa' }]),
      );
    } finally {
      flag.IS_REACT_ACT_ENVIRONMENT = before;
    }
  });

  it('starts at a language picked in the header before signing in, and saves it or English', async () => {
    signedIn({ 'PUT identity/customer/profile/language': { status: 200 } });
    renderLive(
      <NextIntlClientProvider locale="fa-u-ca-gregory-nu-latn" messages={messages} timeZone="UTC">
        <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} />
      </NextIntlClientProvider>,
    );
    await screen.findByLabelText('Full name');
    const select = within(main()).getByRole<HTMLSelectElement>('combobox', {
      name: 'Site language',
    });
    const save = () =>
      within(main()).getByRole<HTMLButtonElement>('button', { name: 'Save language' });
    expect(select.value).toBe('fa');
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(() => expect(save().disabled).toBe(true));
    fireEvent.change(select, { target: { value: 'en' } });
    fireEvent.click(save());
    await waitFor(() =>
      expect(called('PUT', 'identity/customer/profile/language').map((call) => call.body)).toEqual([
        { locale: 'fa' },
        { locale: null },
      ]),
    );
  });

  it('follows a language chosen in the store header while the page is open', async () => {
    signedIn({});
    const card = (language: string | null) => (
      <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} language={language} />
    );
    const view = renderLive(card(null));
    await screen.findByLabelText('Full name');
    const select = () =>
      within(main()).getByRole<HTMLSelectElement>('combobox', { name: 'Site language' });
    expect(select().value).toBe('en');
    view.show(card('fa'));
    await waitFor(() => expect(select().value).toBe('fa'));
  });

  it('shows a refused save and puts the saved language back in the select', async () => {
    signedIn({
      'PUT identity/customer/profile/language': {
        status: 400,
        body: { code: 'validation.failed' },
      },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} />);
    await screen.findByLabelText('Full name');
    const select = within(main()).getByRole<HTMLSelectElement>('combobox', {
      name: 'Site language',
    });

    fireEvent.change(select, { target: { value: 'fa' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Save language' }));

    const alert = await within(main()).findByRole('alert');
    expect(alert.textContent).toContain('We could not save your language');
    expect(select.value).toBe('en');
  });

  it('shows a turned-off language once, in English with a line in that language, and closes it by saving English', async () => {
    signedIn({ 'PUT identity/customer/profile/language': { status: 200 } });
    renderLive(<AccountSettings palette="B" textSize="auto" languages={['en']} language="ar" />);
    await screen.findByLabelText('Full name');
    const notice = within(main())
      .getByText(/Arabic is no longer available/)
      .closest('[role="status"]');
    expect(notice).toBeTruthy();
    const line = within(notice as HTMLElement).getByText('العربية لم تعد متاحة.');
    expect(line.getAttribute('lang')).toBe('ar');
    expect(line.getAttribute('dir')).toBe('rtl');
    // Only English is published: no select to choose from.
    expect(within(main()).queryByRole('combobox', { name: 'Site language' })).toBeNull();
    fireEvent.click(within(main()).getByRole('button', { name: 'Close this notice' }));
    await waitFor(() =>
      expect(called('PUT', 'identity/customer/profile/language')[0]?.body).toEqual({
        locale: null,
      }),
    );
    await waitFor(() =>
      expect(within(main()).queryByText(/Arabic is no longer available/)).toBeNull(),
    );
  });

  it('keeps the notice when closing it fails, and shows no notice for a published language', async () => {
    signedIn({ 'PUT identity/customer/profile/language': { status: 503, body: {} } });
    const { unmount } = renderLive(
      <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} language="ar" />,
    );
    await screen.findByLabelText('Full name');
    fireEvent.click(within(main()).getByRole('button', { name: 'Close this notice' }));
    expect(await within(main()).findByText(/could not close this notice/)).toBeTruthy();
    expect(within(main()).getByText(/Arabic is no longer available/)).toBeTruthy();
    expect(
      within(main()).getByRole<HTMLSelectElement>('combobox', { name: 'Site language' }).value,
    ).toBe('en');
    unmount();
    renderLive(
      <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} language="fa" />,
    );
    await screen.findByLabelText('Full name');
    expect(within(main()).queryByText(/no longer available/)).toBeNull();
  });

  it.each([
    ['password.current-incorrect', 'That is not your current password.'],
    ['password.rejected', 'That password is not allowed. Choose a different one.'],
  ])('maps %s to a field error', async (code, message) => {
    signedIn({ 'POST identity/customer/change-password': { status: 400, body: { code } } });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await screen.findByLabelText('Full name');
    type('Current password', 'old-password');
    type('New password', 'a-longer-password');
    type('Confirm new password', 'a-longer-password');
    fireEvent.click(within(main()).getByRole('button', { name: 'Update password' }));
    expect(await within(main()).findByText(message)).toBeTruthy();
    expect(called('POST', 'identity/customer/change-password')[0]?.body).toEqual({
      currentPassword: 'old-password',
      newPassword: 'a-longer-password',
    });
  });

  it('offers a buyer without a password to set one by emailed link, never asking for a current one', async () => {
    signedIn({
      'POST identity/customer/password-reset-email': {
        status: 202,
        body: { code: 'password-reset.accepted' },
      },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />, true, false);
    await screen.findByLabelText('Full name');
    expect(within(main()).queryByLabelText('Current password')).toBeNull();
    expect(within(main()).queryByRole('button', { name: 'Update password' })).toBeNull();
    expect(within(main()).getByText(/there is no password yet/)).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Email me a link' }));
    expect(
      await within(main()).findByText(/We sent a link to jo\.citizen@example\.com/),
    ).toBeTruthy();
    expect(called('POST', 'identity/customer/password-reset-email')).toHaveLength(1);
    expect(called('POST', 'identity/customer/password-reset-email')[0]?.body).toEqual({
      email: 'jo.citizen@example.com',
    });
    expect(within(main()).getByRole('button', { name: 'Send the link again' })).toBeTruthy();
    expect(called('POST', 'identity/customer/change-password')).toHaveLength(0);
  });

  it.each([
    [429, 'request.throttled', 'Too many requests. Wait a few minutes and try again.'],
    [503, 'access.unavailable', 'We could not send the link. Try again in a moment.'],
  ])('says why the link was not sent (%s)', async (status, code, message) => {
    signedIn({ 'POST identity/customer/password-reset-email': { status, body: { code } } });
    renderLive(<AccountSettings palette="B" textSize="auto" />, true, false);
    await screen.findByLabelText('Full name');
    fireEvent.click(within(main()).getByRole('button', { name: 'Email me a link' }));
    expect(await within(main()).findByRole('alert')).toHaveProperty('textContent', message);
  });

  it('keeps the change form for a buyer with a password, with the emailed link under it', async () => {
    signedIn({
      'POST identity/customer/password-reset-email': {
        status: 202,
        body: { code: 'password-reset.accepted' },
      },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await screen.findByLabelText('Full name');
    expect(within(main()).getByLabelText('Current password')).toBeTruthy();
    expect(within(main()).getByText(/Forgot your password, or never set one\?/)).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Email me a link' }));
    expect(await within(main()).findByText(/We sent a link to/)).toBeTruthy();
  });

  it('keeps the new CSRF token after a password change', async () => {
    signedIn({
      'POST identity/customer/change-password': { status: 200, body: { csrfToken: 'csrf-2' } },
      'PUT identity/customer/profile/display-name': { status: 200 },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    await screen.findByLabelText('Full name');
    type('Current password', 'old-password');
    type('New password', 'a-longer-password');
    type('Confirm new password', 'a-longer-password');
    fireEvent.click(within(main()).getByRole('button', { name: 'Update password' }));
    await within(main()).findByText('Your password has been updated.');
    fireEvent.click(within(main()).getByRole('button', { name: 'Save changes' }));
    await within(main()).findByText('Saved');
    expect(
      called('PUT', 'identity/customer/profile/display-name')[0]?.headers['x-csrf-token'],
    ).toBe('csrf-2');
  });
});

describe('addresses', () => {
  it('creates an address from first and last name and reloads the book', async () => {
    let created = false;
    signedIn({
      'POST customers/me/addresses': () => {
        created = true;
        return { status: 201, body: address(TWO, 'Sam', false) };
      },
      'GET customers/me/addresses': () =>
        book(address(ONE, 'Jo', true), ...(created ? [address(TWO, 'Sam', false)] : [])),
    });
    renderLive(<AccountAddresses />);
    expect(await within(main()).findByRole('article', { name: 'Jo Citizen' })).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Add an address' }));
    type('First name', 'Sam');
    type('Last name', 'Citizen');
    type('Street address and unit', '2 Example Street');
    type('Suburb', 'Kedron');
    type('Postcode', '4031');
    type('Mobile number', '0400 000 000');
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    expect(await within(main()).findByRole('article', { name: 'Sam Citizen' })).toBeTruthy();
    expect(called('POST', 'customers/me/addresses')[0]).toMatchObject({
      body: {
        recipientFirstName: 'Sam',
        recipientLastName: 'Citizen',
        line1: '2 Example Street',
        suburb: 'Kedron',
        region: 'QLD',
        postcode: '4031',
        phone: '0400 000 000',
      },
      headers: { 'x-csrf-token': 'csrf-1' },
    });
  });

  const inside = { kind: 'in', region: 'QLD' } as const;
  const addForm = async (postcode: string) => {
    fireEvent.click(await within(main()).findByRole('button', { name: 'Add an address' }));
    type('First name', 'Sam');
    type('Last name', 'Citizen');
    type('Street address and unit', '2 Example Street');
    type('Suburb', 'Kedron');
    type('Postcode', postcode);
    type('Mobile number', '0400 000 000');
  };
  const state = () => within(main()).getByLabelText<HTMLInputElement>('State');

  it('marks only the saved addresses the platform does not deliver to, each with its own state', async () => {
    // 4205, 4300 and 4500 are in the open area; the site used to refuse them (a fixed 4000-4199).
    areas = {
      4000: inside,
      4205: inside,
      4300: inside,
      4500: inside,
      2000: { kind: 'out', region: 'NSW' },
    };
    const codes = ['4000', '4205', '4300', '4500', '2000', '4870'];
    signedIn({
      'GET customers/me/addresses': book(
        ...codes.map((postcode, i) => ({
          ...address(`a${i}`, `P${postcode}`, i === 0),
          postcode,
          region: postcode === '2000' ? 'NSW' : 'QLD',
        })),
      ),
    });
    renderLive(<AccountAddresses />, true, undefined, apiArea('Greater Brisbane and Coast'));
    await within(main()).findByText('Outside our delivery area');
    const card = (postcode: string) =>
      within(main()).getByRole('article', { name: `P${postcode} Citizen` }).textContent;
    for (const postcode of codes.slice(0, 4)) {
      expect(card(postcode)).not.toMatch(/Outside|could not check/);
    }
    expect(card('2000')).toContain('Kedron NSW 2000');
    expect(card('2000')).toContain('Outside our delivery area');
    // The read for 4870 failed: that is not a "no".
    expect(card('4870')).toContain('We could not check delivery to this address just now.');
    expect(card('4870')).not.toContain('Outside our delivery area');
    expect(
      within(main()).getByText(/^We deliver to Greater Brisbane and Coast for now\./),
    ).toBeTruthy();
  });

  it('saves an address in another state with the state of its postcode', async () => {
    areas = { 4031: inside, 2000: { kind: 'out', region: 'NSW' } };
    signedIn({
      'POST customers/me/addresses': { status: 201, body: address(TWO, 'Sam', false) },
    });
    renderLive(<AccountAddresses />, true, undefined, apiArea(null));
    await addForm('2000');
    await waitFor(() => expect(state().value).toBe('NSW'));
    expect(state().readOnly).toBe(true);
    expect(
      within(main()).getByText('We do not deliver to 2000 yet. You can still save this address.'),
    ).toBeTruthy();
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(called('POST', 'customers/me/addresses')).toHaveLength(1));
    expect(called('POST', 'customers/me/addresses')[0]?.body).toMatchObject({
      region: 'NSW',
      postcode: '2000',
    });
  });

  it('waits for the state when Save is pressed before the postcode is answered', async () => {
    areas = { 4031: inside, 4500: inside };
    signedIn({
      'POST customers/me/addresses': { status: 201, body: address(TWO, 'Sam', false) },
    });
    renderLive(<AccountAddresses />, true, undefined, apiArea(null));
    await addForm('4500');
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(called('POST', 'customers/me/addresses')).toHaveLength(1));
    expect(called('POST', 'customers/me/addresses')[0]?.body).toMatchObject({ region: 'QLD' });
  });

  it('asks for the state when the check fails, and shows the refusal of an empty one', async () => {
    areas = { 4031: inside };
    signedIn({
      'POST customers/me/addresses': () =>
        (called('POST', 'customers/me/addresses').at(-1)?.body as { region?: string }).region
          ? { status: 201, body: address(TWO, 'Sam', false) }
          : {
              status: 400,
              body: {
                code: 'validation.failed',
                details: { fields: [{ path: 'region', code: 'required' }] },
              },
            },
    });
    renderLive(<AccountAddresses />, true, undefined, apiArea('Greater Brisbane'));
    await addForm('4870');
    await within(main()).findByText(/^We could not check this postcode just now/);
    expect(within(main()).queryByText(/We do not deliver/)).toBeNull();
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    expect(await within(main()).findByText('Enter the state.')).toBeTruthy();
    expect(document.activeElement).toBe(state());
    type('State', 'QLD');
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    await waitFor(() => expect(called('POST', 'customers/me/addresses')).toHaveLength(2));
    expect(called('POST', 'customers/me/addresses')[1]?.body).toMatchObject({ region: 'QLD' });
  });

  it('says so when the address limit is reached', async () => {
    signedIn({
      'POST customers/me/addresses': {
        status: 422,
        body: { code: 'customers.address-limit-reached', details: { limit: 10 } },
      },
    });
    renderLive(<AccountAddresses />);
    fireEvent.click(await within(main()).findByRole('button', { name: 'Add an address' }));
    type('First name', 'Sam');
    type('Last name', 'Citizen');
    type('Street address and unit', '2 Example Street');
    type('Suburb', 'Kedron');
    type('Postcode', '4031');
    type('Mobile number', '0400 000 000');
    fireEvent.click(within(main()).getByRole('button', { name: 'Save address' }));
    expect((await within(main()).findByRole('alert')).textContent).toContain('most addresses');
  });

  it('deletes after asking and shows the book the API holds', async () => {
    let deleted = false;
    signedIn({
      [`DELETE customers/me/addresses/${TWO}`]: () => {
        deleted = true;
        return { status: 200, body: { deleted: true } };
      },
      'GET customers/me/addresses': () =>
        book(address(ONE, 'Jo', true), ...(deleted ? [] : [address(TWO, 'Sam', false)])),
    });
    renderLive(<AccountAddresses />);
    await within(main()).findByRole('article', { name: 'Sam Citizen' });
    fireEvent.click(within(main()).getByRole('button', { name: 'Delete Sam Citizen' }));
    fireEvent.click(within(main()).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(within(main()).queryByRole('article', { name: 'Sam Citizen' })).toBeNull(),
    );
    expect(called('DELETE', `customers/me/addresses/${TWO}`)).toHaveLength(1);
  });
});

describe('log out', () => {
  it('calls sign-out and shows the log-in page', async () => {
    signedIn({ 'POST identity/customer/sign-out': { status: 200 } });
    renderLive(<p>Account page</p>);
    await screen.findByText('Account page');
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log out' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(called('POST', 'identity/customer/sign-out')).toHaveLength(1);
  });

  it('forgets a kept store invite on log out, and keeps it when log out fails', async () => {
    keepInvite('abcdEFGH1234_-', 'Green Grocer');
    signedIn({ 'POST identity/customer/sign-out': { status: 503, body: { code: 'x' } } });
    renderLive(<p>Account page</p>);
    await screen.findByText('Account page');
    const logOut = within(screen.getByRole('banner')).getByRole('button', { name: 'Log out' });
    fireEvent.click(logOut);
    await waitFor(() => expect(called('POST', 'identity/customer/sign-out')).toHaveLength(1));
    expect(readInvite()?.token).toBe('abcdEFGH1234_-');
    signedIn({ 'POST identity/customer/sign-out': { status: 200 } });
    fireEvent.click(logOut);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
    expect(readInvite()).toBeNull();
  });

  it('stays signed in when the API could not end the session', async () => {
    signedIn({ 'POST identity/customer/sign-out': { status: 503, body: { code: 'x' } } });
    renderLive(<p>Account page</p>);
    await screen.findByText('Account page');
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(called('POST', 'identity/customer/sign-out')).toHaveLength(1));
    expect(screen.getByText('Account page')).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 1, name: 'Log in' })).toBeNull();
  });
});

describe('stale CSRF token', () => {
  it('reads the current token from the session and tries once more', async () => {
    let tokens = 0;
    let puts = 0;
    signedIn({
      'GET identity/customer/session': () => session({ csrfToken: `csrf-${++tokens}` }),
      'PUT identity/customer/profile/display-name': () =>
        ++puts === 1
          ? { status: 403, body: { statusCode: 403, code: 'request.csrf' } }
          : { status: 200 },
    });
    renderLive(<AccountSettings palette="B" textSize="auto" />);
    const name = await screen.findByLabelText<HTMLInputElement>('Full name');
    fireEvent.change(name, { target: { value: 'Jo Q Citizen' } });
    fireEvent.click(within(main()).getByRole('button', { name: 'Save changes' }));
    expect(await within(main()).findByText('Saved')).toBeTruthy();
    const sent = called('PUT', 'identity/customer/profile/display-name');
    expect(sent).toHaveLength(2);
    expect(sent[1]?.headers['x-csrf-token']).toBe(`csrf-${tokens}`);
  });
});
