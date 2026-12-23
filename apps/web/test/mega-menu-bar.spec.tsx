// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { Header } from '../src/shell/header.tsx';
import { HOVER_CLOSE_MS, HOVER_OPEN_MS } from '../src/shell/mega-menu-bar.tsx';
import { Rail } from '../src/shell/rail.tsx';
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

const answer = (path = '/', varies = false): MegaMenuAnswer =>
  megaMenuOf({ ...MENU_BODY, variesByPage: varies }, path, {
    mediaOrigin: MEDIA,
    marketId: 'AU',
    photo: photoUrlBuilder(MEDIA, 'AU'),
  });
function OpenSearch() {
  const { setCartOpen } = useStore();
  return <button onClick={() => setCartOpen(true)}>open cart</button>;
}
const tree = (megaMenu?: MegaMenuAnswer) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>
      <Header delivery={{ label: 'Brisbane 4000' }} megaMenu={megaMenu} />
      <Rail />
      <OpenSearch />
    </StoreProvider>
  </NextIntlClientProvider>
);
const bar = () => screen.queryByRole('navigation', { name: 'Featured' });
const item = (name: string) => within(bar()!).getByRole('button', { name });
const isOpen = (name: string) => item(name).getAttribute('aria-expanded') === 'true';
const mouse = { pointerType: 'mouse' };
/** jsdom has no PointerEvent fields: a mouse event with the type set. */
const pointer = (target: Element, type: string, init: { y?: number; to?: Element } = {}) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    clientY: init.y ?? 0,
    relatedTarget: init.to ?? document.body,
  });
  Object.defineProperty(event, 'pointerType', { value: mouse.pointerType });
  fireEvent(target, event);
};
const enter = (target: Element) => pointer(target, 'pointerover');
const leave = (target: Element, to: Element = document.body) =>
  pointer(target, 'pointerout', { to });
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};
const focus = (element: HTMLElement) => {
  act(() => {
    element.focus();
  });
};
const settle = (reply: () => void) =>
  act(() => {
    reply();
    return Promise.resolve();
  });

beforeEach(() => {
  place.path = '/';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise(() => undefined)),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the mega menu bar', () => {
  it('is not drawn without a menu; the side menu and Browse products stay either way', () => {
    const view = render(tree(noMegaMenu('/')));
    expect(bar()).toBeNull();
    expect(screen.getByRole('button', { name: 'Browse products' })).toBeTruthy();
    view.unmount();
    render(tree(answer()));
    expect(bar()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Browse products' })).toBeTruthy();
    expect(screen.getByRole('navigation', { name: 'Main menu' })).toBeTruthy();
  });

  it('is inside the measured header, with every link in the server HTML and no picture yet', () => {
    const html = renderToStaticMarkup(tree(answer()));
    const header = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
    for (const href of ['/l/weekend-barbecue', '/c/steaks', '/c/meat', '/offers', '/sell'])
      expect(header, href).toContain(`href="${href}"`);
    expect(header).toContain('href="https://example.com/guide"');
    expect(header).not.toContain(MEDIA);
  });

  it('gives a new-tab link no opener and no referrer', () => {
    render(tree(answer()));
    fireEvent.click(item('Weekend barbecue'));
    const guide = screen.getByRole('link', { name: 'Barbecue guide' });
    expect(guide.getAttribute('target')).toBe('_blank');
    expect(guide.getAttribute('rel')).toBe('noopener noreferrer');
  });

  it('opens on a click, one panel at a time, and closes on the second click', () => {
    render(tree(answer()));
    fireEvent.click(item('Weekend barbecue'));
    expect(isOpen('Weekend barbecue')).toBe(true);
    expect(screen.getByRole('link', { name: 'See all, Weekend barbecue' })).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Skewers on a grill' })).toBeTruthy();
    fireEvent.click(item('Our sellers'));
    expect(isOpen('Weekend barbecue')).toBe(false);
    expect(isOpen('Our sellers')).toBe(true);
    fireEvent.click(item('Our sellers'));
    expect(isOpen('Our sellers')).toBe(false);
  });

  it('opens for a resting mouse only; a click then keeps it open', () => {
    vi.useFakeTimers();
    render(tree(answer()));
    enter(item('Weekend barbecue'));
    wait(HOVER_OPEN_MS - 1);
    expect(isOpen('Weekend barbecue')).toBe(false);
    wait(1);
    expect(isOpen('Weekend barbecue')).toBe(true);
    fireEvent.click(item('Weekend barbecue'));
    expect(isOpen('Weekend barbecue')).toBe(true);
    leave(bar()!);
    wait(HOVER_CLOSE_MS * 2);
    expect(isOpen('Weekend barbecue')).toBe(true);
    fireEvent.click(item('Weekend barbecue'));
    expect(isOpen('Weekend barbecue')).toBe(false);
  });

  it('closes a panel the mouse opened once the mouse has left', () => {
    vi.useFakeTimers();
    render(tree(answer()));
    enter(item('Weekend barbecue'));
    wait(HOVER_OPEN_MS);
    leave(item('Weekend barbecue'));
    wait(HOVER_CLOSE_MS);
    expect(isOpen('Weekend barbecue')).toBe(false);
  });

  it('does not open a neighbour the mouse crosses on its way down to the panel', () => {
    vi.useFakeTimers();
    render(tree(answer()));
    enter(item('Weekend barbecue'));
    wait(HOVER_OPEN_MS);
    leave(item('Weekend barbecue'), item('Shop by category'));
    pointer(item('Shop by category'), 'pointerover', { to: item('Weekend barbecue') });
    for (let y = 1; y <= 5; y += 1) {
      wait(HOVER_OPEN_MS - 50);
      pointer(item('Shop by category'), 'pointermove', { y });
    }
    expect(isOpen('Weekend barbecue')).toBe(true);
    wait(HOVER_OPEN_MS);
    expect(isOpen('Shop by category')).toBe(true);
  });

  it('never opens over the search suggestions of a buyer who is typing', () => {
    vi.useFakeTimers();
    render(tree(answer()));
    focus(screen.getByRole('combobox'));
    enter(item('Weekend barbecue'));
    wait(HOVER_OPEN_MS * 2);
    expect(isOpen('Weekend barbecue')).toBe(false);
  });

  it('opens while a chosen filter still has the focus', () => {
    vi.useFakeTimers();
    render(
      <>
        <input type="checkbox" aria-label="In stock" />
        {tree(answer())}
      </>,
    );
    focus(screen.getByRole('checkbox'));
    enter(item('Weekend barbecue'));
    wait(HOVER_OPEN_MS);
    expect(isOpen('Weekend barbecue')).toBe(true);
  });

  it('Escape closes it and goes back to its item', () => {
    render(tree(answer()));
    fireEvent.click(item('Weekend barbecue'));
    focus(screen.getByRole('link', { name: 'Steaks' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(isOpen('Weekend barbecue')).toBe(false);
    expect(document.activeElement).toBe(item('Weekend barbecue'));
  });

  it('closes on a click outside, on focus leaving it, on a chosen link and on another page', () => {
    const view = render(tree(answer()));
    const open = () => {
      fireEvent.click(item('Weekend barbecue'));
      expect(isOpen('Weekend barbecue')).toBe(true);
    };
    const closed = () => expect(isOpen('Weekend barbecue')).toBe(false);
    open();
    fireEvent(
      screen.getByRole('button', { name: 'Browse products' }),
      new MouseEvent('pointerdown', { bubbles: true }),
    );
    closed();
    open();
    focus(screen.getByRole('combobox'));
    closed();
    open();
    fireEvent.click(screen.getByRole('link', { name: 'Steaks' }));
    closed();
    open();
    place.path = '/sellers';
    view.rerender(tree(answer()));
    closed();
  });

  it('the dim layer takes the whole tap: it closes on the click, not when the finger lands', () => {
    render(tree(answer()));
    fireEvent.click(item('Weekend barbecue'));
    const layer = document.querySelector('.mm-dim')!;
    fireEvent(layer, new MouseEvent('pointerdown', { bubbles: true }));
    expect(isOpen('Weekend barbecue')).toBe(true);
    expect(layer.hasAttribute('hidden')).toBe(false);
    fireEvent.click(layer);
    expect(isOpen('Weekend barbecue')).toBe(false);
    expect(layer.hasAttribute('hidden')).toBe(true);
  });

  it('gives way to Browse products and to the cart, and stays closed after them', () => {
    render(tree(answer()));
    fireEvent.click(item('Weekend barbecue'));
    fireEvent.click(screen.getByRole('button', { name: 'Browse products' }));
    expect(isOpen('Weekend barbecue')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Browse products' }));
    expect(isOpen('Weekend barbecue')).toBe(false);
    fireEvent.click(item('Weekend barbecue'));
    fireEvent.click(screen.getByText('open cart'));
    expect(isOpen('Weekend barbecue')).toBe(false);
  });

  it('lists the items that do not fit under More and opens their panel from there', () => {
    // The last two items wrap to a second line.
    vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) >= 2 ? 44 : 0;
    });
    render(tree(answer()));
    fireEvent.click(item('More'));
    const more = document.getElementById('mega-more')!;
    expect(within(more).getByRole('link', { name: 'Offers' }).getAttribute('href')).toBe('/offers');
    fireEvent.click(within(more).getByRole('button', { name: 'Our sellers' }));
    expect(isOpen('More')).toBe(false);
    expect(item('More').hasAttribute('data-within')).toBe(true);
    const panel = document.getElementById('mega-sellers')!;
    expect(document.activeElement).toBe(panel);
    expect(within(panel).getByRole('link', { name: 'Sell with us' })).toBeTruthy();
    vi.restoreAllMocks();
  });
});

describe('the menu of the next page', () => {
  const calls = () => vi.mocked(fetch).mock.calls.map(([url]) => url as string);
  const menuCalls = () => calls().filter((url) => url.startsWith('/api/mega-menu'));

  it('is not asked for while every page shows the same one, or none', () => {
    for (const first of [answer(), noMegaMenu('/')]) {
      place.path = '/';
      const view = render(tree(first));
      place.path = '/offers';
      view.rerender(tree(first));
      expect(menuCalls()).toEqual([]);
      view.unmount();
    }
  });

  it('is asked for once pages differ; the menu on screen stays until it comes', async () => {
    let reply: (value: unknown) => void = () => undefined;
    vi.mocked(fetch).mockImplementation(
      () => new Promise((resolve) => (reply = resolve as typeof reply)),
    );
    const first = answer('/', true);
    const view = render(tree(first));
    expect(menuCalls()).toEqual([]);
    place.path = '/c/meat';
    view.rerender(tree(first));
    expect(menuCalls()).toEqual(['/api/mega-menu?path=%2Fc%2Fmeat']);
    expect(bar()).not.toBeNull();
    await settle(() => reply(Response.json({ path: '/c/meat', menu: null, varies: true })));
    await waitFor(() => expect(bar()).toBeNull());
  });

  it('drops the late answer of a page already left', async () => {
    const replies = new Map<string, (value: Response) => void>();
    vi.mocked(fetch).mockImplementation(
      (url) => new Promise((resolve) => replies.set(url as string, resolve)),
    );
    const first = answer('/', true);
    const view = render(tree(first));
    for (const path of ['/offers', '/sellers']) {
      place.path = path;
      view.rerender(tree(first));
    }
    await settle(() => {
      replies.get('/api/mega-menu?path=%2Fsellers')!(Response.json(answer('/sellers', true)));
    });
    await settle(() => {
      replies.get('/api/mega-menu?path=%2Foffers')!(
        Response.json({ path: '/offers', menu: null, varies: true }),
      );
    });
    expect(bar()).not.toBeNull();
  });

  it('checkout never has the bar and asks nothing; it is back on the page after', () => {
    const first = answer('/', false);
    const view = render(tree(first));
    place.path = '/checkout';
    view.rerender(tree(first));
    expect(bar()).toBeNull();
    place.path = '/cart';
    view.rerender(tree(first));
    expect(bar()).not.toBeNull();
    expect(menuCalls()).toEqual([]);
  });
});
