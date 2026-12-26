// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { LoginModal } from '../src/account/login-modal.tsx';
import { browser, forgetSignInProviders } from '../src/account/social-sign-in.tsx';
import { emailIn } from '../src/one-tap/credential.ts';
import { GOOGLE_SCRIPT_SRC, forgetGoogle } from '../src/one-tap/google-script.ts';
import { ONE_TAP_OPEN_MS, OneTap } from '../src/one-tap/one-tap.tsx';
import { oneTapPage } from '../src/one-tap/one-tap-pages.ts';
import { GROUP_KEY } from '../src/popup/comparison-group.ts';
import { PromoPopup } from '../src/popup/promo-popup.tsx';
import { PageFrame } from '../src/shell/page-frame.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { loadCheckout } from '../src/storefront/source.ts';

// Google One Tap as a guest meets it (guest sign-up PR 4.1c): the site's own store, popup, log-in
// dialog and session, an API that is only its answers, and a stand-in for Google's library.

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));

const ONE_TAP = 'identity/customer/social/google/one-tap';
const credentialFor = (payload: object) =>
  `h.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.s`;
const CREDENTIAL = credentialFor({ email: 'jo@example.com', name: 'Zoë' });

const signUpForm = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  versionNo: 4,
  format: 'modal',
  signUp: true,
  headline: 'Make your next shop easier',
  benefits: [],
  trigger: 'page-number',
  delaySeconds: 0,
  restDays: 14,
  maxViews: 3,
  pageNumber: 3,
  holdoutPercent: 0,
};
const promo = {
  id: '1f8fad5b-d9cb-469f-a165-70867728950e',
  versionNo: 1,
  format: 'modal',
  headline: 'Free delivery',
  ctaLabel: 'Shop now',
  href: '/offers',
  trigger: 'delay',
  delaySeconds: 5,
  restDays: 7,
  maxViews: 3,
};

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}
const refused = (status: number, code: string): Answer => ({
  status,
  body: { statusCode: status, code },
});
const SIGNED_IN: Answer = { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-1' } };
const CONFIRM: Answer = { status: 200, body: { code: 'confirm-needed', windowSeconds: 600 } };

let popups: object[];
let signedIn: boolean;
let answers: Record<string, Answer | (() => Answer | Promise<Answer>)>;
let sent: { readonly path: string; readonly body: unknown }[];
const calls = (path: string) => sent.filter((each) => each.path === path);

type Settings = Record<string, unknown> & {
  readonly callback: (answer: { credential?: unknown }) => void;
};
const google = {
  comes: true,
  /** The script is asked for and still on its way. */
  hangs: false,
  settings: null as Settings | null,
  prompt: vi.fn(),
  cancel: vi.fn(),
  scripts: [] as HTMLScriptElement[],
};

/** The other tabs of the browser: what they say, and what this page told them. */
let told: string[];
class Channel {
  static all = new Set<Channel>();
  onmessage: ((event: { data: unknown }) => void) | null = null;
  constructor() {
    Channel.all.add(this);
  }
  postMessage(data: { news: string }) {
    told.push(data.news);
    for (const each of Channel.all) if (each !== this) each.onmessage?.({ data });
  }
  close() {
    Channel.all.delete(this);
  }
}
const otherTab = async (news: string) => {
  act(() => {
    for (const each of Channel.all) each.onmessage?.({ data: { from: 'other', news } });
  });
  await pass(50);
};
/** An answer of the API that comes when the test says so. */
function later(path: string) {
  let send: (value: Answer) => void = () => undefined;
  answers[`POST ${path}`] = () => new Promise<Answer>((resolve) => (send = resolve));
  return async (value: Answer) => {
    send(value);
    await pass(50);
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  told = [];
  Channel.all.clear();
  vi.stubGlobal('BroadcastChannel', Channel);
  nav.pathname = '/';
  popups = [];
  signedIn = false;
  sent = [];
  forgetCsrfToken();
  forgetSignInProviders();
  window.localStorage.clear();
  window.sessionStorage.clear();
  document.documentElement.removeAttribute('data-popup');
  Object.assign(google, { comes: true, hangs: false, settings: null, scripts: [] });
  google.prompt.mockReset();
  google.cancel.mockReset();
  const append = document.head.append.bind(document.head);
  vi.spyOn(document.head, 'append').mockImplementation((...nodes) => {
    append(...nodes);
    for (const node of nodes) {
      if (!(node instanceof HTMLScriptElement) || node.src !== GOOGLE_SCRIPT_SRC) continue;
      google.scripts.push(node);
      if (google.hangs) continue;
      queueMicrotask(() => {
        if (!google.comes) {
          node.onerror?.(new Event('error'));
          return;
        }
        window.google = {
          accounts: {
            id: {
              initialize: (settings) => (google.settings = settings as unknown as Settings),
              prompt: google.prompt,
              cancel: google.cancel,
            },
          },
        };
        node.onload?.(new Event('load'));
      });
    }
  });
  const signs = () => {
    signedIn = true;
    return SIGNED_IN;
  };
  answers = {
    'GET identity/customer/session': () =>
      signedIn
        ? {
            status: 200,
            body: { accountId: 'a', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'c' },
          }
        : refused(401, 'session.invalid'),
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET identity/customer/social/providers': { status: 200, body: { providers: ['google'] } },
    [`POST ${ONE_TAP}/start`]: { status: 200, body: { code: 'one-tap.started', nonce: 'n-1' } },
    [`POST ${ONE_TAP}`]: signs,
    [`POST ${ONE_TAP}/confirm`]: signs,
    [`POST ${ONE_TAP}/dismiss`]: { status: 204 },
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api\//, '');
    if (path.startsWith('popup?')) return Response.json({ popups, globalRestDays: 2 });
    if (init?.method === 'POST')
      sent.push({
        path,
        body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      });
    const known = answers[`${init?.method ?? 'GET'} ${path}`];
    const answer = (typeof known === 'function' ? await known() : known) ?? { status: 404 };
    return answer.status === 204
      ? new Response(null, { status: 204 })
      : Response.json(answer.body ?? {}, { status: answer.status });
  });
  vi.spyOn(browser, 'reload').mockImplementation(() => undefined);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  forgetGoogle();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** In steps, so that what a step changed is drawn, and its timers set, before the next. */
async function pass(ms: number) {
  for (let left = ms; left > 0; left -= 250)
    await act(() => vi.advanceTimersByTimeAsync(Math.min(left, 250)));
}

const { customer } = await loadCheckout();
function Buttons() {
  const { setCartOpen, setMegaOpen } = useStore();
  return (
    <>
      <button type="button" onClick={() => setCartOpen(true)}>
        Open cart
      </button>
      <button type="button" onClick={() => setMegaOpen('meat')}>
        Open mega menu
      </button>
    </>
  );
}
interface Shown {
  readonly mark?: { clientId: string; nonce: string | null } | null;
  readonly agreed?: boolean;
  readonly consentPending?: boolean;
}
const MARK = { clientId: 'client-1.apps.googleusercontent.com', nonce: 'abc123' };
const page = ({ mark = MARK, agreed = true, consentPending = false }: Shown = {}) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live initialCustomer={null}>
      <LoginModal customer={customer} />
      <PageFrame>
        <main id="main">
          <h1>Home</h1>
          <Buttons />
        </main>
      </PageFrame>
      <PromoPopup consentPending={consentPending} />
      <OneTap mark={mark} agreed={agreed} consentPending={consentPending} />
    </StoreProvider>
  </NextIntlClientProvider>
);
/** The `n`th page of the visit, loaded afresh, after `ms`. */
async function openPage(n: number, shown?: Shown, ms = 1500) {
  window.sessionStorage.setItem('mp-popup-pages', String(n - 1));
  const result = render(page(shown));
  await pass(ms);
  return result;
}
const dialog = () => document.querySelector<HTMLElement>('.pu-dialog');
const title = () => within(dialog()!).getByRole('heading', { level: 2 });
const press = async (name: string) => {
  fireEvent.click(within(dialog()!).getByRole('button', { name }));
  await pass(50);
};
const pressGoogle = async (credential: unknown = CREDENTIAL) => {
  act(() => google.settings!.callback({ credential }));
  await pass(50);
};
const nothingOfGoogle = () => {
  expect(google.scripts).toEqual([]);
  expect(google.prompt).not.toHaveBeenCalled();
};

describe('when Google’s window opens', () => {
  it('opens on the second page, once a visit, with the nonce asked for just before', async () => {
    const first = await openPage(1);
    nothingOfGoogle();
    expect(sent).toEqual([]);
    first.unmount();
    await openPage(2);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
    expect(google.scripts.map((script) => script.nonce)).toEqual(['abc123']);
    expect(google.settings).toMatchObject({
      client_id: MARK.clientId,
      nonce: 'n-1',
      auto_select: false,
    });
    // Deprecated: Google ignores it.
    expect(google.settings).not.toHaveProperty('use_fedcm_for_prompt');
    expect(google.prompt).toHaveBeenCalledTimes(1);
    cleanup();
    forgetGoogle();
    await openPage(3);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
    expect(google.prompt).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Shown]>([
    ['the document is not marked', { mark: null }],
    ['the buyer did not agree', { agreed: false }],
    ['the cookie bar still asks', { consentPending: true }],
  ])('loads nothing of Google when %s', async (_, shown) => {
    await openPage(2, shown);
    nothingOfGoogle();
    expect(sent).toEqual([]);
  });

  it.each(['/cart', '/account', '/privacy', '/cookies', '/sell', '/page-preview', '/checkout'])(
    'never opens on %s',
    async (path) => {
      expect(oneTapPage(path)).toBe(false);
      nav.pathname = path;
      await openPage(2);
      nothingOfGoogle();
    },
  );

  it('opens after the way from the cart to a shop page', async () => {
    nav.pathname = '/cart';
    const { rerender } = await openPage(2);
    nav.pathname = '/c/bread';
    rerender(page());
    await pass(1500);
    expect(google.prompt).toHaveBeenCalledTimes(1);
  });

  it('never opens for a buyer who is logged in, was in this visit, or may be', async () => {
    signedIn = true;
    (await openPage(2)).unmount();
    // Logged out since: the same browser may be somebody else's now.
    signedIn = false;
    (await openPage(3)).unmount();
    window.sessionStorage.clear();
    answers['GET identity/customer/session'] = { status: 503 };
    await openPage(2);
    nothingOfGoogle();
  });

  it('asks again who is here just before, as another tab may have logged in', async () => {
    window.sessionStorage.setItem('mp-popup-pages', '1');
    render(page());
    await pass(500);
    signedIn = true;
    await pass(1500);
    nothingOfGoogle();
    expect(calls(`${ONE_TAP}/start`)).toEqual([]);
  });

  it('waits for an open panel, and leaves when one opens', async () => {
    window.sessionStorage.setItem('mp-popup-pages', '1');
    render(page());
    await pass(300);
    fireEvent.click(screen.getByRole('button', { name: 'Open cart' }));
    await pass(3000);
    nothingOfGoogle();
    cleanup();
    await openPage(2);
    expect(google.cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Open cart' }));
    await pass(50);
    expect(google.cancel).toHaveBeenCalled();
  });

  it('leaves on another page, and before the start is too old', async () => {
    const { rerender } = await openPage(2);
    nav.pathname = '/offers';
    rerender(page());
    await pass(50);
    expect(google.cancel).toHaveBeenCalledTimes(1);
    cleanup();
    forgetGoogle();
    window.sessionStorage.clear();
    await openPage(2);
    google.cancel.mockClear();
    await pass(ONE_TAP_OPEN_MS);
    expect(google.cancel).toHaveBeenCalledTimes(1);
  });

  it('never loads Google’s script when the switch went off after the page was opened', async () => {
    answers[`POST ${ONE_TAP}/start`] = refused(404, 'sign-in-provider.not-configured');
    await openPage(2);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
    nothingOfGoogle();
    expect(dialog()).toBeNull();
  });

  it('stays silent where the script is blocked, and in a document with card fields', async () => {
    google.comes = false;
    (await openPage(2)).unmount();
    expect(google.scripts).toHaveLength(1);
    expect(google.prompt).not.toHaveBeenCalled();
    forgetGoogle();
    google.scripts = [];
    window.sessionStorage.clear();
    vi.stubGlobal('Stripe', () => undefined);
    await openPage(2);
    nothingOfGoogle();
  });
});

describe('a popup of the page wins', () => {
  it('waits while a popup will open by itself, and for the rest of the page after it', async () => {
    popups = [promo];
    await openPage(2, {}, 4000);
    nothingOfGoogle();
    await pass(1500);
    expect(title().textContent).toBe('Free delivery');
    await press('No, thanks');
    await pass(5000);
    nothingOfGoogle();
  });

  it('takes a popup that waits for a scroll as no reason to stay away, and leaves when it opens', async () => {
    popups = [{ ...promo, trigger: 'scroll' }];
    await openPage(2);
    expect(google.prompt).toHaveBeenCalledTimes(1);
    vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(2000);
    vi.stubGlobal('scrollY', 1500);
    fireEvent.scroll(window);
    await pass(50);
    expect(title().textContent).toBe('Free delivery');
    expect(google.cancel).toHaveBeenCalled();
  });

  it.each(['A', 'B'])('treats group %s of the comparison alike', async (arm) => {
    popups = [{ ...signUpForm, holdoutPercent: 50 }];
    window.localStorage.setItem(GROUP_KEY, JSON.stringify({ arm, at: Date.now() }));
    // The page of the form: the one group sees it, the other does not, and Google comes in neither.
    const third = await openPage(3);
    expect(dialog() === null).toBe(arm === 'B');
    if (arm === 'A') await press('Keep browsing');
    await pass(5000);
    nothingOfGoogle();
    third.unmount();
    // The next page of the visit: in both.
    await openPage(4);
    expect(google.prompt).toHaveBeenCalledTimes(1);
  });
});

describe('after a press in Google’s window', () => {
  it('logs in a buyer whose account is connected, and says so', async () => {
    const answer = later(ONE_TAP);
    await openPage(2);
    await pressGoogle();
    expect(calls(ONE_TAP)).toEqual([{ path: ONE_TAP, body: { credential: CREDENTIAL } }]);
    const live = document.querySelector('.ot-live')!;
    expect(live.textContent).toBe('Checking with Google…');
    signedIn = true;
    await answer(SIGNED_IN);
    expect(live.textContent).toBe("You're logged in.");
    expect(dialog()).toBeNull();
    await pass(7000);
    expect(live.textContent).toBe('');
  });

  it('asks somebody new first, and makes the account only after the press', async () => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    window.localStorage.setItem(GROUP_KEY, JSON.stringify({ arm: 'B', at: Date.now() }));
    await openPage(2);
    await pressGoogle();
    expect(title().textContent).toBe('Create your account?');
    expect(document.activeElement).toBe(title());
    expect(dialog()!.textContent).toContain('jo@example.com');
    expect(within(dialog()!).getByRole('link', { name: /Terms of use/ })).toBeTruthy();
    expect(within(dialog()!).getByRole('link', { name: /Privacy policy/ })).toBeTruthy();
    expect(signedIn).toBe(false);
    expect(calls(`${ONE_TAP}/confirm`)).toEqual([]);
    await press('Create account');
    expect(calls(`${ONE_TAP}/confirm`)[0]!.body).toEqual({ source: 'other', arm: 'B' });
    expect(dialog()).toBeNull();
    expect(document.querySelector('.ot-live')!.textContent).toBe(
      "Your account is ready. You're logged in.",
    );
    expect(document.activeElement?.textContent).toBe('Home');
    expect(calls(`${ONE_TAP}/dismiss`)).toEqual([]);
  });

  it.each(['Not now', 'Close', 'Escape', 'Back'])('%s makes no account', async (how) => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    const { rerender } = await openPage(2);
    await pressGoogle();
    // A second press where Google's button was is no answer.
    fireEvent.click(document.querySelector('.pu-scrim')!);
    expect(dialog()).not.toBeNull();
    if (how === 'Escape') fireEvent.keyDown(document, { key: 'Escape' });
    else if (how === 'Back') {
      nav.pathname = '/offers';
      rerender(page());
    } else await press(how);
    await pass(50);
    expect(dialog()).toBeNull();
    // A keyboard that was in the window goes on at the page's title.
    expect(document.activeElement?.textContent).toBe('Home');
    expect(calls(`${ONE_TAP}/dismiss`)).toHaveLength(1);
    expect(calls(`${ONE_TAP}/confirm`)).toEqual([]);
  });

  it.each<[string, Answer, number]>([
    ['the time was over', refused(400, 'one-tap.expired'), 0],
    ['the address has an account', { status: 200, body: { code: 'link-required' } }, 0],
    ['the API was away', { status: 503 }, 1],
    ['it was too often', refused(429, 'request.throttled'), 1],
  ])('stays closed after "Not now" while it is being made: %s', async (_, answer, dropped) => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    const send = later(`${ONE_TAP}/confirm`);
    await openPage(2);
    await pressGoogle();
    await press('Create account');
    await press('Not now');
    expect(calls(`${ONE_TAP}/dismiss`)).toEqual([]);
    await send(answer);
    expect(dialog()).toBeNull();
    // What still waits in the API goes.
    expect(calls(`${ONE_TAP}/dismiss`)).toHaveLength(dropped);
  });

  it('says so when the account was made after all, though the window was closed', async () => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    const send = later(`${ONE_TAP}/confirm`);
    await openPage(2);
    await pressGoogle();
    await press('Create account');
    await press('Not now');
    signedIn = true;
    await send(SIGNED_IN);
    expect(document.querySelector('.ot-live')!.textContent).toContain('Your account is ready.');
  });

  it.each([
    ['made', SIGNED_IN],
    ['not needed any more', refused(409, 'session.exists')],
  ])('says so when the account was %s but the session cannot be read', async (_, answer) => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    await openPage(2);
    await pressGoogle();
    answers['GET identity/customer/session'] = { status: 503 };
    answers[`POST ${ONE_TAP}/confirm`] = answer;
    await press('Create account');
    expect(title().textContent).toBe('We could not log you in');
  });

  it('puts no error over the cart when the new session cannot be read', async () => {
    const send = later(ONE_TAP);
    const { rerender } = await openPage(2);
    await pressGoogle();
    nav.pathname = '/cart';
    rerender(page());
    answers['GET identity/customer/session'] = { status: 503 };
    await send(SIGNED_IN);
    expect(dialog()).toBeNull();
  });

  it.each([
    ['the cart page', CONFIRM, 1],
    ['the cart page', { status: 503 }, 0],
    ['the open cart', CONFIRM, 1],
  ])('puts no window over %s', async (where, answer, dropped) => {
    const send = later(ONE_TAP);
    const { rerender } = await openPage(2);
    await pressGoogle();
    if (where === 'the open cart')
      fireEvent.click(screen.getByRole('button', { name: 'Open cart' }));
    else {
      nav.pathname = '/cart';
      rerender(page());
    }
    await pass(50);
    await send(answer);
    expect(dialog()).toBeNull();
    expect(document.querySelector('.ot-live')!.textContent).toBe('');
    expect(calls(`${ONE_TAP}/dismiss`)).toHaveLength(dropped);
  });

  it('keeps the step for another try when "Create account" did not get through', async () => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    answers[`POST ${ONE_TAP}/confirm`] = { status: 503 };
    await openPage(2);
    await pressGoogle();
    await press('Create account');
    expect(within(dialog()!).getByRole('alert').textContent).toMatch(/Try again in a moment/);
    answers[`POST ${ONE_TAP}/confirm`] = refused(400, 'one-tap.expired');
    await press('Create account');
    expect(title().textContent).toBe('That took too long');
    expect(within(dialog()!).getByRole('button', { name: 'Log in another way' })).toBeTruthy();
  });

  it('sends the owner of an account to log in first, with the address filled in', async () => {
    answers[`POST ${ONE_TAP}`] = { status: 200, body: { code: 'link-required' } };
    await openPage(2);
    await pressGoogle();
    expect(title().textContent).toBe('You already have an account');
    expect(dialog()!.textContent).toContain('jo@example.com');
    await press('Log in');
    expect(dialog()).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jo@example.com');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    // "Connect Google" waits for them in the account (social-outcome.tsx).
    expect(window.sessionStorage.getItem('mp.social-link')).toMatch(/^google:/);
  });

  it.each([
    [refused(403, 'account.disabled'), 'This account is not available.', false],
    [refused(404, 'sign-in-provider.not-configured'), 'not available right now', true],
    [refused(403, 'one-tap.not-allowed'), 'not available right now', true],
    [refused(400, 'one-tap.rejected'), 'Something went wrong between Google and us.', true],
    [refused(429, 'request.throttled'), 'Too many requests.', true],
    [{ status: 503 }, 'Something went wrong between Google and us.', true],
  ])('says why it did not work: %o', async (answer, words, otherWay) => {
    answers[`POST ${ONE_TAP}`] = answer;
    await openPage(2);
    await pressGoogle();
    expect(title().textContent).toBe('We could not log you in');
    expect(dialog()!.textContent).toContain(words);
    expect(within(dialog()!).queryByRole('button', { name: 'Log in another way' }) !== null).toBe(
      otherWay,
    );
    // Whoever may not log in finds the way to a person.
    expect(within(dialog()!).queryByRole('link', { name: 'Contact support' }) === null).toBe(
      otherWay,
    );
  });

  it('finds out who is here when somebody logged in meanwhile', async () => {
    answers[`POST ${ONE_TAP}`] = () => {
      signedIn = true;
      return refused(409, 'session.exists');
    };
    await openPage(2);
    await pressGoogle();
    expect(dialog()).toBeNull();
    expect(document.querySelector('.ot-live')!.textContent).toBe("You're logged in.");
  });

  it('asks nobody to make an account for an address it cannot show', async () => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    await openPage(2);
    await pressGoogle('not a token');
    expect(title().textContent).toBe('We could not log you in');
    expect(calls(`${ONE_TAP}/dismiss`)).toHaveLength(1);
  });
});

describe('something changes before the window opens', () => {
  it('starts the whole order again: who is here, the API, then Google', async () => {
    const send = later(`${ONE_TAP}/start`);
    const { rerender } = await openPage(2);
    // The start is on its way when the buyer goes to the cart.
    nav.pathname = '/cart';
    rerender(page());
    await pass(50);
    await send({ status: 200, body: { code: 'one-tap.started', nonce: 'old' } });
    nothingOfGoogle();
    nav.pathname = '/offers';
    rerender(page());
    await pass(1500);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(2);
    await send({ status: 200, body: { code: 'one-tap.started', nonce: 'new' } });
    expect(google.settings).toMatchObject({ nonce: 'new' });
  });

  it.each(['logged in', 'withdrew'])(
    'opens nothing for a buyer who %s in another tab meanwhile',
    async (what) => {
      const send = later(`${ONE_TAP}/start`);
      const { rerender } = await openPage(2);
      nav.pathname = '/cart';
      rerender(page());
      await send({ status: 200, body: { code: 'one-tap.started', nonce: 'old' } });
      if (what === 'logged in') signedIn = true;
      answers[`POST ${ONE_TAP}/start`] =
        what === 'logged in'
          ? { status: 200, body: { code: 'one-tap.started', nonce: 'new' } }
          : refused(403, 'one-tap.not-allowed');
      nav.pathname = '/offers';
      rerender(page());
      await pass(1500);
      expect(calls(`${ONE_TAP}/start`)).toHaveLength(what === 'logged in' ? 1 : 2);
      nothingOfGoogle();
      // The API's no counts for the rest of the document.
      nav.pathname = '/c/bread';
      rerender(page());
      await pass(1500);
      expect(calls(`${ONE_TAP}/start`)).toHaveLength(what === 'logged in' ? 1 : 2);
    },
  );

  it('waits for a start that is still on its way, so that its cookie never comes last', async () => {
    const send = later(`${ONE_TAP}/start`);
    const { rerender } = await openPage(2);
    nav.pathname = '/offers';
    rerender(page());
    await pass(1500);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
    await send({ status: 200, body: { code: 'one-tap.started', nonce: 'old' } });
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(2);
    await send({ status: 200, body: { code: 'one-tap.started', nonce: 'new' } });
    expect(google.settings).toMatchObject({ nonce: 'new' });
  });

  it('starts once only where Google’s script does not come', async () => {
    google.comes = false;
    const { rerender } = await openPage(2);
    nav.pathname = '/offers';
    rerender(page());
    await pass(1500);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
  });

  it('stays while the mega menu opens under the mouse', async () => {
    await openPage(2);
    fireEvent.click(screen.getByRole('button', { name: 'Open mega menu' }));
    await pass(50);
    expect(google.cancel).not.toHaveBeenCalled();
    await pressGoogle();
    expect(document.querySelector('.ot-live')!.textContent).toBe("You're logged in.");
  });

  it('opens nothing on a page the buyer left while Google’s script was loading', async () => {
    const { rerender } = await openPage(2, {}, 750);
    google.hangs = true;
    await pass(750);
    expect(calls(`${ONE_TAP}/start`)).toHaveLength(1);
    nav.pathname = '/cart';
    rerender(page());
    await pass(3000);
    window.google = {
      accounts: { id: { initialize: vi.fn(), prompt: google.prompt, cancel: google.cancel } },
    };
    google.scripts[0]!.onload?.(new Event('load'));
    await pass(50);
    expect(google.prompt).not.toHaveBeenCalled();
  });

  it('takes an old window away when the page comes back', async () => {
    await openPage(2);
    vi.setSystemTime(Date.now() + ONE_TAP_OPEN_MS);
    expect(google.cancel).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('pageshow'));
    expect(google.cancel).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(google.cancel).toHaveBeenCalledTimes(2);
  });
});

describe('several tabs of one browser', () => {
  it('tells the others, and goes when another one asks', async () => {
    const { rerender } = await openPage(2);
    expect(told).toEqual(['asking']);
    expect(google.cancel).not.toHaveBeenCalled();
    await otherTab('asking');
    expect(google.cancel).toHaveBeenCalled();
    nav.pathname = '/offers';
    rerender(page());
    await pass(3000);
    expect(google.prompt).toHaveBeenCalledTimes(1);
  });

  it('asks no more in a tab that heard another one ask', async () => {
    const { unmount } = await openPage(1);
    await otherTab('asking');
    unmount();
    await openPage(2);
    nothingOfGoogle();
  });

  it('closes "Create your account?" when Google was pressed elsewhere, and leaves the ticket', async () => {
    answers[`POST ${ONE_TAP}`] = CONFIRM;
    await openPage(2);
    await pressGoogle();
    expect(told).toEqual(['asking', 'pressed']);
    // Another tab that only asks changes nothing here.
    await otherTab('asking');
    expect(dialog()).not.toBeNull();
    await otherTab('pressed');
    expect(dialog()).toBeNull();
    expect(calls(`${ONE_TAP}/dismiss`)).toEqual([]);
  });

  it('drops an answer on its way when Google was pressed elsewhere, and leaves the ticket', async () => {
    const send = later(ONE_TAP);
    await openPage(2);
    await pressGoogle();
    await otherTab('pressed');
    await send(CONFIRM);
    expect(dialog()).toBeNull();
    expect(calls(`${ONE_TAP}/dismiss`)).toEqual([]);
  });

  it('works in a browser without such a channel', async () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    await openPage(2);
    expect(google.prompt).toHaveBeenCalledTimes(1);
  });
});

describe('withdrawing the consent', () => {
  it('loads the page anew when the script was there, and only then', async () => {
    const cookie = vi.spyOn(document, 'cookie', 'set');
    const { rerender } = await openPage(1);
    rerender(page({ agreed: false }));
    expect(browser.reload).not.toHaveBeenCalled();
    cleanup();
    const second = await openPage(2);
    second.rerender(page({ agreed: false }));
    expect(browser.reload).toHaveBeenCalledTimes(1);
    expect(told.at(-1)).toBe('asking');
    expect(cookie.mock.calls.flat().join()).toMatch(/^g_state=; Max-Age=0; Path=\//);
    expect(google.cancel).toHaveBeenCalled();
  });
});

describe('the mark of the document', () => {
  it('stops when a later render has none, and keeps the first nonce', async () => {
    const off = await openPage(2, {}, 500);
    off.rerender(page({ mark: null }));
    await pass(3000);
    nothingOfGoogle();
    cleanup();
    const { rerender } = await openPage(2, {}, 500);
    rerender(page({ mark: { ...MARK, nonce: 'later' } }));
    await pass(3000);
    expect(google.scripts.map((script) => script.nonce)).toEqual(['abc123']);
  });
});

describe('the address in Google’s answer', () => {
  it('reads letters of any script, and nothing that is no address', () => {
    expect(emailIn(credentialFor({ email: 'zoë@example.com' }))).toBe('zoë@example.com');
    for (const bad of [{}, { email: 1 }, { email: 'none' }, { email: `${'a'.repeat(320)}@b.c` }])
      expect(emailIn(credentialFor(bad))).toBeNull();
    for (const bad of ['', 'a.b.c', '..']) expect(emailIn(bad)).toBeNull();
  });
});
