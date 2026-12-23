// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { Header } from '../src/shell/header.tsx';
import { PageFrame } from '../src/shell/page-frame.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';
import { megaMenuOf, noMegaMenu, type MegaMenuAnswer } from '../src/storefront/mega-menu.ts';
import { photoUrlBuilder } from '../src/storefront/photos.ts';
import { MEDIA, MENU_BODY } from './fixtures/mega-menu.ts';

const place = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => place.path,
  useSearchParams: () => new URLSearchParams(),
}));

const answer = (): MegaMenuAnswer =>
  megaMenuOf({ ...MENU_BODY, variesByPage: false }, '/', {
    mediaOrigin: MEDIA,
    marketId: 'AU',
    photo: photoUrlBuilder(MEDIA, 'AU'),
  });

/** What the store holds, shown for the checks; and a button that opens the cart. */
function Probe() {
  const { browseOpen, cartOpen, megaDrawerOpen, setCartOpen, setBrowseOpen } = useStore();
  return (
    <>
      <output data-testid="state">
        {JSON.stringify({ browseOpen, cartOpen, megaDrawerOpen })}
      </output>
      <button onClick={() => setCartOpen(true)}>open cart</button>
      <button onClick={() => setBrowseOpen(false)}>close browse</button>
    </>
  );
}
const tree = (megaMenu?: MegaMenuAnswer) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>
      <PageFrame>
        <Header delivery={{ label: 'Brisbane 4000' }} megaMenu={megaMenu} />
      </PageFrame>
      <Probe />
    </StoreProvider>
  </NextIntlClientProvider>
);
const state = () =>
  JSON.parse(screen.getByTestId('state').textContent) as {
    browseOpen: boolean;
    cartOpen: boolean;
    megaDrawerOpen: boolean;
  };
const menuButton = () => screen.queryByRole('button', { name: 'Menu' });
const drawer = () => document.getElementById('mega-drawer')!;
const openDrawer = () => fireEvent.click(menuButton()!);

/** A stand-in for matchMedia whose desktop answer the test changes. */
function fakeWidth(desktop: boolean) {
  const listeners = new Set<() => void>();
  const query = {
    get matches() {
      return desktop;
    },
    addEventListener: (_: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal('matchMedia', () => query);
  return (next: boolean) => {
    desktop = next;
    act(() => listeners.forEach((listener) => listener()));
  };
}

beforeEach(() => {
  place.path = '/';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the mega menu on phones and tablets', () => {
  it('has no Menu button without a menu, and the header is as before', () => {
    const html = renderToStaticMarkup(tree(noMegaMenu('/')));
    expect(html).not.toContain('mm-open');
    expect(html).not.toContain('data-menu');
    render(tree(noMegaMenu('/')));
    expect(menuButton()).toBeNull();
    expect(document.getElementById('mega-drawer')).toBeNull();
  });

  it('puts the Menu button before the logo in the server HTML, closed', () => {
    const html = renderToStaticMarkup(tree(answer()));
    const header = new DOMParser().parseFromString(html, 'text/html');
    const button = header.querySelector('.lead > button.mm-open')!;
    expect(button.getAttribute('aria-label')).toBe('Menu');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.getAttribute('aria-controls')).toBe('mega-drawer');
    expect(button.nextElementSibling?.classList.contains('logo')).toBe(true);
    expect(header.querySelector('.top-in')!.hasAttribute('data-menu')).toBe(true);
    // The drawer is drawn in the browser only; the bar already has every link in the HTML.
    expect(html).not.toContain('id="mega-drawer"');
  });

  it('opens a drawer with every item, the page behind it inert, and Browse products last', () => {
    const view = render(tree(answer()));
    expect(drawer().hasAttribute('inert')).toBe(true);
    openDrawer();
    expect(menuButton()!.getAttribute('aria-expanded')).toBe('true');
    expect(drawer().hasAttribute('inert')).toBe(false);
    expect(drawer().getAttribute('aria-label')).toBe('Menu');
    expect(view.container.querySelector('.frame')!.hasAttribute('inert')).toBe(true);
    const rows = within(drawer());
    expect(rows.getByRole('button', { name: 'Weekend barbecue' })).toBeTruthy();
    expect(rows.getByRole('button', { name: 'Shop by category' })).toBeTruthy();
    // An item without a panel goes straight to its page.
    expect(rows.getByRole('link', { name: 'Offers' }).getAttribute('href')).toBe('/offers');
    const all = drawer().querySelectorAll('.pb button, .pb a');
    expect(all[all.length - 1]!.textContent).toBe('Browse products');
    // The first button takes the focus.
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Close the menu');
  });

  it('shows a panel on the second level: See all, columns that fold, the banner last', () => {
    render(tree(answer()));
    openDrawer();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Weekend barbecue' }));
    const level = within(drawer());
    expect(drawer().getAttribute('aria-label')).toBe('Weekend barbecue');
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Back to the menu');
    expect(
      level.getByRole('link', { name: 'See all, Weekend barbecue' }).getAttribute('href'),
    ).toBe('/l/weekend-barbecue');
    const grill = level.getByRole('button', { name: 'For the grill' });
    const plan = level.getByRole('button', { name: 'Plan it' });
    expect(grill.getAttribute('aria-expanded')).toBe('true');
    expect(plan.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(plan.getAttribute('aria-controls')!)!.hidden).toBe(true);
    expect(level.getByRole('link', { name: 'See all, For the grill' }).getAttribute('href')).toBe(
      '/c/meat',
    );
    fireEvent.click(plan);
    expect(plan.getAttribute('aria-expanded')).toBe('true');
    const outside = level.getByRole('link', { name: 'Barbecue guide' });
    expect(outside.getAttribute('rel')).toBe('noopener noreferrer');
    expect(outside.getAttribute('target')).toBe('_blank');
    const banner = level.getByRole('link', { name: /Marinated meats/ });
    expect(banner.querySelector('img')!.getAttribute('alt')).toBe('Skewers on a grill');
    const links = drawer().querySelectorAll('.pb a');
    expect(links[links.length - 1]).toBe(banner);
    fireEvent.click(level.getByRole('button', { name: 'Back to the menu' }));
    expect(drawer().getAttribute('aria-label')).toBe('Menu');
    // Back returns to the row that opened the level.
    expect(document.activeElement?.textContent).toBe('Weekend barbecue');
  });

  it('lists tiles with their pictures and a short list as rows', () => {
    render(tree(answer()));
    openDrawer();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Shop by category' }));
    const dates = within(drawer()).getByRole('link', { name: 'Dates' });
    expect(dates.querySelector('img')).not.toBeNull();
    expect(
      within(drawer()).getByRole('link', { name: 'Meat' }).querySelector('svg'),
    ).not.toBeNull();
    // Tiles have no link of their own: no See all row.
    expect(within(drawer()).queryByRole('link', { name: /See all/ })).toBeNull();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Back to the menu' }));
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Our sellers' }));
    expect(within(drawer()).getByRole('link', { name: 'Sell with us' }).getAttribute('href')).toBe(
      '/sell',
    );
  });

  it('closes on a chosen link, on Escape with the focus back on Menu, and on the scrim', () => {
    render(tree(answer()));
    openDrawer();
    fireEvent.click(within(drawer()).getByRole('link', { name: 'Offers' }));
    expect(state().megaDrawerOpen).toBe(false);
    menuButton()!.focus();
    openDrawer();
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Weekend barbecue' }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(state().megaDrawerOpen).toBe(false);
    expect(document.activeElement).toBe(menuButton());
    // Opened again, it starts on the first level.
    openDrawer();
    expect(drawer().getAttribute('aria-label')).toBe('Menu');
    fireEvent.click(drawer().parentElement!.querySelector('.scrim')!);
    expect(state().megaDrawerOpen).toBe(false);
  });

  it('hands over to Browse products, one drawer at a time', () => {
    render(tree(answer()));
    fireEvent.click(screen.getByText('open cart'));
    expect(state().cartOpen).toBe(true);
    openDrawer();
    expect(state()).toEqual({ browseOpen: false, cartOpen: false, megaDrawerOpen: true });
    fireEvent.click(within(drawer()).getByRole('button', { name: 'Browse products' }));
    expect(state()).toEqual({ browseOpen: true, cartOpen: false, megaDrawerOpen: false });
    // Browse closes: the focus goes back to Menu, not to the closed drawer's row.
    fireEvent.click(screen.getByText('close browse'));
    expect(document.activeElement).toBe(menuButton());
  });

  it('closes when the window reaches the desktop width, where the bar is drawn', () => {
    const widen = fakeWidth(false);
    render(tree(answer()));
    openDrawer();
    expect(state().megaDrawerOpen).toBe(true);
    widen(true);
    expect(state().megaDrawerOpen).toBe(false);
  });

  it('closes on another page, and never leaves the page inert when that page has no menu', () => {
    const view = render(tree(answer()));
    openDrawer();
    place.path = '/sellers';
    view.rerender(tree(answer()));
    expect(state().megaDrawerOpen).toBe(false);
    openDrawer();
    place.path = '/help';
    view.rerender(tree(noMegaMenu('/help')));
    expect(menuButton()).toBeNull();
    expect(state().megaDrawerOpen).toBe(false);
    expect(view.container.querySelector('.frame')!.hasAttribute('inert')).toBe(false);
  });
});
