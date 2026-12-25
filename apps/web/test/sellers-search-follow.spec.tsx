// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { SellersPage } from '../src/sellers/sellers-page.tsx';
import {
  NO_SELLER_FILTERS,
  SELLERS_FILTER_PARAMS,
  searchTextOf,
  sellersHref,
  sellersStateOf,
  type SellersState,
} from '../src/sellers/sellers-state.ts';
import { sellersNoindex } from '../src/seo/metadata.ts';
import { sampleSellers } from '../src/storefront/sample-sellers.ts';
import type { SellerResults } from '../src/storefront/types.ts';

// Search stores and Stores I follow on the sellers page (storefront sellers filters, phase 4).

const nav = vi.hoisted(() => ({ replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav }));
vi.mock('next/headers', () => ({ headers: vi.fn(), cookies: vi.fn() }));

const store = vi.hoisted(() => ({
  live: true,
  sessionReady: true,
  customer: null as { name: string } | null,
  filtersOpen: true,
  setFiltersOpen: vi.fn(),
  setLoginOpen: vi.fn(),
}));
vi.mock('../src/shell/store-context.tsx', () => ({ useStore: () => store }));

const START: SellersState = { filters: NO_SELLER_FILTERS, sort: 'recommended', page: 1 };
const FOLLOWING: SellersState = { ...START, filters: { ...NO_SELLER_FILTERS, following: true } };
const ANN = { name: 'Ann' };

beforeEach(() => {
  vi.useFakeTimers();
  nav.replace.mockClear();
  nav.refresh.mockClear();
  store.setLoginOpen.mockClear();
  Object.assign(store, { live: true, sessionReady: true, customer: null });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const base = sampleSellers({ filters: NO_SELLER_FILTERS, sort: 'recommended', limit: 12 });
const mine = (following: number): SellerResults => ({
  ...base,
  personal: true,
  facets: { ...base.facets, following },
});
const nothing = (extra: Partial<SellerResults> = {}): SellerResults => ({
  ...base,
  items: [],
  total: 0,
  ...extra,
});
const tree = (results: SellerResults, state: SellersState) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <SellersPage results={results} state={state} ratingsShown={false} />
  </NextIntlClientProvider>
);
const show = (results: SellerResults, state = START) => render(tree(results, state));
const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search stores' });
const type = (value: string) => fireEvent.change(box(), { target: { value } });
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const lastUrl = () => nav.replace.mock.lastCall?.[0] as string | undefined;

describe('the text in the URL', () => {
  it('reads it trimmed and joined, drops one letter, cuts at 100, and writes it back', () => {
    expect(sellersStateOf({ q: '  afg   hyper ' }, false).search).toBe('afg hyper');
    expect(sellersStateOf({ q: 'a' }, false)).toEqual(START);
    expect(searchTextOf('x'.repeat(140))).toHaveLength(100);
    expect(searchTextOf('ab\u0000cd')).toBe('ab cd');
    const state = sellersStateOf({ q: "Ali's & co", following: '1', page: '3' }, false);
    expect(sellersHref('/sellers', state)).toBe('/sellers?q=Ali%27s+%26+co&following=1&page=3');
  });

  it('keeps a searched or personal list out of search engines', () => {
    expect(sellersNoindex(START)).toBe(false);
    expect(sellersNoindex({ ...START, search: 'afg' })).toBe(true);
    expect(sellersNoindex(FOLLOWING)).toBe(true);
    expect(SELLERS_FILTER_PARAMS).toEqual(expect.arrayContaining(['q', 'following']));
  });
});

describe('Search stores', () => {
  it('follows the typing after a short wait, once, back at the first page with the filters kept', async () => {
    show(base, { filters: { ...NO_SELLER_FILTERS, sameDay: true }, sort: 'name', page: 3 });
    type('a');
    await wait(1000);
    expect(nav.replace).not.toHaveBeenCalled();
    type('af');
    await wait(200);
    type('afg');
    await wait(349);
    expect(nav.replace).not.toHaveBeenCalled();
    await wait(1);
    expect(nav.replace).toHaveBeenCalledTimes(1);
    expect(lastUrl()).toBe('/sellers?q=afg&sameday=1&sort=name');
  });

  it('searches at once on Enter and not again after the wait', async () => {
    show(base);
    type('afg');
    fireEvent.submit(screen.getByRole('search'));
    await wait(0);
    expect(lastUrl()).toBe('/sellers?q=afg');
    await wait(1000);
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it('keeps what is typed while its own answer arrives, and takes a removed chip over', async () => {
    const view = show(base);
    type('afg');
    await wait(350);
    type('afg hy');
    view.rerender(tree(base, { ...START, search: 'afg' }));
    expect(box().value).toBe('afg hy');
    await wait(350);
    expect(lastUrl()).toBe('/sellers?q=afg+hy');
    view.rerender(tree(base, { ...START, search: 'afg hy' }));
    view.rerender(tree(base, START));
    expect(box().value).toBe('');
  });

  it('clears with its button, and shows the text as a chip to remove', async () => {
    show(base, { ...START, search: 'afg' });
    const chip = within(screen.getByRole('group', { name: 'Filters in use' })).getByRole('link', {
      name: /afg/,
    });
    expect(chip.getAttribute('href')).toBe('/sellers');
    fireEvent.click(screen.getByRole('button', { name: 'Clear the store search' }));
    await wait(0);
    expect(lastUrl()).toBe('/sellers');
    expect(box().value).toBe('');
    expect(document.activeElement).toBe(box());
  });

  it('names the text when nothing matches, and offers the whole list', () => {
    show(nothing(), { ...START, search: 'zzz' });
    expect(screen.getByRole('heading', { name: 'No stores match “zzz”' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Show all stores' }).getAttribute('href')).toBe(
      '/sellers',
    );
  });
});

describe('Stores I follow', () => {
  it('is not there for a visitor, in the drawer or the quick filters', () => {
    show(base);
    expect(screen.queryByText('Stores I follow')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
  });

  it('is a switch in the drawer and a quick filter for a signed-in buyer', async () => {
    store.customer = ANN;
    show(mine(2));
    const toggle = screen.getByRole<HTMLInputElement>('switch', { name: /Stores I follow/ });
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    await wait(0);
    expect(lastUrl()).toBe('/sellers?following=1');
    nav.replace.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Stores I follow' }));
    await wait(0);
    expect(lastUrl()).toBe('/sellers?following=1');
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('cannot be switched on with no store followed, but a filter in use can always go', () => {
    store.customer = ANN;
    const view = show(mine(0));
    expect(screen.getByRole<HTMLInputElement>('switch').disabled).toBe(true);
    view.rerender(tree(mine(0), FOLLOWING));
    expect(screen.getByRole<HTMLInputElement>('switch').disabled).toBe(false);
  });

  it('asks a visitor with such a link to sign in, and names no filter fault', () => {
    show(nothing({ signInToFollow: true }), FOLLOWING);
    expect(
      screen.getByRole('heading', { name: 'Sign in to see the stores you follow' }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(store.setLoginOpen).toHaveBeenCalledWith(true, { for: 'sellers' });
  });

  it('reads the page again after signing in, once', () => {
    const view = show(base);
    expect(nav.refresh).not.toHaveBeenCalled();
    store.customer = ANN;
    view.rerender(tree(base, START));
    view.rerender(tree(base, { ...START, page: 2 }));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('after signing out drops the option at once and reads the page again', () => {
    store.customer = ANN;
    const view = show(mine(2));
    store.customer = null;
    view.rerender(tree(mine(2), START));
    expect(screen.queryByText('Stores I follow')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('waits for the session to be known before reading again', () => {
    Object.assign(store, { sessionReady: false });
    show(mine(2));
    expect(nav.refresh).not.toHaveBeenCalled();
    expect(screen.getByRole('switch')).toBeTruthy();
  });
});
