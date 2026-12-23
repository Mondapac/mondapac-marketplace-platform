// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { BrowsePanel } from '../src/shell/browse-panel.tsx';
import { Rail } from '../src/shell/rail.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import type { LeftMenuLink } from '../src/storefront/left-menu.ts';

const nav = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({
  usePathname: () => nav.path,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// The left menu as an admin approved it, and the usual links without one (Menus upgrade, PR 1.1).

beforeEach(() => {
  nav.path = '/';
});
afterEach(cleanup);

const persian = {
  ...messages,
  rail: { ...messages.rail, offers: '\u067e\u06cc\u0634\u0646\u0647\u0627\u062f\u0647\u0627' },
};

function show(links?: readonly LeftMenuLink[], texts: typeof messages = messages) {
  render(
    <NextIntlClientProvider locale="en" messages={texts} timeZone="UTC">
      <StoreProvider>
        <Rail links={links} />
        <BrowsePanel categories={[]} />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  return within(screen.getByRole('navigation', { name: 'Main menu' }));
}
const linksOf = (rail: ReturnType<typeof show>) =>
  rail.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]);

describe('left menu', () => {
  it('shows the usual links, all live, without an approved menu', () => {
    const rail = show();
    expect(linksOf(rail)).toEqual([
      ['Home', '/'],
      ['Offers', '/offers'],
      ['Sellers', '/sellers'],
      ['Sell with us', '/sell'],
    ]);
    expect(rail.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(rail.getByRole('button', { name: 'Browse products' })).toBeTruthy();
  });

  it('shows exactly the approved links and marks the open page', () => {
    nav.path = '/c/meat';
    const rail = show([
      { id: 'a', href: '/c/meat', icon: 'meat', label: 'Fresh meat' },
      { id: 'b', href: '/sellers', icon: null, label: 'Sellers', message: 'rail.sellers' },
    ]);
    expect(linksOf(rail)).toEqual([
      ['Fresh meat', '/c/meat'],
      ['Sellers', '/sellers'],
    ]);
    expect(rail.getByRole('link', { name: 'Fresh meat' }).getAttribute('aria-current')).toBe(
      'page',
    );
  });

  it("shows a page's translation, and an admin's own words as written", () => {
    const rail = show(
      [
        { id: 'a', href: '/offers', icon: 'tag', label: 'Offers', message: 'rail.offers' },
        { id: 'b', href: '/offers', icon: 'tag', label: 'Deals' },
      ],
      persian,
    );
    expect(linksOf(rail).map(([text]) => text)).toEqual([persian.rail.offers, 'Deals']);
  });

  const withMore: readonly LeftMenuLink[] = [
    { id: 'a', href: '/offers', icon: 'tag', label: 'Offers', message: 'rail.offers' },
    { id: 'b', href: '/recipes', icon: 'book', label: 'Recipes', more: true },
    { id: 'c', href: '/sellers', icon: null, label: 'Sellers', more: true },
  ];
  const visibleLinks = (rail: ReturnType<typeof show>) =>
    rail
      .getAllByRole('link')
      .filter((a) => a.closest('[hidden]') === null)
      .map((a) => a.textContent);

  it('keeps the links below the line behind Show more, and opens and closes them', () => {
    const rail = show(withMore);
    expect(visibleLinks(rail)).toEqual(['Offers']);
    const more = rail.getByRole('button', { name: 'Show more' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(more);
    expect(visibleLinks(rail)).toEqual(['Offers', 'Recipes', 'Sellers']);
    const less = rail.getByRole('button', { name: 'Show less' });
    expect(less.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(less);
    expect(visibleLinks(rail)).toEqual(['Offers']);
  });

  it('never hides the page the buyer is on behind Show more', () => {
    nav.path = '/sellers';
    const rail = show(withMore);
    expect(visibleLinks(rail)).toEqual(['Offers', 'Recipes', 'Sellers']);
    expect(rail.getByRole('link', { name: 'Sellers' }).getAttribute('aria-current')).toBe('page');
    // No button that could not close them.
    expect(rail.queryByRole('button', { name: /Show (more|less)/ })).toBeNull();
  });

  it('opens an outside link in a new tab, with no opener or referrer, and says so', () => {
    const rail = show([
      { id: 'a', href: 'https://example.com/blog', icon: null, label: 'Blog', external: true },
      { id: 'b', href: '/recipes', icon: null, label: 'Recipes', newTab: true },
    ]);
    for (const name of [/Blog/, /Recipes/]) {
      const link = rail.getByRole('link', { name });
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.textContent).toContain('(opens in a new tab)');
    }
    expect(rail.getByRole('link', { name: /Blog/ }).getAttribute('href')).toBe(
      'https://example.com/blog',
    );
  });
});

it('the Browse drawer hides the shortcuts whose pages are not built yet', () => {
  show();
  const drawer = document.getElementById('browse-panel')!;
  expect([...drawer.querySelectorAll('.pchips a')].map((a) => a.getAttribute('href'))).toEqual([
    '/offers',
  ]);
});
