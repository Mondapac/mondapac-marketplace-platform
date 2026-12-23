// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { keyOf } from '../src/popup/popup-memory.ts';
import { PromoPopup } from '../src/popup/promo-popup.tsx';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const store = vi.hoisted(() => ({
  state: {
    browseOpen: false,
    megaOpen: null as string | null,
    megaDrawerOpen: false,
    searchOpen: false,
    filtersOpen: false,
    cartOpen: false,
    loginOpen: false,
    accountOpen: false,
    deliverOpen: false,
    dialogOpen: false,
    setDialogOpen: vi.fn(),
  },
}));
vi.mock('../src/shell/store-context.tsx', () => ({ useStore: () => store.state }));

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
/** What `/api/popup` answers: a checked popup, absent fields left out (src/popup/popup-answer.ts). */
const popup = {
  id: ID,
  versionNo: 1,
  format: 'modal',
  eyebrow: 'Welcome offer',
  headline: 'Your first order, on us',
  ctaLabel: 'Shop now',
  href: '/offers',
  trigger: 'delay',
  delaySeconds: 0,
  restDays: 7,
  maxViews: 3,
};

/** Lets the read answer, the effects run and the trigger's timer fire (act holds effects back until it ends). */
async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
  }
}

function answer(body: unknown) {
  return vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status: 200 })));
}

beforeEach(() => {
  nav.pathname = '/';
  window.localStorage.clear();
  window.sessionStorage.clear();
  store.state.setDialogOpen.mockClear();
  store.state.megaOpen = null;
  for (const [key, value] of Object.entries(store.state)) {
    if (typeof value === 'boolean') (store.state as Record<string, unknown>)[key] = false;
  }
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const view = (consentPending = false) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <PromoPopup consentPending={consentPending} />
    </NextIntlClientProvider>,
  );

async function shown(consentPending = false) {
  vi.stubGlobal('fetch', answer({ popup }));
  const result = view(consentPending);
  await settle();
  return result;
}

describe('the promotion popup', () => {
  it('shows a named dialog, remembers the view and counts one popup per visit', async () => {
    await shown();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Your first order, on us' })).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? '{}')).toMatchObject({ views: 1 });
    expect(window.sessionStorage.getItem('mp-popup-visit')).toBe('1');
    expect(store.state.setDialogOpen).toHaveBeenCalledWith(true);
  });

  it('waits while a mega menu panel is open, but stays when one opens later', async () => {
    store.state.megaOpen = 'item';
    const result = await shown();
    expect(screen.queryByRole('dialog')).toBeNull();
    const again = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromoPopup consentPending={false} />
      </NextIntlClientProvider>
    );
    store.state.megaOpen = null;
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    store.state.megaOpen = 'item';
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('waits while the phone mega menu drawer is open, and gives way when it opens', async () => {
    store.state.megaDrawerOpen = true;
    const result = await shown();
    expect(screen.queryByRole('dialog')).toBeNull();
    const again = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromoPopup consentPending={false} />
      </NextIntlClientProvider>
    );
    store.state.megaDrawerOpen = false;
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Like Browse products, the drawer takes the place of a popup already shown.
    store.state.megaDrawerOpen = true;
    result.rerender(again());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes with the button, remembers the close and rests', async () => {
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(
      (JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? '{}') as { closedAt?: unknown })
        .closedAt,
    ).toBeTypeOf('number');
  });

  it('closes with Esc, "No, thanks" and a click on the backdrop', async () => {
    await shown();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
    await shown();
    fireEvent.click(screen.getByRole('button', { name: 'No, thanks' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
    const { container } = await shown();
    fireEvent.click(container.ownerDocument.querySelector('.pu-scrim')!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the button goes to its path and the popup never returns', async () => {
    await shown();
    const link = screen.getByRole('link', { name: 'Shop now' });
    expect(link.getAttribute('href')).toBe('/offers');
    fireEvent.click(link);
    expect(JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? '{}')).toMatchObject({
      clicked: true,
    });
  });

  it('stays away while the cookie bar is up, and after it was closed within its rest', async () => {
    await shown(true);
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    window.localStorage.setItem(
      keyOf(ID),
      JSON.stringify({
        views: 1,
        closedAt: Date.now(),
        clicked: false,
        keepUntil: Date.now() + 1e9,
      }),
    );
    window.sessionStorage.clear();
    await shown();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for no popup on a page without a kind', async () => {
    nav.pathname = '/checkout';
    const fetchMock = answer({ popup });
    vi.stubGlobal('fetch', fetchMock);
    view();
    await settle();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows nothing when the read fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('down'))),
    );
    view();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a sheet dragged down by its handle closes, a short drag does not', async () => {
    Element.prototype.setPointerCapture = vi.fn();
    const { container } = await shown();
    const handle = container.ownerDocument.querySelector('.pu-handle')!;
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', clientY: 100 });
    fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 130 });
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'touch', clientY: 130 });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    fireEvent.pointerDown(handle, { pointerId: 1, pointerType: 'touch', clientY: 100 });
    fireEvent.pointerMove(handle, { pointerId: 1, pointerType: 'touch', clientY: 200 });
    fireEvent.pointerUp(handle, { pointerId: 1, pointerType: 'touch', clientY: 200 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a top bar is a region, not a dialog', async () => {
    vi.stubGlobal('fetch', answer({ popup: { ...popup, format: 'top-bar' } }));
    view();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Offer' })).toBeTruthy();
    expect(document.documentElement.dataset.popupBar).toBe('open');
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(document.documentElement.dataset.popupBar).toBeUndefined();
    expect(store.state.setDialogOpen).not.toHaveBeenCalled();
  });
});
