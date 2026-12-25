// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { FollowControl } from '../src/account/follow-button.tsx';
import { LoginModal } from '../src/account/login-modal.tsx';
import type { LoginReason } from '../src/account/login-reason.ts';
import { CartPage } from '../src/cart/cart-page.tsx';
import { liveCartOf } from '../src/cart/live-cart.ts';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { loadCheckout } from '../src/storefront/source.ts';

// Sign-up at the moment of need (guest sign-up PR 2.2): the cart's "Save this cart", and the log-in
// dialog that says what the buyer asked for.

vi.mock('next/navigation', () => ({
  usePathname: () => '/s/green-grocer',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('../src/checkout/actions.ts', () => ({}));

const SELLER = '886313e1-3b8a-5372-9b90-0c9aee199e5d';
const GENERAL = 'Log in or create account';
const SESSION = {
  status: 200,
  body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
};
const signedOut = { status: 401, body: { code: 'access.unauthenticated' } };
const CART = {
  groups: [
    {
      sellerId: SELLER,
      sellerName: 'Corner Shop',
      subtotal: { amount: '0', currency: 'AUD' },
      minimumOrder: { state: 'none', minimum: null },
      lines: [
        {
          lineId: '6ec0bd7f-11c0-43da-975e-2a8ad9ebae0b',
          offerId: '0f8fad5b-d9cb-469f-a165-70867728950e',
          variantId: '7c9e6679-7425-40de-944b-e07fc1f90ae7',
          quantity: 2,
          state: 'buyable',
          reason: null,
          unitPrice: { amount: '1250', currency: 'AUD' },
          previousPrice: null,
          availability: { status: 'in-stock', onlyLeft: null },
          display: { productId: null, productName: 'Rice', variantLabel: '5 kg', imageId: null },
        },
      ],
    },
  ],
  lineCount: 1,
};

type Answer = { readonly status: number; readonly body: unknown };
let answers: Record<string, Answer>;
let sent: { readonly path: string; readonly body: unknown }[];

beforeEach(() => {
  forgetCsrfToken();
  window.sessionStorage.clear();
  sent = [];
  answers = {
    'GET identity/customer/session': signedOut,
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    'GET cart': { status: 200, body: CART },
    'POST identity/customer/email-code': {
      status: 202,
      body: { code: 'email-code.sent', expiresInSeconds: 300, resendAfterSeconds: 45 },
    },
    'POST identity/customer/email-code/verify': {
      status: 200,
      body: { code: 'signed-in', csrfToken: 'csrf-1' },
    },
  };
  Element.prototype.scrollIntoView = () => undefined;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const path = url.replace(/^\/api\//, '');
    if (typeof init?.body === 'string') sent.push({ path, body: JSON.parse(init.body) as unknown });
    const answer = answers[`${init?.method ?? 'GET'} ${path}`] ?? {
      status: 404,
      body: { code: 'not-found' },
    };
    return Promise.resolve(Response.json(answer.body, { status: answer.status }));
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function Opener({ reason }: { readonly reason?: LoginReason }) {
  const { setLoginOpen } = useStore();
  return (
    <button type="button" onClick={() => setLoginOpen(true, reason)}>
      open
    </button>
  );
}

async function show(children: ReactNode, { live = true, locale = 'en' } = {}) {
  const { customer } = await loadCheckout();
  render(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialLiveCart={live ? liveCartOf(CART, null) : null}>
        <main>{children}</main>
        <LoginModal customer={customer} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}
const dialog = (name: string) => screen.findByRole('dialog', { name });
const save = () => screen.findByRole('button', { name: 'Save this cart' });
const askForCode = (box: HTMLElement) => {
  fireEvent.change(within(box).getByLabelText('Email'), { target: { value: 'jo@example.com' } });
  fireEvent.click(within(box).getByRole('button', { name: 'Continue' }));
};

describe('the log-in dialog', () => {
  it.each<[LoginReason, string, string | undefined]>([
    [{ for: 'cart' }, 'Save this cart', 'cart'],
    [{ for: 'follow', store: 'Green Grocer' }, 'Follow Green Grocer', 'follow'],
    [{ for: 'my-stores' }, 'Change the stores you follow', undefined],
    [{ for: 'sellers' }, 'See the stores you follow', undefined],
    [{ for: 'club' }, 'See your level', undefined],
    [{ for: 'assistant' }, 'Chat with the shopping assistant', undefined],
    [{ for: 'food' }, 'Use your food preferences', undefined],
    [{ for: 'deliver' }, 'Use a saved address', undefined],
    [{ for: 'invite' }, 'Your friend’s invite', undefined],
    [{ for: 'join', store: 'Green Grocer' }, 'Join Green Grocer', undefined],
    [{ for: 'pay' }, GENERAL, 'checkout'],
  ])('says why for %o, and sends its source', async (reason, title, source) => {
    await show(<Opener reason={reason} />);
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const box = await dialog(title);
    const why = box.getAttribute('aria-describedby');
    expect(why === null).toBe(reason.for === 'pay');
    if (why !== null) expect(document.getElementById(why)?.textContent).not.toBe('');
    askForCode(box);
    // The later steps keep their own titles.
    await dialog('Enter your code');
    expect(sent).toEqual([
      {
        path: 'identity/customer/email-code',
        body: { email: 'jo@example.com', ...(source === undefined ? {} : { source }) },
      },
    ]);
  });

  it('forgets the reason once it is closed', async () => {
    await show(
      <>
        <FollowControl sellerId={SELLER} storeName="Green Grocer" variant="card" />
        <Opener />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /^Follow/ }));
    const box = await dialog('Follow Green Grocer');
    expect(within(box).getByText(/to follow this store and find it quickly/)).toBeTruthy();
    fireEvent.click(within(box).getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect((await dialog(GENERAL)).getAttribute('aria-describedby')).toBeNull();
  });

  it('applies the follow it names after a log-in again, when the session had ended', async () => {
    const path = `customers/me/followed-stores/${SELLER}`;
    answers['GET identity/customer/session'] = SESSION;
    answers[`GET ${path}`] = { status: 200, body: { sellerId: SELLER, following: false } };
    answers[`PUT ${path}`] = signedOut;
    await show(<FollowControl sellerId={SELLER} storeName="Green Grocer" variant="card" />);
    const button = await screen.findByRole('button', { name: /^Follow/ });
    fireEvent.click(button);
    askForCode(await dialog('Follow Green Grocer'));
    const box = await dialog('Enter your code');
    answers[`PUT ${path}`] = { status: 200, body: { sellerId: SELLER, following: true } };
    fireEvent.change(within(box).getAllByRole('textbox')[0]!, { target: { value: '482913' } });
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('true'));
  });

  it('says why on the password form too, where that is the first step', async () => {
    await show(<Opener reason={{ for: 'cart' }} />, { live: false });
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    const box = await dialog('Save this cart');
    fireEvent.click(within(box).getByRole('button', { name: 'Forgot password?' }));
    await dialog('Reset your password');
  });

  it('keeps an English store name in one piece on a right-to-left page', async () => {
    await show(<Opener reason={{ for: 'follow', store: 'Green Grocer' }} />, { locale: 'fa' });
    fireEvent.click(screen.getByRole('button', { name: 'open' }));
    expect((await screen.findByRole('heading', { level: 2 })).textContent).toContain(
      '\u2068Green Grocer\u2069',
    );
  });
});

describe('Save this cart', () => {
  it('stands in place of the old note for a guest only', async () => {
    await show(<CartPage />);
    expect(await save()).toBeTruthy();
    expect(screen.queryByText(/You will log in or create an account in the next step/)).toBeNull();
    cleanup();
    answers['GET identity/customer/session'] = SESSION;
    await show(
      <>
        <CartPage />
        <Name />
      </>,
    );
    // Not before the session is read either: a signed-in buyer never sees it.
    expect(screen.queryByRole('button', { name: 'Save this cart' })).toBeNull();
    await screen.findByText('Jo');
    expect(screen.queryByRole('button', { name: 'Save this cart' })).toBeNull();
    expect(screen.queryByText(/The cart shown here is in your account/)).toBeNull();
  });

  it('is there before the session is read when the request had no session cookie', async () => {
    await show(<CartPage guest />);
    expect(screen.getByRole('button', { name: 'Save this cart' })).toBeTruthy();
    cleanup();
    await show(<CartPage />);
    expect(screen.queryByRole('button', { name: 'Save this cart' })).toBeNull();
    await save();
  });

  it('says nothing of the cart when the account cart cannot be read', async () => {
    await show(<CartPage />);
    fireEvent.click(await save());
    askForCode(await dialog('Save this cart'));
    const box = await dialog('Enter your code');
    answers['GET identity/customer/session'] = SESSION;
    answers['GET cart'] = { status: 500, body: {} };
    fireEvent.change(within(box).getAllByRole('textbox')[0]!, { target: { value: '482913' } });
    expect(await screen.findByText('You are logged in.')).toBeTruthy();
    expect(screen.queryByText(/The cart shown here is in your account/)).toBeNull();
  });

  it('opens the dialog, and is as it was when the buyer closes it', async () => {
    await show(<CartPage />);
    const button = await save();
    button.focus();
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(screen.queryByText(/The cart shown here is in your account/)).toBeNull();
  });

  it('says where the cart is after the log-in, and takes the focus', async () => {
    await show(<CartPage />);
    const button = await save();
    button.focus();
    fireEvent.click(button);
    askForCode(await dialog('Save this cart'));
    const box = await dialog('Enter your code');
    answers['GET identity/customer/session'] = SESSION;
    fireEvent.change(within(box).getAllByRole('textbox')[0]!, { target: { value: '482913' } });
    const done = await screen.findByText(/The cart shown here is in your account/);
    expect(screen.queryByRole('button', { name: 'Save this cart' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(done.closest('p')));
  });
});

function Name() {
  return <p>{useStore().customer?.firstName}</p>;
}
