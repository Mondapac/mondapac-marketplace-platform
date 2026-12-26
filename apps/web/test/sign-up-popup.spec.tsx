// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import messages from '../messages/en.json';
import { BEEN_HERE_KEY } from '../src/account/been-here.ts';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { LoginModal } from '../src/account/login-modal.tsx';
import { browser, forgetSignInProviders } from '../src/account/social-sign-in.tsx';
import { signUpOrigin } from '../src/account/sign-up-origin.ts';
import { currentArm, GROUP_KEY, joinGroup } from '../src/popup/comparison-group.ts';
import { keyOf, REST_KEY } from '../src/popup/popup-memory.ts';
import { PromoPopup } from '../src/popup/promo-popup.tsx';
import { PageFrame } from '../src/shell/page-frame.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { loadCheckout } from '../src/storefront/source.ts';

// The sign-up popup as a guest meets it (guest sign-up PR 1.3): with the site's own store, log-in
// dialog and session, and an API that is only its answers.

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const PROMO = '1f8fad5b-d9cb-469f-a165-70867728950e';
const form = {
  id: ID,
  versionNo: 4,
  format: 'modal',
  signUp: true,
  headline: 'Make your next shop easier',
  body: 'An account takes a minute.',
  benefits: ['Keep your cart'],
  trigger: 'page-number',
  delaySeconds: 0,
  restDays: 14,
  maxViews: 3,
  pageNumber: 3,
  holdoutPercent: 0,
};
const promo = {
  id: PROMO,
  versionNo: 1,
  format: 'modal',
  headline: 'Free delivery',
  ctaLabel: 'Shop now',
  href: '/offers',
  trigger: 'delay',
  delaySeconds: 0,
  restDays: 7,
  maxViews: 3,
};

interface Answer {
  readonly status: number;
  readonly body?: unknown;
}
const SENT = {
  status: 202,
  body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
};
const SIGNED_IN = { status: 200, body: { code: 'signed-in', csrfToken: 'csrf-1' } };
const SESSION = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};
const WELCOME = {
  status: 200,
  body: { code: 'welcome-required', email: 'jo@example.com', windowSeconds: 1800 },
};
const refused = (status: number, code: string, details: object = {}): Answer => ({
  status,
  body: { statusCode: status, code, details },
});

let popups: object[];
let signedIn: boolean;
let answers: Record<string, Answer | (() => Answer | Promise<Answer>)>;
let sent: { readonly path: string; readonly body: Record<string, unknown> }[];
let assign: MockInstance<(url: string) => void>;

const bodies = (path: string) => sent.filter((each) => each.path === path).map(({ body }) => body);
const steps = () =>
  bodies('popup/sign-up-step').map((body) => `${String(body.arm)} ${String(body.step)}`);
const events = () => bodies('popup/event').map((body) => body.type);

beforeEach(() => {
  nav.pathname = '/';
  popups = [form];
  signedIn = false;
  sent = [];
  forgetCsrfToken();
  forgetSignInProviders();
  window.localStorage.clear();
  window.sessionStorage.clear();
  answers = {
    'GET identity/customer/session': () =>
      signedIn ? SESSION : { status: 401, body: { code: 'session.invalid' } },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET identity/customer/social/providers': { status: 200, body: { providers: [] } },
    'POST identity/customer/email-code': SENT,
    'POST identity/customer/email-code/verify': WELCOME,
    'POST identity/customer/email-code/sign-up': () => {
      signedIn = true;
      return SIGNED_IN;
    },
  };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api\//, '');
    if (path.startsWith('popup?')) return Response.json({ popups, globalRestDays: 2 });
    if (typeof init?.body === 'string')
      sent.push({ path, body: JSON.parse(init.body) as Record<string, unknown> });
    const known = answers[`${init?.method ?? 'GET'} ${path}`];
    const answer = (typeof known === 'function' ? await known() : known) ?? { status: 404 };
    return Response.json(answer.body ?? {}, { status: answer.status });
  });
  assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function settle(rounds = 3) {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  }
}

const { customer } = await loadCheckout();
function LogOut() {
  const { signOut } = useStore();
  return (
    <button type="button" onClick={() => void signOut()}>
      Log out
    </button>
  );
}
const page = (consentPending = false) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider live initialCustomer={null}>
      <LoginModal customer={customer} />
      <PageFrame>
        <main id="main">
          <h1>Home</h1>
          <LogOut />
        </main>
      </PageFrame>
      <PromoPopup consentPending={consentPending} />
    </StoreProvider>
  </NextIntlClientProvider>
);

/** The `n`th page of the visit, loaded afresh. */
async function openPage(n: number, consentPending = false) {
  window.sessionStorage.setItem('mp-popup-pages', String(n - 1));
  const result = render(page(consentPending));
  await settle();
  return result;
}
/** The same page again, as the browser's reload does it. */
async function reload() {
  cleanup();
  render(page());
  await settle();
}
// The log-in dialog is in the page too, inert while it is closed.
const popup = () => document.querySelector<HTMLElement>('.pu-dialog');
const heading = () => within(popup()!).getByRole('heading', { level: 2 });
const press = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name }));
  await settle(1);
};
const typeEmail = async (email = 'jo@example.com') => {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: email } });
  await press('Email me a code');
};
const typeCode = async (digits: string) => {
  fireEvent.paste(screen.getByRole('textbox', { name: 'Digit 1 of 6' }), {
    clipboardData: { getData: () => digits },
  });
  await settle(1);
};
const memory = () =>
  JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? 'null') as {
    views: number;
    closedAt: number | null;
    clicked: boolean;
  } | null;

describe('who gets the sign-up popup, and when', () => {
  it('opens for a guest from its page of the visit on, and no other popup takes its place before', async () => {
    popups = [form, promo];
    await openPage(2);
    expect(popup()).toBeNull();
    expect(steps()).toEqual([]);
    cleanup();
    await openPage(4);
    expect(heading().textContent).toBe('Make your next shop easier');
    expect(steps()).toEqual(['A reached', 'A shown']);
    expect(events()).toEqual(['shown']);
    expect(memory()).toMatchObject({ views: 1, clicked: false });
  });

  it('is never shown to a member, who gets the next popup instead', async () => {
    popups = [form, promo];
    signedIn = true;
    await openPage(3);
    expect(heading().textContent).toBe('Free delivery');
    expect(steps()).toEqual([]);
    expect(window.localStorage.getItem(GROUP_KEY)).toBeNull();
  });

  it('draws nothing until it is known who is here', async () => {
    popups = [form, promo];
    let answer: (value: Answer) => void = () => undefined;
    answers['GET identity/customer/session'] = () =>
      new Promise<Answer>((resolve) => {
        answer = resolve;
      });
    await openPage(3);
    expect(popup()).toBeNull();
    answer(SESSION);
    await settle();
    expect(heading().textContent).toBe('Free delivery');
  });

  it('waits, and counts nothing, while nobody can say who is here', async () => {
    popups = [{ ...form, holdoutPercent: 100 }, promo];
    for (const broken of ['GET identity/customer/session', 'GET customers/me/addresses']) {
      const good = answers[broken]!;
      signedIn = broken.endsWith('addresses');
      answers[broken] = { status: 503, body: { code: 'access.unavailable' } };
      await openPage(3);
      expect(popup(), broken).toBeNull();
      expect(steps(), broken).toEqual([]);
      expect(window.localStorage.getItem(GROUP_KEY), broken).toBeNull();
      answers[broken] = good;
      cleanup();
    }
  });

  it('stays away where a log-in worked but could not be read', async () => {
    answers['POST identity/customer/email-code/verify'] = () => {
      signedIn = true;
      answers['GET customers/me/addresses'] = { status: 503, body: {} };
      return SIGNED_IN;
    };
    const result = await openPage(3);
    await typeEmail();
    await typeCode('123456');
    window.sessionStorage.removeItem('mp-popup-visit');
    window.localStorage.clear();
    nav.pathname = '/c/meat';
    result.rerender(page());
    await settle();
    expect(popup()).toBeNull();
    expect(steps().filter((step) => step === 'A shown')).toHaveLength(1);
  });

  it('does not open for somebody who has just logged out, on this page or the next', async () => {
    signedIn = true;
    answers['POST identity/customer/sign-out'] = () => {
      signedIn = false;
      return { status: 200, body: {} };
    };
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
    const result = await openPage(3);
    await press('Log out');
    await settle();
    expect(signedIn).toBe(false);
    expect(window.localStorage.getItem(BEEN_HERE_KEY)).toBeNull();
    expect(popup()).toBeNull();
    nav.pathname = '/c/meat';
    result.rerender(page());
    await settle();
    expect(popup()).toBeNull();
    expect(steps()).toEqual([]);
  });

  it('is one showing, counted once, when React runs every effect twice', async () => {
    window.sessionStorage.setItem('mp-popup-pages', '2');
    render(<StrictMode>{page()}</StrictMode>);
    await settle();
    expect(popup()).not.toBeNull();
    expect(steps()).toEqual(['A reached', 'A shown']);
    expect(events()).toEqual(['shown']);
    expect(memory()).toMatchObject({ views: 1 });
    await typeEmail();
    await reload();
    expect(heading().textContent).toBe('Enter your code');
  });

  it('leaves the place to the next popup once it was closed', async () => {
    popups = [form, promo];
    const long = Date.now() - 5 * 24 * 60 * 60 * 1000;
    const kept = { views: 1, closedAt: long, clicked: false, keepUntil: Date.now() + 1000 };
    window.localStorage.setItem(keyOf(ID), JSON.stringify(kept));
    await openPage(3);
    expect(heading().textContent).toBe('Free delivery');
    // It has no end date, so what is known of it is kept on.
    const { keepUntil } = JSON.parse(window.localStorage.getItem(keyOf(ID))!) as typeof kept;
    expect(keepUntil).toBeGreaterThan(kept.keepUntil + 1000);
  });
});

describe('the comparison group', () => {
  it('B sees nothing, and is remembered and counted as shown and closed', async () => {
    popups = [{ ...form, holdoutPercent: 50 }, promo];
    vi.mocked(Math.random).mockReturnValue(0.49);
    await openPage(3);
    expect(popup()).toBeNull();
    expect(steps()).toEqual(['B reached', 'B shown', 'B closed']);
    expect(events()).toEqual([]);
    expect(memory()).toMatchObject({ views: 1, clicked: false });
    expect(memory()?.closedAt).not.toBeNull();
    expect(window.localStorage.getItem(REST_KEY)).not.toBeNull();
    expect(window.sessionStorage.getItem('mp-popup-visit')).toBe('1');
    await reload();
    expect(popup()).toBeNull();
    expect(steps()).toHaveLength(3);
  });

  it('waits for the cookie bar as the popup itself would, and is drawn once', async () => {
    popups = [{ ...form, holdoutPercent: 50 }];
    vi.mocked(Math.random).mockReturnValue(0.49);
    await openPage(3, true);
    expect(steps()).toEqual(['B reached']);
    await reload();
    expect(steps()).toEqual(['B reached', 'B shown', 'B closed']);
  });

  it('is one letter and a time, kept for 90 days at most', () => {
    vi.mocked(Math.random).mockRestore();
    expect(joinGroup(50, () => 0.5)).toEqual({ arm: 'A', isNew: true });
    expect(joinGroup(50, () => 0)).toEqual({ arm: 'A', isNew: false });
    const kept = JSON.parse(window.localStorage.getItem(GROUP_KEY)!) as Record<string, unknown>;
    expect(Object.keys(kept).sort()).toEqual(['arm', 'at']);
    const old = { arm: 'A', at: Date.now() - 91 * 24 * 60 * 60 * 1000 };
    window.localStorage.setItem(GROUP_KEY, JSON.stringify(old));
    expect(currentArm()).toBeNull();
    expect(window.localStorage.getItem(GROUP_KEY)).toBeNull();
    // The comparison was switched off: nobody is kept from the popup any more.
    expect(joinGroup(50, () => 0)?.arm).toBe('B');
    expect(joinGroup(0, () => 0)).toEqual({ arm: 'A', isNew: true });
    for (const damaged of ['{', 'null', '{"arm":"C","at":1}', '"A"']) {
      window.localStorage.setItem(GROUP_KEY, damaged);
      expect(currentArm()).toBeNull();
    }
  });

  it('goes on time on any page, also where no form asks for it', async () => {
    popups = [promo];
    const old = Date.now() - 91 * 24 * 60 * 60 * 1000;
    window.localStorage.setItem(GROUP_KEY, JSON.stringify({ arm: 'A', at: old }));
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: old }));
    await openPage(1);
    expect(window.localStorage.getItem(GROUP_KEY)).toBeNull();
    expect(window.localStorage.getItem(BEEN_HERE_KEY)).toBeNull();
  });

  it('is not kept, sent or counted under Global Privacy Control, and the popup still works', async () => {
    vi.stubGlobal('navigator', { ...window.navigator, globalPrivacyControl: true });
    window.localStorage.setItem(GROUP_KEY, JSON.stringify({ arm: 'B', at: Date.now() }));
    popups = [{ ...form, holdoutPercent: 50 }];
    await openPage(3);
    expect(heading().textContent).toBe('Make your next shop easier');
    expect(window.localStorage.getItem(GROUP_KEY)).toBeNull();
    await typeEmail();
    await typeCode('123456');
    await press('Create account');
    expect(popup()).toBeNull();
    expect(bodies('identity/customer/email-code/sign-up')).toEqual([{}]);
    expect(steps()).toEqual([]);
    expect(events()).toEqual([]);
  });

  it('shows the popup and counts nothing where storage is blocked', async () => {
    const real = window.localStorage;
    popups = [{ ...form, holdoutPercent: 50 }];
    vi.mocked(Math.random).mockReturnValue(0);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage) {
      if (this === real) throw new Error('blocked');
    });
    window.sessionStorage.clear();
    popups = [{ ...form, holdoutPercent: 50, pageNumber: 1 }];
    render(page());
    await settle();
    expect(heading().textContent).toBe('Make your next shop easier');
    expect(steps()).toEqual([]);
  });

  it('leaves out a browser somebody logged in to before, in words for both', async () => {
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
    popups = [{ ...form, holdoutPercent: 50 }];
    vi.mocked(Math.random).mockReturnValue(0);
    await openPage(3);
    expect(heading().textContent).toBe('Log in or create an account');
    expect(popup()!.textContent).not.toContain('An account takes a minute.');
    expect(popup()!.textContent).toContain('Keep your cart');
    expect(window.localStorage.getItem(GROUP_KEY)).toBeNull();
    expect(steps()).toEqual([]);
  });

  it('goes with an account made anywhere on the site, and only from a browser in a group', () => {
    expect(signUpOrigin('checkout')).toBeUndefined();
    joinGroup(50, () => 0);
    expect(signUpOrigin('checkout')).toEqual({ source: 'checkout', arm: 'B' });
    expect(signUpOrigin()).toEqual({ source: 'other', arm: 'B' });
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
    expect(signUpOrigin('popup')).toBeUndefined();
  });

  it('forgets that somebody logged in here when they log out', async () => {
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
    answers['POST identity/customer/sign-out'] = { status: 200, body: {} };
    signedIn = true;
    await openPage(1);
    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    await settle();
    expect(window.localStorage.getItem(BEEN_HERE_KEY)).toBeNull();
  });
});

describe('its first order discount (guest sign-up PR 3.1)', () => {
  const art = { look: 'designed', desktop: { src: '/tall.webp' }, alt: '$10 off your first order' };
  const withOffer = {
    ...form,
    art,
    offerText: '$10 off',
    terms: 'First order only · Min. spend $35.',
  };
  const shown = () => {
    const dialog = popup()!;
    return {
      badge: dialog.querySelector('.pu-offer')?.textContent,
      terms: dialog.querySelector('.pu-terms')?.textContent,
      drawn: dialog.querySelector('img') !== null,
    };
  };
  const wide = () => {
    window.matchMedia = (() => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })) as unknown as typeof window.matchMedia;
  };

  it('is a badge with its terms where the picture has no room', async () => {
    popups = [withOffer];
    await openPage(3);
    expect(shown()).toEqual({
      badge: '$10 off',
      terms: 'First order only · Min. spend $35.',
      drawn: false,
    });
  });

  it('is one line beside a designed picture, and the badge again when that does not load', async () => {
    wide();
    popups = [withOffer];
    await openPage(3);
    expect(shown()).toEqual({
      badge: undefined,
      terms: '$10 off · First order only · Min. spend $35.',
      drawn: true,
    });
    fireEvent.error(popup()!.querySelector('img')!);
    expect(shown()).toMatchObject({ badge: '$10 off', drawn: false });
  });

  it('is not promised where somebody logged in before', async () => {
    window.localStorage.setItem(BEEN_HERE_KEY, JSON.stringify({ at: Date.now() }));
    popups = [withOffer];
    await openPage(3);
    expect(shown()).toEqual({ badge: undefined, terms: undefined, drawn: false });
  });
});

describe('signing up in it', () => {
  it('stays when a press that began in it ends beside it', async () => {
    await openPage(3);
    const scrim = popup()!.parentElement!;
    fireEvent.pointerDown(screen.getByLabelText('Email'));
    fireEvent.click(scrim);
    expect(popup()).not.toBeNull();
    fireEvent.pointerDown(scrim);
    fireEvent.click(scrim);
    expect(popup()).toBeNull();
  });

  it('makes an account with a code: counted once per step, with its source and group', async () => {
    await openPage(3);
    expect(document.activeElement).toBe(heading());
    await typeEmail();
    expect(bodies('identity/customer/email-code')).toEqual([
      { email: 'jo@example.com', source: 'popup' },
    ]);
    expect(heading().textContent).toBe('Enter your code');
    expect(document.activeElement).toBe(heading());
    // A press beside the window does nothing now, also back on the email step.
    fireEvent.click(popup()!.parentElement!);
    await press('Change email');
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jo@example.com');
    fireEvent.click(popup()!.parentElement!);
    await typeEmail();
    await typeCode('123456');
    expect(heading().textContent).toBe('Welcome to Mondapac');
    fireEvent.change(screen.getByLabelText('First name (optional)'), { target: { value: ' Jo ' } });
    expect(events()).toEqual(['shown']);
    await press('Create account');
    await settle();
    expect(popup()).toBeNull();
    expect(bodies('identity/customer/email-code/sign-up')).toEqual([
      { firstName: 'Jo', source: 'popup', arm: 'A' },
    ]);
    expect(steps()).toEqual([
      'A reached',
      'A shown',
      'A code-requested',
      'A code-confirmed',
      'A account-created',
    ]);
    expect(events()).toEqual(['shown', 'used']);
    expect(memory()).toMatchObject({ clicked: true, closedAt: null });
    expect(screen.getByText("You're logged in.").getAttribute('role')).toBe('status');
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Home' }));
    expect(window.sessionStorage.getItem('mp-popup-sign-up')).toBeNull();
    expect(window.localStorage.getItem(BEEN_HERE_KEY)).not.toBeNull();
  });

  it('logs in somebody who has an account', async () => {
    answers['POST identity/customer/email-code/verify'] = () => {
      signedIn = true;
      return SIGNED_IN;
    };
    await openPage(3);
    await typeEmail();
    await typeCode('123456');
    await settle();
    expect(popup()).toBeNull();
    expect(steps()).toContain('A code-confirmed');
    expect(steps()).not.toContain('A account-created');
    expect(events()).toEqual(['shown', 'used']);
  });

  it('closes as every popup, is counted once and keeps the code for checkout', async () => {
    await openPage(3);
    await typeEmail();
    fireEvent.keyDown(document, { key: 'Escape' });
    await settle();
    expect(popup()).toBeNull();
    expect(steps()).toEqual(['A reached', 'A shown', 'A code-requested', 'A closed']);
    expect(events()).toEqual(['shown', 'closed']);
    expect(memory()).toMatchObject({ clicked: false });
    expect(window.sessionStorage.getItem('mp.email-code')).not.toBeNull();
    await reload();
    expect(popup()).toBeNull();
  });

  it('opens on the code again after a reload, once for the same showing', async () => {
    await openPage(3);
    await typeEmail();
    await reload();
    expect(heading().textContent).toBe('Enter your code');
    expect(popup()!.textContent).toContain('jo@example.com');
    expect(memory()).toMatchObject({ views: 1 });
    await typeCode('123456');
    expect(heading().textContent).toBe('Welcome to Mondapac');
    expect(steps()).toEqual(['A reached', 'A shown', 'A code-requested', 'A code-confirmed']);
    expect(events()).toEqual(['shown']);
    // The code did its work, so another reload starts nothing.
    await reload();
    expect(popup()).toBeNull();
  });

  it('does not come back on another page of the visit', async () => {
    const result = await openPage(3);
    await typeEmail();
    nav.pathname = '/c/meat';
    result.rerender(page());
    await settle();
    expect(popup()).toBeNull();
    expect(steps()).not.toContain('A closed');
  });

  it('does not come back where the answer finds the guest on another page', async () => {
    let answer: (value: Answer) => void = () => undefined;
    answers['POST identity/customer/email-code'] = () =>
      new Promise<Answer>((resolve) => {
        answer = resolve;
      });
    const result = await openPage(3);
    await typeEmail();
    nav.pathname = '/c/meat';
    result.rerender(page());
    await settle();
    answer(SENT);
    await settle();
    await reload();
    expect(popup()).toBeNull();
  });

  it('has nothing to pull once a code was asked for', async () => {
    await openPage(3);
    expect(document.querySelector('.pu-handle')).not.toBeNull();
    await typeEmail();
    expect(document.querySelector('.pu-handle')).toBeNull();
    await press('Change email');
    expect(document.querySelector('.pu-handle')).toBeNull();
  });

  it('marks the boxes only for a problem of the code itself', async () => {
    await openPage(3);
    await typeEmail();
    const box = () => screen.getByRole('textbox', { name: 'Digit 1 of 6' });
    answers['POST identity/customer/email-code/verify'] = refused(429, 'request.throttled');
    await typeCode('123456');
    expect(within(popup()!).getByRole('alert').textContent).toContain('Too many requests.');
    expect(box().getAttribute('aria-invalid')).not.toBe('true');
    answers['POST identity/customer/email-code/verify'] = refused(400, 'code.invalid');
    await press('Continue');
    expect(box().getAttribute('aria-invalid')).toBe('true');
  });

  it('asks for a new code only after the wait', async () => {
    answers['POST identity/customer/email-code'] = {
      status: 202,
      body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 1 },
    };
    await openPage(3);
    await typeEmail();
    await press('Send a new code in 1 s');
    expect(bodies('identity/customer/email-code')).toHaveLength(1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    expect(screen.getByText('You can ask for a new code now.')).toBeTruthy();
    await press('Send a new code');
    expect(bodies('identity/customer/email-code')).toHaveLength(2);
    expect(popup()!.textContent).toContain('Use the code from the newest email.');
    expect(steps().filter((step) => step === 'A code-requested')).toHaveLength(1);
  });

  it.each([
    [refused(400, 'code.invalid', { attemptsLeft: 2 }), 'You have 2 tries left.'],
    [refused(400, 'code.invalid'), 'Check the email and try again.'],
    [refused(400, 'code.attempts-exhausted'), 'Send a new code to continue.'],
    [refused(400, 'code.expired'), 'This code has expired.'],
    [refused(429, 'request.throttled'), 'Too many requests.'],
    [refused(400, 'account.disabled'), 'This account is not available.'],
    [refused(503, 'access.unavailable'), 'Something went wrong on our side.'],
  ])('says what is wrong with a code: %o', async (answer, words) => {
    answers['POST identity/customer/email-code/verify'] = answer;
    await openPage(3);
    await typeEmail();
    await typeCode('000000');
    expect(screen.getByRole('alert').textContent).toContain(words);
    expect(popup()!.contains(document.activeElement)).toBe(true);
  });

  it('says on the email step that no code can be asked for now', async () => {
    answers['POST identity/customer/email-code'] = refused(429, 'request.throttled');
    await openPage(3);
    await typeEmail();
    expect(screen.getByRole('alert').textContent).toContain('Too many requests.');
    expect(document.activeElement?.textContent).not.toBe('');
    expect(steps()).not.toContain('A code-requested');
  });

  it('shows the other ways in while codes are locked, and goes on in the log-in dialog', async () => {
    answers['POST identity/customer/email-code/verify'] = {
      status: 429,
      body: { statusCode: 429, code: 'code.locked', details: { retryAfterSeconds: 7200 } },
    };
    await openPage(3);
    await typeEmail();
    await typeCode('000000');
    expect(heading().textContent).toBe('Log in another way');
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    await press('Reset your password');
    await settle();
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jo@example.com');
  });

  it('goes on with a password in the log-in dialog; the log-in is its doing, a close is not', async () => {
    answers['POST identity/customer/sign-in'] = () => {
      signedIn = true;
      return SIGNED_IN;
    };
    await openPage(3);
    await typeEmail();
    await press('Use password instead');
    await settle();
    expect(document.querySelector('.pu-dialog')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jo@example.com');
    expect(document.activeElement).toBe(screen.getByLabelText('Password'));
    expect(events()).toEqual(['shown']);
    expect(steps()).not.toContain('A closed');
    expect(memory()?.closedAt).not.toBeNull();
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'long enough' } });
    fireEvent.submit(screen.getByLabelText('Password').closest('form')!);
    await settle();
    expect(events()).toEqual(['shown', 'used']);
    expect(memory()).toMatchObject({ clicked: true });
  });

  it('takes the address back to a code in the log-in dialog, and counts the account made there', async () => {
    await openPage(3);
    await typeEmail();
    await press('Use password instead');
    await settle();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'jo.b@example.com' } });
    await press('Email me a code instead');
    expect(screen.getByLabelText<HTMLInputElement>('Email').value).toBe('jo.b@example.com');
    fireEvent.submit(screen.getByLabelText('Email').closest('form')!);
    await settle();
    await typeCode('123456');
    await press('Create account');
    await settle();
    expect(steps().filter((step) => step === 'A account-created')).toHaveLength(1);
    expect(events()).toEqual(['shown', 'used']);
  });

  it('opens the password form at once where the Market has no codes', async () => {
    answers['POST identity/customer/email-code'] = refused(404, 'email-code.unavailable');
    await openPage(3);
    await typeEmail();
    await settle();
    expect(document.activeElement).toBe(screen.getByLabelText('Password'));
    // Closed without logging in: a later log-in has nothing to do with the popup.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(window.sessionStorage.getItem('mp-popup-sign-up')).toBeNull();
  });

  it('leaves for Google with its source and group, and counts what comes back', async () => {
    answers['GET identity/customer/social/providers'] = {
      status: 200,
      body: { providers: ['google'] },
    };
    await openPage(3);
    await press('Continue with Google');
    expect(assign).toHaveBeenCalledWith(
      '/api/identity/customer/social/google/start?intent=sign-in&source=popup&arm=A',
    );
    signedIn = true;
    await reload();
    expect(events()).toEqual(['shown', 'used']);
    expect(memory()).toMatchObject({ clicked: true });
  });

  it('takes no answer up that comes after it was closed', async () => {
    let answer: (value: Answer) => void = () => undefined;
    answers['POST identity/customer/email-code'] = () =>
      new Promise<Answer>((resolve) => {
        answer = resolve;
      });
    await openPage(3);
    await typeEmail();
    // While it waits a press beside the window does nothing, and the close button works.
    fireEvent.click(popup()!.parentElement!);
    expect(popup()).not.toBeNull();
    await press('Close');
    answer(refused(404, 'email-code.unavailable'));
    await settle();
    expect(popup()).toBeNull();
    expect(steps()).toEqual(['A reached', 'A shown', 'A closed']);
  });
});
