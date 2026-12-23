// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { AssistantSetup } from '../src/assistant/assistant.ts';
import { AssistantWidget } from '../src/assistant/assistant-widget.tsx';
import { keyOf, REST_KEY } from '../src/popup/popup-memory.ts';
import { PromoPopup } from '../src/popup/promo-popup.tsx';
import { PhotoZoom } from '../src/product/photo-zoom.tsx';
import { PhotoViewer } from '../src/reviews/review-photo-ui.tsx';
import { PageFrame } from '../src/shell/page-frame.tsx';
import { StoreProvider, useStore } from '../src/shell/store-context.tsx';

// The popup against the real store: every panel, a page window and the assistant's chat.

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useRouter: () => ({ push: vi.fn() }),
}));

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const popup = {
  id: ID,
  versionNo: 1,
  headline: 'Your first order, on us',
  ctaLabel: 'Shop now',
  href: '/offers',
  trigger: 'delay',
  delaySeconds: 0,
  restDays: 7,
  maxViews: 3,
};
const SETUP: AssistantSetup = {
  chatUrl: '/api/assistant',
  csrfToken: null,
  supportEmail: 'help@example.com',
  guestsAllowed: true,
  welcomeText: null,
  retentionDays: 30,
};

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return null;
}

async function settle() {
  for (let i = 0; i < 3; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

interface TreeOptions {
  readonly zoom?: number | null;
  readonly review?: number | null;
  readonly assistant?: boolean;
  readonly consent?: boolean;
}
const tree = (options: TreeOptions) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>
      <Probe />
      <PageFrame>
        <p>page</p>
        <PhotoZoom name="Rice" photos={[]} start={options.zoom ?? null} onClose={() => undefined} />
        <PhotoViewer
          photos={[]}
          url={() => undefined}
          start={options.review ?? null}
          onClose={() => undefined}
        />
      </PageFrame>
      <PromoPopup consentPending={options.consent ?? false} />
      {options.assistant === false ? null : <AssistantWidget setup={SETUP} />}
    </StoreProvider>
  </NextIntlClientProvider>
);

const popupOnScreen = () => screen.queryByRole('heading', { name: popup.headline }) !== null;
const inert = () => document.querySelector('.frame')!.hasAttribute('inert');

beforeEach(() => {
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  window.localStorage.clear();
  window.sessionStorage.clear();
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function serve(format: 'modal' | 'top-bar', delaySeconds = 0) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(Response.json({ popups: [{ ...popup, format, delaySeconds }] }))),
  );
}

const PANELS = [
  ['the phone menu drawer', (on: boolean) => store.setMegaDrawerOpen(on)],
  ['Browse products', (on: boolean) => store.setBrowseOpen(on)],
  ['search', (on: boolean) => store.setSearchOpen(on)],
  ['the filters', (on: boolean) => store.setFiltersOpen(on)],
  ['the cart', (on: boolean) => store.setCartOpen(on)],
  ['log in', (on: boolean) => store.setLoginOpen(on)],
  ['the account menu', (on: boolean) => store.setAccountOpen(on)],
  ['Deliver to', (on: boolean) => store.setDeliverOpen(on)],
  ["a page's dialog", (on: boolean) => store.setDialogOpen(on)],
  ['the assistant', (on: boolean) => store.setAssistantOpen(on)],
] as const;

describe('the popup and the other layers', () => {
  it.each(PANELS)('%s holds a closed popup and takes an open bar away', async (_name, set) => {
    serve('top-bar');
    render(tree({}));
    act(() => set(true));
    await settle();
    expect(popupOnScreen()).toBe(false);
    act(() => set(false));
    await settle();
    expect(popupOnScreen()).toBe(true);
    act(() => set(true));
    await settle();
    expect(popupOnScreen()).toBe(false);
    // The buyer did not close it: no rest, for this popup or for all of them.
    expect(JSON.parse(window.localStorage.getItem(keyOf(ID))!)).toMatchObject({
      views: 1,
      closedAt: null,
    });
    expect(window.localStorage.getItem(REST_KEY)).toBeNull();
  });

  it('the mega menu panel holds a closed popup but leaves an open one', async () => {
    serve('top-bar');
    render(tree({}));
    act(() => store.setMegaOpen('item'));
    await settle();
    expect(popupOnScreen()).toBe(false);
    act(() => store.setMegaOpen(null));
    await settle();
    expect(popupOnScreen()).toBe(true);
    act(() => store.setMegaOpen('item'));
    await settle();
    expect(popupOnScreen()).toBe(true);
    expect(store.megaOpen).toBe('item');
  });

  it('the cookie bar holds a closed popup but leaves an open one', async () => {
    serve('top-bar');
    const { rerender } = render(tree({ consent: true }));
    await settle();
    expect(popupOnScreen()).toBe(false);
    rerender(tree({ consent: false }));
    await settle();
    expect(popupOnScreen()).toBe(true);
    rerender(tree({ consent: true }));
    await settle();
    expect(popupOnScreen()).toBe(true);
  });

  it('a modal popup covers the page as its dialog, without closing itself', async () => {
    serve('modal');
    render(tree({}));
    await settle();
    expect(popupOnScreen()).toBe(true);
    expect(store.dialogOpen).toBe(true);
    expect(inert()).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close offer' }));
    expect(store.dialogOpen).toBe(false);
    expect(inert()).toBe(false);
  });

  it('a modal popup leaves when a panel opens over it, and gives the page back', async () => {
    serve('modal');
    render(tree({}));
    await settle();
    act(() => store.setLoginOpen(true));
    await settle();
    expect(popupOnScreen()).toBe(false);
    expect(store.dialogOpen).toBe(false);
    act(() => store.setLoginOpen(false));
    expect(inert()).toBe(false);
  });

  it.each(['zoom', 'review'] as const)(
    'an enlarged photo (%s) holds the popup without touching the page frame',
    async (window) => {
      serve('modal');
      const { rerender } = render(tree({ [window]: 0 }));
      await settle();
      expect(popupOnScreen()).toBe(false);
      expect(inert()).toBe(false);
      rerender(tree({ [window]: null }));
      await settle();
      expect(popupOnScreen()).toBe(true);
    },
  );

  it('waits for a chat opened from the launcher, leaves the page usable, and shows after it', async () => {
    serve('modal');
    render(tree({}));
    fireEvent.click(screen.getByRole('button', { name: 'Ask the assistant' }));
    await settle();
    expect(popupOnScreen()).toBe(false);
    expect(inert()).toBe(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    await settle();
    expect(store.assistantOpen).toBe(false);
    expect(popupOnScreen()).toBe(true);
  });

  it('starts the whole delay again after the chat closes', async () => {
    vi.useFakeTimers();
    const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    serve('modal', 5);
    render(tree({}));
    await pass(3000);
    act(() => store.setAssistantOpen(true));
    await pass(20_000);
    expect(popupOnScreen()).toBe(false);
    act(() => store.setAssistantOpen(false));
    await pass(4900);
    expect(popupOnScreen()).toBe(false);
    await pass(200);
    expect(popupOnScreen()).toBe(true);
  });

  it('an open chat whose widget goes away no longer holds the popup', async () => {
    serve('modal');
    const { rerender } = render(tree({}));
    act(() => store.setAssistantOpen(true));
    await settle();
    expect(popupOnScreen()).toBe(false);
    rerender(tree({ assistant: false }));
    await settle();
    expect(store.assistantOpen).toBe(false);
    expect(popupOnScreen()).toBe(true);
  });
});
