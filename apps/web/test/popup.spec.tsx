// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { keyOf, REST_KEY } from '../src/popup/popup-memory.ts';
import { PromoPopup } from '../src/popup/promo-popup.tsx';
import { LAYER_RULES, type OpenLayers } from '../src/shell/open-layers.ts';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

const store = vi.hoisted(() => ({
  state: {
    layers: {} as OpenLayers,
    cart: {},
    cartReady: true,
    setDialogOpen: vi.fn(),
  },
}));
vi.mock('../src/shell/store-context.tsx', () => ({ useStore: () => store.state }));

/** One layer open, or none. */
const only = (open: keyof OpenLayers | null) =>
  Object.fromEntries(
    Object.keys(LAYER_RULES).map((layer) => [layer, layer === open]),
  ) as unknown as OpenLayers;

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
  store.state.layers = only(null);
  store.state.cart = {};
  store.state.cartReady = true;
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
  vi.stubGlobal('fetch', answer({ popups: [popup] }));
  const result = view(consentPending);
  await settle();
  return result;
}

describe('the promotion popup', () => {
  it('gives a phone its own picture and every other screen the main one', async () => {
    const image = {
      src: '/placeholders/fruits.jpg',
      alt: 'Fruit',
      decorative: false,
      phone: { src: '/placeholders/apple.jpg', alt: 'Fruit' },
    };
    vi.stubGlobal('fetch', answer({ popups: [{ ...popup, image }] }));
    view();
    await settle();
    const drawn = screen.getByRole('img', { name: 'Fruit' });
    expect(drawn.getAttribute('src')).toBe('/placeholders/fruits.jpg');
    expect(drawn.className).toBe('pu-img');
    const sources = [...drawn.parentElement!.querySelectorAll('source')];
    expect(sources.map((s) => [s.media, s.getAttribute('srcset')])).toEqual([
      ['(max-width: 699.98px)', '/placeholders/apple.jpg'],
    ]);
  });

  it('shows a named dialog, remembers the view and counts one popup per visit', async () => {
    await shown();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Your first order, on us' })).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? '{}')).toMatchObject({ views: 1 });
    expect(window.sessionStorage.getItem('mp-popup-visit')).toBe('1');
    expect(store.state.setDialogOpen).toHaveBeenCalledWith(true);
  });

  it('asks for no popup inside a frame: an admin preview is not a buyer', async () => {
    vi.stubGlobal('top', {});
    await shown();
    expect(fetch).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it("rests as many days after any close as the Market's setting says", async () => {
    const closedAt = Date.now() - 3 * 24 * 60 * 60 * 1000;
    window.localStorage.setItem(REST_KEY, JSON.stringify({ closedAt }));
    vi.stubGlobal('fetch', answer({ popups: [popup], globalRestDays: 5 }));
    view();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', answer({ popups: [popup], globalRestDays: 2 }));
    view();
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('waits for an empty cart only where the Market says so, and stays when one is filled', async () => {
    const page = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromoPopup consentPending={false} />
      </NextIntlClientProvider>
    );
    vi.stubGlobal('fetch', answer({ popups: [popup], holdWithCart: true }));
    store.state.cartReady = false;
    const result = render(page());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    store.state.cartReady = true;
    store.state.cart = { rice: { quantity: 1 } };
    result.rerender(page());
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    store.state.cart = {};
    result.rerender(page());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    store.state.cart = { rice: { quantity: 1 } };
    result.rerender(page());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
    await shown();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('waits while a mega menu panel is open, but stays when one opens later', async () => {
    store.state.layers = only('megaPanel');
    const result = await shown();
    expect(screen.queryByRole('dialog')).toBeNull();
    const again = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromoPopup consentPending={false} />
      </NextIntlClientProvider>
    );
    store.state.layers = only(null);
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    store.state.layers = only('megaPanel');
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('waits while the phone mega menu drawer is open, and gives way when it opens', async () => {
    store.state.layers = only('megaDrawer');
    const result = await shown();
    expect(screen.queryByRole('dialog')).toBeNull();
    const again = () => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <PromoPopup consentPending={false} />
      </NextIntlClientProvider>
    );
    store.state.layers = only(null);
    result.rerender(again());
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
    // Like Browse products, the drawer takes the place of a popup already shown.
    store.state.layers = only('megaDrawer');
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
    const fetchMock = answer({ popups: [popup] });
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
    vi.stubGlobal('fetch', answer({ popups: [{ ...popup, format: 'top-bar' }] }));
    view();
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('region', { name: 'Offer' }).dataset.align).toBe('center');
    expect(document.documentElement.dataset.popupBar).toBe('open');
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(document.documentElement.dataset.popupBar).toBeUndefined();
    expect(store.state.setDialogOpen).not.toHaveBeenCalled();
  });

  it('stands at the start of the line when the admin chose so', async () => {
    const bar = { ...popup, format: 'top-bar', alignment: 'start' };
    vi.stubGlobal('fetch', answer({ popups: [bar] }));
    view();
    await settle();
    expect(screen.getByRole('region', { name: 'Offer' }).dataset.align).toBe('start');
  });

  const OTHER = '1f8fad5b-d9cb-469f-a165-70867728950e';
  const second = { ...popup, id: OTHER, headline: 'Free delivery this weekend' };
  const offered = {
    ...popup,
    offerText: '$10 off',
    terms: 'First order only · Min. spend $35.',
  };

  it('shows the next ranked popup when the first was closed, after the global rest', async () => {
    const DAY = 24 * 60 * 60 * 1000;
    window.localStorage.setItem(
      keyOf(ID),
      JSON.stringify({
        views: 1,
        closedAt: Date.now(),
        clicked: false,
        keepUntil: Date.now() + 1e10,
      }),
    );
    window.localStorage.setItem(REST_KEY, JSON.stringify({ closedAt: Date.now() }));
    vi.stubGlobal('fetch', answer({ popups: [popup, second] }));
    view();
    await settle();
    // Inside the 2-day rest after any close: no popup at all.
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.setItem(REST_KEY, JSON.stringify({ closedAt: Date.now() - 2 * DAY - 1 }));
    view();
    await settle();
    expect(screen.getByRole('heading', { name: 'Free delivery this weekend' })).toBeTruthy();
  });

  it('skips a used popup without a rest, and starts the rest on any close', async () => {
    window.localStorage.setItem(
      keyOf(ID),
      JSON.stringify({ views: 1, closedAt: null, clicked: true, keepUntil: Date.now() + 1e10 }),
    );
    vi.stubGlobal('fetch', answer({ popups: [popup, second] }));
    view();
    await settle();
    expect(screen.getByRole('heading', { name: 'Free delivery this weekend' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'No, thanks' }));
    expect(
      (JSON.parse(window.localStorage.getItem(REST_KEY) ?? '{}') as { closedAt?: unknown })
        .closedAt,
    ).toBeTypeOf('number');
  });

  it('the button does not start the global rest', async () => {
    await shown();
    fireEvent.click(screen.getByRole('link', { name: 'Shop now' }));
    expect(window.localStorage.getItem(REST_KEY)).toBeNull();
  });

  it('shows the offer and its terms below the buttons, and describes the dialog with them', async () => {
    vi.stubGlobal('fetch', answer({ popups: [offered] }));
    view();
    await settle();
    const dialog = screen.getByRole('dialog');
    expect(screen.getByText('$10 off')).toBeTruthy();
    const terms = screen.getByText('First order only · Min. spend $35.');
    // The terms sit in the part that never scrolls, after the button and "No, thanks".
    expect(terms.closest('.pu-foot')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Shop now' }).closest('.pu-foot')).not.toBeNull();
    expect(screen.getByRole('heading').closest('.pu-scroll')).not.toBeNull();
    expect(dialog.getAttribute('aria-describedby')).toBe('pu-offer pu-terms');
  });

  it('describes a dialog without an offer by its text only, or not at all', async () => {
    vi.stubGlobal('fetch', answer({ popups: [{ ...popup, body: 'Fresh from local sellers.' }] }));
    view();
    await settle();
    expect(screen.getByRole('dialog').getAttribute('aria-describedby')).toBe('pu-body');
    expect(screen.queryByText('$10 off')).toBeNull();
    cleanup();
    window.sessionStorage.clear();
    window.localStorage.clear();
    await shown();
    expect(screen.getByRole('dialog').hasAttribute('aria-describedby')).toBe(false);
  });

  it('a top bar shows the offer and the terms, and "Details" only when the terms are long', async () => {
    vi.stubGlobal('fetch', answer({ popups: [{ ...offered, format: 'top-bar' }] }));
    view();
    await settle();
    const region = screen.getByRole('region', { name: 'Offer' });
    expect(region.textContent).toContain('$10 off');
    expect(region.textContent).toContain('First order only · Min. spend $35.');
    // jsdom lays nothing out, so the terms fit: no "Details".
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('a top bar with terms over two lines opens them whole with "Details"; Esc or a press outside closes', async () => {
    const height = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(80);
    const client = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(36);
    vi.stubGlobal('fetch', answer({ popups: [{ ...offered, format: 'top-bar' }] }));
    view();
    await settle();
    const details = screen.getByRole('button', { name: 'Details' });
    expect(details.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(details);
    expect(details.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByRole('note', { name: 'Offer terms' }).textContent).toBe(
      'First order only · Min. spend $35.',
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('note')).toBeNull();
    // A press inside the panel keeps it; a press elsewhere on the page closes it.
    fireEvent.click(details);
    fireEvent.pointerDown(screen.getByRole('note'));
    expect(screen.getByRole('note')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('note')).toBeNull();
    height.mockRestore();
    client.mockRestore();
  });
});

describe('a picture-only popup', () => {
  const picture = (id: string) => `https://media.example/storefront/slide-images/AU/${id}`;
  const poster = {
    id: ID,
    versionNo: 1,
    format: 'modal',
    design: {
      src: `${picture(ID)}/popup`,
      alt: 'Eid Mubarak from Mondapac',
      ratio: 4 / 3,
      set: { srcSet: `${picture(ID)}/popup 1200w`, sources: [] },
      phone: { src: `${picture(ID)}/mobile`, alt: 'Eid Mubarak from Mondapac' },
    },
    href: '/offers',
    trigger: 'delay',
    delaySeconds: 0,
    restDays: 7,
    maxViews: 3,
  };
  const open = async (over: object = {}) => {
    vi.stubGlobal('fetch', answer({ popups: [{ ...poster, ...over }] }));
    view();
    await settle();
    return screen.getByRole('dialog', { name: 'Eid Mubarak from Mondapac' });
  };

  it('is one picture that is the link, with the close button first and nothing else', async () => {
    const dialog = await open();
    expect(dialog.closest('.pu-centred')).toBeTruthy();
    expect(dialog.querySelector('.pu-handle')).toBeNull();
    const close = screen.getByRole('button', { name: 'Close offer' });
    expect(document.activeElement).toBe(close);
    const link = screen.getByRole('link', { name: 'Eid Mubarak from Mondapac' });
    expect(link.getAttribute('href')).toBe('/offers');
    expect([...dialog.querySelectorAll('a, button')]).toEqual([close, link]);
    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
    expect(dialog.querySelector('source')?.getAttribute('srcset')).toBe(`${picture(ID)}/mobile`);
  });

  it('counts a press on the picture as used, so it never returns', async () => {
    await open();
    const link = screen.getByRole('link');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(keyOf(ID)) ?? '{}')).toHaveProperty('clicked');
  });

  it('without a page is an announcement: no link', async () => {
    await open({ href: undefined });
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByRole('img', { name: 'Eid Mubarak from Mondapac' })).toBeTruthy();
  });

  it('writes the terms of its offer under the picture, and closes with "Not now"', async () => {
    const terms = 'First order only · Min. spend $35.';
    const dialog = await open({ offerText: '$10 off', terms, dismissLabel: 'Not now' });
    expect(dialog.getAttribute('aria-describedby')).toBe('pu-terms');
    expect(document.getElementById('pu-terms')?.textContent).toBe(terms);
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.getItem(REST_KEY)).not.toBeNull();
  });
});
