// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLOSED_NOW, openingOf, openingsOf } from './fixtures/store-hours.ts';
import messages from '../messages/en.json';
import { AccountDrawer } from '../src/account/account-drawer.tsx';
import { AccountArea, backTarget } from '../src/account/account-area.tsx';
import { AuthForms } from '../src/account/auth-forms.tsx';
import { AccountAddresses, type AddressFinder } from '../src/account/addresses.tsx';
import { writeAddressPrefill } from '../src/delivery/address-prefill.ts';
import { AccountLists } from '../src/account/lists.tsx';
import { LoginModal } from '../src/account/login-modal.tsx';
import { OrderDetails, safeTrackingHref } from '../src/account/order-details.tsx';
import { AccountOrders } from '../src/account/orders.tsx';
import { AccountOverview } from '../src/account/overview.tsx';
import { AccountSettings } from '../src/account/settings.tsx';
import { summarise } from '../src/cart/cart.ts';
import { Header } from '../src/shell/header.tsx';
import { Rail } from '../src/shell/rail.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { TabBar } from '../src/shell/tab-bar.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import { SAMPLE_DELIVERY_LOCATOR } from '../src/storefront/sample-delivery.ts';
import { SOCIAL_SIGN_IN_SHOWN, TAX_INVOICE_SHOWN } from '../src/storefront/features.ts';
import { loadAccount } from '../src/storefront/source.ts';
import type { OrderPart } from '../src/storefront/types.ts';

const nav = vi.hoisted(() => ({ path: '/', push: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: nav.push, replace: () => undefined }),
}));

beforeEach(() => {
  nav.path = '/';
  nav.push.mockReset();
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const account = await loadAccount();

/** Shows the cart's item count, to check what Buy again and Add to cart put in it. */
function CartCount() {
  const { cart } = useStore();
  return <output data-testid="cart">{summarise(cart).count}</output>;
}

function renderStore(children: ReactNode, signedIn = true, source = account) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider
        cartSource={SAMPLE_CART_SOURCE}
        initialCustomer={signedIn ? account.customer : null}
      >
        <Header delivery={{ label: 'Kedron 4031' }} />
        <Rail />
        <TabBar />
        <LoginModal customer={account.customer} />
        <AccountDrawer />
        <main>
          <AccountArea source={source}>{children}</AccountArea>
        </main>
        <CartCount />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const rail = () => screen.getByRole('navigation', { name: 'Main menu' });
const main = () => screen.getByRole('main');
const cartCount = () => Number(screen.getByTestId('cart').textContent);

describe('global account menu', () => {
  it('signed out: one My Account row and a Log in button that open the log-in dialog', () => {
    renderStore(<AccountOverview />, false);
    expect(within(rail()).queryByRole('link', { name: 'Orders' })).toBeNull();
    expect(within(rail()).queryByText('You')).toBeNull();
    fireEvent.click(within(rail()).getByRole('button', { name: 'My Account' }));
    expect(screen.getByRole('dialog', { name: 'Log in' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Log in' })).toBeNull();
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log in' }));
    expect(screen.getByRole('dialog', { name: 'Log in' })).toBeTruthy();
  });

  it('signed in: the ringed heading, the five account pages and Log out', () => {
    nav.path = '/account/orders/MP-20481';
    renderStore(<AccountOverview />);
    const r = rail();
    const heading = within(r).getByRole('heading', { name: /Alex Nguyen/ });
    expect(heading.textContent).toContain('Alex Nguyen');
    expect(heading.textContent).toContain('(My Account)');
    const links = within(r)
      .getAllByRole('link')
      .filter((a) => a.getAttribute('href')?.startsWith('/account'))
      .map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Overview', '/account'],
      ['Orders', '/account/orders'],
      ['Addresses', '/account/addresses'],
      ['Saved lists', '/account/lists'],
      ['My stores', '/account/stores'],
      ['Settings', '/account/settings'],
    ]);
    expect(within(r).getByRole('link', { name: 'Orders' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(r).getByRole('button', { name: 'Log out' })).toBeTruthy();
  });

  it('header says Log out (never the name) when signed in and logs out on click', async () => {
    renderStore(<AccountOverview />);
    const header = screen.getByRole('banner');
    expect(header.textContent).not.toContain('Alex');
    fireEvent.click(within(header).getByRole('button', { name: 'Log out' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/account'));
    expect(within(header).getByRole('button', { name: 'Log in' })).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Log in' })).toBeTruthy();
  });

  it('Account tab: log-in dialog signed out; signed in, the account panel with a dot', () => {
    renderStore(<AccountOverview />);
    const tabs = screen.getByRole('navigation', { name: 'App navigation' });
    const tab = within(tabs).getByRole('button', { name: /Account/ });
    expect(tab.textContent).toContain('signed in');
    expect(tab.querySelector('.tdot')).not.toBeNull();
    tab.focus();
    fireEvent.click(tab);
    const panel = screen.getByRole('dialog', { name: 'My Account' });
    expect(within(panel).getByText('Signed in as Alex Nguyen')).toBeTruthy();
    expect(
      within(panel)
        .getAllByRole('link')
        .map((a) => a.textContent),
    ).toEqual(['Overview', 'Orders', 'Addresses', 'Saved lists', 'My stores', 'Settings']);
    expect(within(panel).getByRole('link', { name: 'Overview' })).toBe(document.activeElement);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.querySelector('.adw.open')).toBeNull();
    expect(document.activeElement).toBe(tab);
  });
});

describe('log in', () => {
  it('signs in from the dialog and stays on the page the buyer was on', () => {
    renderStore(<AccountOverview />, false);
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log in' }));
    const dialog = screen.getByRole('dialog', { name: 'Log in' });
    fireEvent.submit(within(dialog).getByLabelText('Email').closest('form')!);
    expect(nav.push).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Log in' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Alex Nguyen' })).toBeTruthy();
  });

  it('a step after the first has a back arrow beside its title in the dialog', () => {
    renderStore(<AccountOverview />, false);
    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Log in' }));
    const dialog = () => document.querySelector<HTMLElement>('.amdlg')!;
    // Sample mode opens on the password form, the first step: no back arrow.
    expect(within(dialog()).queryByRole('button', { name: 'Back' })).toBeNull();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Forgot password?' }));
    expect(within(dialog()).getByRole('heading', { name: 'Reset your password' })).toBeTruthy();
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Back' }));
    expect(within(dialog()).getByRole('heading', { name: 'Log in' })).toBeTruthy();
  });

  it('shows the password on request and resets without saying whether the email exists', () => {
    renderStore(<AccountOverview />, false);
    const page = main();
    const password = within(page).getByLabelText<HTMLInputElement>('Password');
    expect(password.type).toBe('password');
    const eye = within(page).getByRole('button', { name: 'Show password' });
    fireEvent.click(eye);
    expect(password.type).toBe('text');
    expect(eye.getAttribute('aria-pressed')).toBe('true');
    expect(eye.getAttribute('aria-label')).toBe('Hide password');
    fireEvent.click(within(page).getByRole('button', { name: 'Forgot password?' }));
    expect(within(page).getByRole('heading', { name: 'Reset your password' })).toBeTruthy();
    fireEvent.submit(within(page).getByLabelText('Email').closest('form')!);
    expect(within(page).getAllByRole('status')[0]?.textContent).toContain(
      'If an account uses that email',
    );
  });

  it("switches to Create account: email and password only, with the sample Market's rule", () => {
    renderStore(<AccountOverview />, false);
    const page = main();
    fireEvent.click(within(page).getByRole('button', { name: 'Create account' }));
    expect(within(page).getByRole('heading', { name: 'Create your account' })).toBeTruthy();
    expect(within(page).queryByLabelText('Full name')).toBeNull();
    expect(within(page).getByText(/^10 to 128 characters\./)).toBeTruthy();
    expect(within(page).getByLabelText('Password').getAttribute('minlength')).toBe('10');
  });
});

describe('social sign-in', () => {
  function renderForms(start: () => Promise<'signed-in' | 'failed' | 'cancelled'>) {
    const signedIn = vi.fn();
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <AuthForms
          heading={(title) => <h1>{title}</h1>}
          onSignedIn={signedIn}
          social
          startSocial={start}
        />
      </NextIntlClientProvider>,
    );
    return signedIn;
  }

  it('is on, and offers Google only (no Apple)', () => {
    expect(SOCIAL_SIGN_IN_SHOWN).toBe(true);
    renderForms(() => Promise.resolve('cancelled'));
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Apple/ })).toBeNull();
  });

  it('waits on the pressed provider, then signs in', async () => {
    let finish: (result: 'signed-in') => void = () => undefined;
    const signedIn = renderForms(() => new Promise((resolve) => (finish = resolve)));
    fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    const busy = screen.getByRole('button', { name: 'Connecting to Google…' });
    expect(busy.getAttribute('aria-busy')).toBe('true');
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    await act(async () => {
      finish('signed-in');
      await Promise.resolve();
    });
    expect(signedIn).toHaveBeenCalledOnce();
  });

  it('says a failure and keeps the email form; a cancel says nothing', async () => {
    const signedIn = renderForms(() => Promise.resolve('failed'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
      await Promise.resolve();
    });
    expect(screen.getByRole('alert').textContent).toContain('could not log you in with Google');
    expect(screen.getByLabelText('Email')).toBeTruthy();
    expect(signedIn).not.toHaveBeenCalled();
    cleanup();
    renderForms(() => Promise.resolve('cancelled'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
      await Promise.resolve();
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeTruthy();
  });
});

describe('overview', () => {
  it('the profile: name as the h1, default address chip and Edit profile, without a Log out button', () => {
    renderStore(<AccountOverview />);
    const page = main();
    const profile = within(page).getByRole('region', { name: 'Alex Nguyen' });
    expect(within(profile).getByRole('heading', { level: 1 }).textContent).toBe('Alex Nguyen');
    expect(page.querySelectorAll('h1')).toHaveLength(1);
    const chip = within(profile).getByRole('link', { name: /Delivers to/ });
    expect(chip.getAttribute('href')).toBe('/account/addresses');
    expect(within(profile).getByRole('link', { name: 'Edit profile' }).getAttribute('href')).toBe(
      '/account/settings',
    );
    expect(page.querySelector('.ac-quick')).toBeNull();
  });

  it('quick buttons: label always written, Your orders counts the cards on their way', () => {
    renderStore(<AccountOverview />);
    const quick = within(main()).getByRole('navigation', { name: 'Shortcuts' });
    const links = within(quick)
      .getAllByRole('link')
      .map((a) => [a.querySelector('b')?.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Your orders', '/account/orders'],
      ['Saved lists', '/account/lists'],
      ['My stores', '/account/stores'],
      ['Help', '/help'],
    ]);
    // Buy again is a row below, not a button.
    expect(within(quick).queryByRole('link', { name: /Buy again/ })).toBeNull();
    const orders = within(quick).getByRole('link', { name: /Your orders/ });
    // The badge counts what the Your orders row shows on its way (one card per store of an
    // order): four parts of three orders.
    expect(orders.querySelector('.you-count')?.textContent).toBe('4');
    expect(orders.textContent).toContain('4 deliveries and pickups in progress');
  });

  it('Your orders: one card per part on its way, status line, step for screen readers, one action', () => {
    renderStore(<AccountOverview />);
    const row = within(main()).getByRole('region', { name: 'Your orders' });
    expect(within(row).getByRole('link', { name: 'See all orders' }).getAttribute('href')).toBe(
      '/account/orders',
    );
    const cards = within(row).getAllByRole('article');
    // Four parts on their way (two in MP-20481, MP-20503, MP-20412); the delivered part of
    // MP-20377 is weeks old and the cancelled order is never shown.
    expect(cards.map((c) => c.querySelector('h3')?.textContent)).toEqual([
      'Ready, waiting for the courier',
      'On the way',
      expect.stringMatching(/Ready to collect/),
      'Waiting for the store to accept',
    ]);
    const first = cards[0]!;
    expect(first.querySelector('.you-bar')?.textContent).toBe('Step 3 of 5');
    const track = within(first).getByRole('link', { name: /Track order/ });
    expect(track.getAttribute('href')).toMatch(/^\/account\/orders\/.+#part-0$/);
    expect(
      within(cards[1]!)
        .getByRole('link', { name: /Track order/ })
        .getAttribute('href'),
    ).toMatch(/#part-1$/);
  });

  it('Your orders: the item count and total stay together on one line', () => {
    renderStore(<AccountOverview />);
    const row = within(main()).getByRole('region', { name: 'Your orders' });
    const meta = row.querySelector('.you-meta')!;
    expect(meta.querySelector('.you-keep')?.textContent).toMatch(/^\d+ items? · A\$/);
  });

  it('Buy again: products of delivered orders, each once, with the price last paid and Add', () => {
    renderStore(<AccountOverview />);
    const row = within(main()).getByRole('region', { name: 'Buy again' });
    expect(
      within(row).getByRole('link', { name: 'See delivered orders' }).getAttribute('href'),
    ).toBe('/account/orders?status=delivered');
    const cards = within(row).getAllByRole('article');
    expect(cards.length).toBeGreaterThan(0);
    const names = cards.map((c) => c.querySelector('h3')?.textContent);
    expect(new Set(names).size).toBe(names.length);
    const first = cards[0]!;
    const before = cartCount();
    const name = first.querySelector('h3')!.textContent;
    const add = within(first).getByRole('button', { name: `Add ${name} to your cart` });
    fireEvent.click(add);
    expect(cartCount()).toBe(before + 1);
    expect(add.textContent).toBe('Added');
    expect(add.getAttribute('aria-label')).toBe(`${name} added`);
    expect(add.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(add);
    expect(cartCount()).toBe(before + 1);
  });

  it('Buy again is hidden while nothing was delivered', () => {
    renderStore(<AccountOverview />, true, {
      ...account,
      orders: account.orders.filter((o) => o.parts.every((p) => p.status !== 'delivered')),
    });
    expect(within(main()).queryByRole('region', { name: 'Buy again' })).toBeNull();
  });

  it('a new buyer gets Start shopping in place of the orders row', () => {
    renderStore(<AccountOverview />, true, { ...account, orders: [] });
    const page = main();
    expect(within(page).queryByRole('region', { name: 'Your orders' })).toBeNull();
    const start = within(page).getByRole('region', { name: 'Start shopping' });
    expect(within(start).getByRole('link', { name: 'Browse products' }).getAttribute('href')).toBe(
      '/',
    );
  });

  it('has no second list of the account parts: the profile, the buttons and the rows only', () => {
    renderStore(<AccountOverview />);
    const page = main();
    expect(within(page).queryByRole('region', { name: 'Your account' })).toBeNull();
    expect(within(page).queryByRole('button', { name: 'Log out' })).toBeNull();
    expect(page.querySelector('.ac-menu, .you-acct')).toBeNull();
    const blocks = Array.from(page.querySelectorAll('.you-profile, .you-quick, .you-shelf'));
    // Your orders, then Buy again (Stores you follow needs the live API).
    expect(blocks.map((b) => b.className)).toEqual([
      'you-profile',
      'you-quick',
      'you-shelf',
      'you-shelf',
    ]);
  });

  it('the rows are carousels: named regions of the row list, no visible scrollbar in the CSS', () => {
    renderStore(<AccountOverview />);
    const rows = main().querySelectorAll('section.you-shelf');
    expect(rows).toHaveLength(2);
    for (const row of Array.from(rows)) {
      expect(row.getAttribute('aria-roledescription')).toBe('carousel');
      expect(row.getAttribute('aria-labelledby')).not.toBeNull();
    }
  });
});

describe('back link', () => {
  const back = () => main().querySelector<HTMLAnchorElement>('a.ac-back');
  it.each([
    ['/account/orders', <AccountOrders key="o" />, '/account', 'Back to Account', 'Account'],
    ['/account/addresses', <AccountAddresses key="a" />, '/account', 'Back to Account', 'Account'],
    ['/account/lists', <AccountLists key="l" />, '/account', 'Back to Account', 'Account'],
    [
      '/account/settings',
      <AccountSettings key="s" palette="B" textSize="auto" />,
      '/account',
      'Back to Account',
      'Account',
    ],
  ])('%s goes back to the account home', (path, page, href, label, text) => {
    nav.path = path;
    renderStore(page);
    expect(back()?.getAttribute('href')).toBe(href);
    expect(back()?.getAttribute('aria-label')).toBe(label);
    expect(back()?.textContent).toBe(text);
    // The link is the first thing in the page, above the h1.
    expect(main().querySelector('.ac')!.firstElementChild).toBe(back());
  });

  it('an order page keeps its own single back link; the overview has none', () => {
    nav.path = '/account/orders/MP-20481';
    renderStore(<OrderDetails reference="MP-20481" />);
    // The page's own link is the only back link.
    expect(main().querySelectorAll('a.ac-back')).toHaveLength(0);
    expect(main().querySelectorAll('a.back')).toHaveLength(1);
    expect(main().querySelector('a.back')?.getAttribute('href')).toBe('/account/orders');
    cleanup();
    expect(backTarget(nav.path)).toBeNull();
    expect(backTarget('/account')).toBeNull();
    nav.path = '/account';
    renderStore(<AccountOverview />);
    expect(back()).toBeNull();
  });
});

describe('orders', () => {
  it('filters by state and empties a filter with a way back to all', () => {
    renderStore(<AccountOrders />);
    const page = main();
    expect(within(page).getAllByRole('article')).toHaveLength(5);
    fireEvent.click(within(page).getByRole('button', { name: /^Cancelled/ }));
    const shown = within(page).getAllByRole('article');
    expect(shown.map((a) => a.getAttribute('aria-label'))).toEqual(['MP-20290']);
    expect(within(shown[0]!).queryByRole('button', { name: 'Buy again' })).toBeNull();
  });

  it('shows the number of orders on every tab, counted from the orders in hand without the API', () => {
    renderStore(<AccountOrders />);
    const tabs = within(main()).getByRole('group', { name: 'Filter orders' });
    const count = (name: RegExp) =>
      within(within(tabs).getByRole('button', { name })).getByText(/^\d+$/).textContent;
    expect(count(/^All/)).toBe('5');
    expect(count(/^Cancelled/)).toBe('1');
    const parts = ['In progress', 'Delivered', 'Cancelled'].map((n) =>
      Number(count(new RegExp(`^${n}`))),
    );
    expect(parts.reduce((a, b) => a + b, 0)).toBe(5);
  });

  it('Buy again puts the order lines in the cart', () => {
    renderStore(<AccountOrders />);
    const first = within(main()).getAllByRole('article')[0]!;
    fireEvent.click(within(first).getByRole('button', { name: 'Buy again' }));
    expect(cartCount()).toBe(4);
    const done = within(first).getByRole('button', { name: 'Added to cart' });
    expect(done.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(done);
    expect(cartCount()).toBe(4);
  });
});

describe('order details', () => {
  it('shows each seller part, the GST line and no cancel once a seller confirmed', () => {
    renderStore(<OrderDetails reference="MP-20481" />);
    const page = main();
    expect(within(page).getByText(/This order comes from 2 sellers/)).toBeTruthy();
    expect(
      within(page).getByText('Prices include any GST. GST in this order: A$8.46.'),
    ).toBeTruthy();
    expect(within(page).getByText('Please ring the bell twice.')).toBeTruthy();
    expect(within(page).queryByRole('button', { name: 'Cancel order' })).toBeNull();
    expect(
      within(page).getByText(/can be cancelled here only until that seller marks it ready/),
    ).toBeTruthy();
    expect(within(page).queryByText('Tax invoice (PDF)')).toBeNull();
    expect(TAX_INVOICE_SHOWN).toBe(false);
  });

  it('shows the pickup code to the buyer, left to right, and renews it', async () => {
    renderStore(<OrderDetails reference="MP-20503" />);
    const page = main();
    const group = within(page).getByRole('group', { name: /Pickup code for/ });
    const code = within(group).getByRole('img', { name: '0 4 2 7' });
    expect(code.getAttribute('dir')).toBe('ltr');
    expect(code.textContent).toBe('0427');
    expect(within(group).getByText(/Show this code to the seller/)).toBeTruthy();
    expect(within(group).getByText(/A new code replaces the old one/)).toBeTruthy();
    const renew = within(group).getByRole('button', { name: 'Get a new code' });
    renew.focus();
    fireEvent.click(renew);
    expect(document.activeElement).toBe(renew);
    // The renewal is a request (live) or a promise (sample): the status follows when it ends.
    await waitFor(() =>
      expect(within(group).getByRole('status').textContent).toBe(
        'New code ready. The old one no longer works.',
      ),
    );
    expect(document.activeElement).toBe(renew);
    expect(within(page).queryByRole('img', { name: '0 4 2 7' })).toBeNull();
    expect(within(page).getByRole('img', { name: '7 3 1 9' }).textContent).toBe('7319');
  });

  it('shows where to collect, with directions, until the part is over', () => {
    const withPart = (change: Partial<OrderPart>) => ({
      ...account,
      orders: account.orders.map((o) => ({
        ...o,
        parts: o.parts.map((p) => ({ ...p, ...change })) as unknown as typeof o.parts,
      })),
    });
    const card = (change: Partial<OrderPart>) => {
      cleanup();
      renderStore(<OrderDetails reference="MP-20503" />, true, withPart(change));
      return within(main()).queryByRole('group', { name: /^Pick up from/ });
    };

    const ready = card({})!;
    expect(ready.querySelector('address')!.textContent).toBe('12 Sample StreetPaddington QLD 4064');
    expect(within(ready).queryByText(/Wait for the/)).toBeNull();
    const link = within(ready).getByRole('link', { name: /Get directions/ });
    expect(link.getAttribute('href')).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=12%20Sample%20Street%2C%20Paddington%20QLD%204064',
    );
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    expect(link.getAttribute('target')).toBe('_blank');

    expect(within(card({ status: 'preparing' })!).getByText(/Wait for the/)).toBeTruthy();
    const unreadable = card({ pickupAddress: null })!;
    expect(within(unreadable).getByText(/can't show the pickup address right now/)).toBeTruthy();
    expect(within(unreadable).queryByRole('link')).toBeNull();
    for (const status of ['delivered', 'cancelled', 'rejected', 'expired'] as const) {
      expect(card({ status }), status).toBeNull();
    }
    expect(card({ deliveryMethod: 'instant' })).toBeNull();
  });

  it('says at the pickup address whether the store is open', async () => {
    const SELLER = '0198a2c4-7d1e-7b3a-9c55-2f6e8a1b4d90';
    const fetch = vi.fn(() =>
      Promise.resolve(
        Response.json(openingsOf(openingOf(SELLER, { ...CLOSED_NOW, status: 'paused' }))),
      ),
    );
    vi.stubGlobal('fetch', fetch);
    const source = {
      ...account,
      orders: account.orders.map((o) => ({
        ...o,
        parts: o.parts.map((p) => ({ ...p, sellerId: SELLER })) as unknown as typeof o.parts,
      })),
    };
    try {
      renderStore(<OrderDetails reference="MP-20503" />, true, source);
      const card = within(main()).getByRole('group', { name: /^Pick up from/ });
      expect(await within(card).findByText('Closed now. Opens Wed 10:00 am')).toBeTruthy();
      cleanup();
      fetch.mockClear();
      // An order with nothing to collect asks for no hours.
      renderStore(<OrderDetails reference="MP-20481" />, true, source);
      expect(fetch.mock.calls.flat().join()).not.toContain('store-hours');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('links the delivery partner tracking page as an inert https link', () => {
    renderStore(<OrderDetails reference="MP-20481" />);
    const links = within(main()).getAllByRole('link', { name: /Track delivery/ });
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('href')).toBe('https://track.example.com/d/sample');
    expect(links[0]!.getAttribute('rel')).toBe('noopener noreferrer');
    expect(links[0]!.getAttribute('target')).toBe('_blank');
    // The truck and the trailing external-link arrow are decoration.
    const icons = [...links[0]!.querySelectorAll('svg')];
    expect(icons).toHaveLength(2);
    for (const icon of icons) expect(icon.getAttribute('aria-hidden')).toBe('true');
  });

  it('shows the tracking link only while the part is confirmed or out for delivery', () => {
    const withStatus = (status: OrderPart['status']) => ({
      ...account,
      orders: account.orders.map((o) => ({
        ...o,
        parts: o.parts.map((p) => ({
          ...p,
          status,
          trackingUrl: 'https://track.example.com/d/x',
        })) as unknown as typeof o.parts,
      })),
    });
    const shown = (status: OrderPart['status']) => {
      cleanup();
      renderStore(<OrderDetails reference="MP-20481" />, true, withStatus(status));
      return within(main()).queryAllByRole('link', { name: /Track delivery/ }).length > 0;
    };
    expect(shown('confirmed')).toBe(true);
    expect(shown('out-for-delivery')).toBe(true);
    expect(shown('delivered')).toBe(false);
    expect(shown('cancelled')).toBe(false);
    expect(shown('waiting')).toBe(false);
  });

  it('shows no tracking link for a part whose link is not https', () => {
    const unsafe = (url: string) => ({
      ...account,
      orders: account.orders.map((o) => ({
        ...o,
        parts: o.parts.map((p) => ({ ...p, trackingUrl: url })) as unknown as typeof o.parts,
      })),
    });
    renderStore(<OrderDetails reference="MP-20481" />, true, unsafe('javascript:alert(1)'));
    expect(within(main()).queryByRole('link', { name: /Track delivery/ })).toBeNull();
    cleanup();
    renderStore(<OrderDetails reference="MP-20481" />, true, unsafe('http://track.example.com/x'));
    expect(within(main()).queryByRole('link', { name: /Track delivery/ })).toBeNull();
    expect(safeTrackingHref('https://u:p@x.example/')).toBeNull();
    expect(safeTrackingHref(undefined)).toBeNull();
  });

  it('shows no pickup code on an order that is not collected in person', () => {
    renderStore(<OrderDetails reference="MP-20481" />);
    expect(within(main()).queryByRole('group', { name: /Pickup code/ })).toBeNull();
  });

  it('cancels an order no seller has confirmed, after asking', () => {
    renderStore(<OrderDetails reference="MP-20412" />);
    const page = main();
    fireEvent.click(within(page).getByRole('button', { name: 'Cancel order' }));
    const ask = within(page).getByRole('alertdialog');
    fireEvent.click(within(ask).getByRole('button', { name: 'Keep order' }));
    expect(within(page).getByRole('button', { name: 'Cancel order' })).toBe(document.activeElement);
    fireEvent.click(within(page).getByRole('button', { name: 'Cancel order' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Yes, cancel order' }));
    expect(within(page).getByText(/Your card was not charged/)).toBeTruthy();
    expect(within(page).queryByRole('button', { name: 'Buy again' })).toBeNull();
  });
});

describe('addresses', () => {
  it('saves an address outside the area with a notice, and refuses a bad postcode', async () => {
    renderStore(<AccountAddresses />);
    const page = main();
    fireEvent.click(within(page).getByRole('button', { name: 'Add an address' }));
    const type = (label: string, text: string) =>
      fireEvent.change(within(page).getByLabelText(label), { target: { value: text } });
    type('First name', 'Jo');
    type('Last name', 'Citizen');
    type('Street address and unit', '1 Beach Road');
    type('Suburb', 'Surfers Paradise');
    type('Postcode', '42');
    type('Mobile number', '0400 000 000');
    fireEvent.click(within(page).getByRole('button', { name: 'Save address' }));
    expect(within(page).getByText('Enter a 4-digit postcode.')).toBeTruthy();
    expect(document.activeElement).toBe(within(page).getByLabelText('Postcode'));
    type('Postcode', '4217');
    expect(within(page).getByRole('status').textContent).toContain('We do not deliver to 4217');
    fireEvent.click(within(page).getByRole('button', { name: 'Save address' }));
    const card = await within(page).findByRole('article', { name: 'Jo Citizen' });
    expect(card.textContent).toContain('1 Beach Road, Surfers Paradise QLD 4217');
    expect(within(card).getByText('Outside our delivery area')).toBeTruthy();
  });

  it('opens the Add form filled in with the address chosen in Deliver to, once', () => {
    writeAddressPrefill({ street: '9 Real Street', suburb: 'Kedron', postcode: '4031' });
    renderStore(<AccountAddresses />);
    const page = main();
    expect(within(page).getByLabelText<HTMLInputElement>('Street address and unit').value).toBe(
      '9 Real Street',
    );
    expect(within(page).getByLabelText<HTMLInputElement>('Suburb').value).toBe('Kedron');
    expect(within(page).getByLabelText<HTMLInputElement>('Postcode').value).toBe('4031');
    // The buyer still gives the name and phone.
    expect(within(page).getByLabelText<HTMLInputElement>('First name').value).toBe('');
    expect(document.activeElement).toBe(within(page).getByLabelText('First name'));
    cleanup();
    renderStore(<AccountAddresses />);
    expect(within(main()).queryByLabelText('Street address and unit')).toBeNull();
  });

  it('ignores a malformed hand-over', () => {
    sessionStorage.setItem('sf-address-prefill', '{"street":1}');
    renderStore(<AccountAddresses />);
    expect(within(main()).queryByLabelText('Street address and unit')).toBeNull();
  });

  describe('address search', () => {
    const finder = {
      live: false,
      addresses: SAMPLE_DELIVERY_LOCATOR.addresses,
      suburbs: SAMPLE_DELIVERY_LOCATOR.suburbs,
    };
    const openAdd = (f: AddressFinder = finder) => {
      renderStore(<AccountAddresses finder={f} />);
      const page = main();
      fireEvent.click(within(page).getByRole('button', { name: 'Add an address' }));
      return page;
    };
    const value = (page: HTMLElement, label: string) =>
      within(page).getByLabelText<HTMLInputElement>(label).value;
    const option = (page: HTMLElement, text: string) => {
      const found = within(page)
        .getAllByRole('option')
        .find((o) => o.textContent?.startsWith(text));
      if (!found) throw new Error(`no option ${text}`);
      return found;
    };

    it('shows the search above the street and fills street, suburb and postcode', async () => {
      const page = openAdd();
      const box = within(page).getByRole('combobox', { name: 'Search your address' });
      const fields = [...page.querySelectorAll('input')];
      expect(fields.indexOf(box as HTMLInputElement)).toBe(
        fields.indexOf(within(page).getByLabelText('Street address and unit')) - 1,
      );
      fireEvent.change(box, { target: { value: 'example' } });
      fireEvent.click(await waitFor(() => option(page, '12 Example Street')));
      await waitFor(() => expect(value(page, 'Street address and unit')).toBe('12 Example Street'));
      expect(value(page, 'Suburb')).toBe('Kedron');
      expect(value(page, 'Postcode')).toBe('4031');
      expect(value(page, 'State')).toBe('QLD');
      expect(within(page).getByText('Address filled in. Check the fields below.')).toBeTruthy();
      expect((box as HTMLInputElement).value).toBe('12 Example Street, Kedron QLD 4031');
      // Every field stays editable after the fill.
      fireEvent.change(within(page).getByLabelText('Street address and unit'), {
        target: { value: 'Unit 2, 12 Example Street' },
      });
      expect(value(page, 'Street address and unit')).toBe('Unit 2, 12 Example Street');
    });

    it('picks with the keyboard', async () => {
      const page = openAdd();
      const box = within(page).getByRole('combobox', { name: 'Search your address' });
      fireEvent.change(box, { target: { value: 'test street' } });
      await waitFor(() => expect(box.getAttribute('aria-expanded')).toBe('true'));
      fireEvent.keyDown(box, { key: 'ArrowDown' });
      fireEvent.keyDown(box, { key: 'Enter' });
      await waitFor(() => expect(value(page, 'Street address and unit')).toBe('22 Test Street'));
      expect(value(page, 'Postcode')).toBe('4064');
    });

    it('fills only suburb and postcode for a result without a street', async () => {
      // A suburb answer (Mapbox locality): no street part.
      const page = openAdd({ ...finder, addresses: SAMPLE_DELIVERY_LOCATOR.suburbs });
      fireEvent.change(within(page).getByRole('combobox', { name: 'Search your address' }), {
        target: { value: 'kedron' },
      });
      fireEvent.click(await waitFor(() => option(page, 'Kedron')));
      expect(value(page, 'Suburb')).toBe('Kedron');
      expect(value(page, 'Postcode')).toBe('4031');
      expect(value(page, 'Street address and unit')).toBe('');
      expect(
        within(page).getByText('Suburb and postcode filled in. Add the street address and unit.'),
      ).toBeTruthy();
      expect(document.activeElement).toBe(within(page).getByLabelText('Street address and unit'));
    });

    it('asks for the storable answer when live, and says so when it fails', async () => {
      const found = { ...SAMPLE_DELIVERY_LOCATOR.addresses[0]!, id: 'mb.1' };
      const fetchMock = vi.fn((url: string) =>
        Promise.resolve(
          url === '/api/shipping/address-search/places'
            ? new Response(JSON.stringify({ places: [found] }), { status: 200 })
            : url === '/api/identity/customer/session'
              ? Response.json({ email: 'sara@example.com', csrfToken: 'token' })
              : new Response('{}', { status: 503 }),
        ),
      );
      vi.stubGlobal('fetch', fetchMock);
      try {
        const page = openAdd({ ...finder, live: true, addresses: [], suburbs: [] });
        fireEvent.change(within(page).getByRole('combobox', { name: 'Search your address' }), {
          target: { value: '12 example' },
        });
        fireEvent.click(await waitFor(() => option(page, '12 Example Street')));
        expect(await within(page).findByText(/We could not fill in this address/)).toBeTruthy();
        expect(value(page, 'Street address and unit')).toBe('');
        expect(fetchMock.mock.calls.map(([url]) => url.split('?')[0])).toEqual([
          '/api/shipping/address-search/places',
          '/api/identity/customer/session',
          '/api/shipping/address-search/keep',
        ]);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('does not submit the form on Enter in the search', () => {
      const page = openAdd();
      const box = within(page).getByRole('combobox', { name: 'Search your address' });
      fireEvent.change(box, { target: { value: 'zz' } });
      const enter = fireEvent.keyDown(box, { key: 'Enter' });
      expect(enter).toBe(false);
      expect(within(page).queryByText('Enter the first name.')).toBeNull();
    });

    it('has no search without a lookup', () => {
      renderStore(<AccountAddresses />);
      fireEvent.click(within(main()).getByRole('button', { name: 'Add an address' }));
      expect(within(main()).queryByRole('combobox')).toBeNull();
    });
  });

  it('makes another address the default and deletes after asking', async () => {
    renderStore(<AccountAddresses />);
    const page = main();
    fireEvent.click(within(page).getByRole('button', { name: 'Make Sam Nguyen the default' }));
    await waitFor(() =>
      expect(within(page).getByRole('article', { name: 'Sam Nguyen' }).className).toContain('def'),
    );
    fireEvent.click(within(page).getByRole('button', { name: 'Delete Sam Nguyen' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Keep' }));
    expect(document.activeElement).toBe(
      within(page).getByRole('button', { name: 'Delete Sam Nguyen' }),
    );
    fireEvent.click(within(page).getByRole('button', { name: 'Delete Sam Nguyen' }));
    fireEvent.click(within(page).getByRole('button', { name: 'Delete' }));
    await waitFor(() =>
      expect(within(page).queryByRole('article', { name: 'Sam Nguyen' })).toBeNull(),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(page).getByRole('button', { name: 'Delete Alex Nguyen' }),
      ),
    );
    expect(within(page).getByRole('article', { name: 'Alex Nguyen' }).className).toContain('def');
  });
});

describe('saved lists', () => {
  it('adds from a named list, adds all, and creates a list', () => {
    renderStore(<AccountLists />);
    const page = main();
    expect(
      within(page).getByText('Items you save for later from your cart appear here.'),
    ).toBeTruthy();
    fireEvent.click(
      within(page).getByRole('button', { name: 'Add Free-range chicken, whole to cart' }),
    );
    expect(cartCount()).toBe(1);
    fireEvent.click(within(page).getByRole('button', { name: 'Add all to cart' }));
    expect(cartCount()).toBe(4);
    fireEvent.click(within(page).getByRole('button', { name: 'Create a list' }));
    fireEvent.change(within(page).getByLabelText('List name'), { target: { value: 'Eid dinner' } });
    fireEvent.click(within(page).getByRole('button', { name: 'Create list' }));
    expect(within(page).getByRole('heading', { name: 'Eid dinner (0)' })).toBeTruthy();
  });
});

describe('settings', () => {
  it('has the five sections and no Delete account', () => {
    renderStore(<AccountSettings palette="B" textSize="auto" />);
    const page = main();
    const titles = within(page)
      .getAllByRole('heading', { level: 2 })
      .map((h) => h.textContent);
    expect(titles).toEqual(['Profile', 'Password', 'Appearance', 'Emails', 'Privacy and data']);
    expect(page.textContent).not.toMatch(/delete account/i);
    expect(within(page).getByRole('switch', { name: 'Order updates' })).toHaveProperty(
      'disabled',
      true,
    );
  });

  it('links Food preferences only while the Market shows food data to buyers', () => {
    renderStore(<AccountSettings palette="B" textSize="auto" />);
    expect(within(main()).queryByRole('link', { name: 'Food preferences' })).toBeNull();
    cleanup();
    renderStore(<AccountSettings palette="B" textSize="auto" foodPreferences />);
    expect(
      within(main()).getByRole('link', { name: 'Food preferences' }).getAttribute('href'),
    ).toBe('/account/food-preferences');
  });

  it('saves a look change to the account and says so', async () => {
    renderStore(<AccountSettings palette="B" textSize="auto" />);
    const page = main();
    expect(within(page).getByText(/Saved to your account/)).toBeTruthy();
    fireEvent.click(within(page).getByRole('button', { name: 'Large' }));
    await waitFor(() =>
      expect(
        within(page)
          .getAllByRole('status')
          .some((s) => s.textContent === 'Appearance saved to your account'),
      ).toBe(true),
    );
  });

  it('checks the new password before it says it was updated', async () => {
    renderStore(<AccountSettings palette="B" textSize="auto" />);
    const page = main();
    const type = (label: string, text: string) =>
      fireEvent.change(within(page).getByLabelText(label), { target: { value: text } });
    const update = () =>
      fireEvent.click(within(page).getByRole('button', { name: 'Update password' }));
    type('Current password', 'old-password');
    type('New password', 'short');
    type('Confirm new password', 'short');
    update();
    expect(within(page).getByText('Use at least 10 characters.')).toBeTruthy();
    type('New password', 'a-longer-password');
    update();
    expect(within(page).getByText('The passwords do not match.')).toBeTruthy();
    type('Confirm new password', 'a-longer-password');
    update();
    expect(await within(page).findByText('Your password has been updated.')).toBeTruthy();
  });
});

describe('settings language', () => {
  it('shows no Language card while only English is published', () => {
    renderStore(<AccountSettings palette="B" textSize="auto" languages={['en']} />);
    expect(within(main()).queryByRole('heading', { name: 'Language' })).toBeNull();
  });

  it('shows the card with each language in its own script once another is published', () => {
    renderStore(<AccountSettings palette="B" textSize="auto" languages={['en', 'fa', 'ar']} />);
    const select = within(main()).getByRole<HTMLSelectElement>('combobox', {
      name: 'Site language',
    });
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'English',
      'فارسی (Persian)',
      'العربية (Arabic)',
    ]);
    expect(select.value).toBe('en');
  });

  it('starts on the language kept on the account, and falls back to English for an unpublished one', () => {
    const { unmount } = renderStore(
      <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} language="fa" />,
    );
    expect(
      within(main()).getByRole<HTMLSelectElement>('combobox', { name: 'Site language' }).value,
    ).toBe('fa');
    unmount();
    renderStore(
      <AccountSettings palette="B" textSize="auto" languages={['en', 'fa']} language="ar" />,
    );
    expect(
      within(main()).getByRole<HTMLSelectElement>('combobox', { name: 'Site language' }).value,
    ).toBe('en');
  });
});
