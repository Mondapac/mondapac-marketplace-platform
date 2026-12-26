// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import { createTranslator, NextIntlClientProvider } from 'next-intl';
import { NextRequest } from 'next/server';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import messages from '../messages/en.json';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiSendWith: vi.fn() }));
interface Site {
  config: object | null;
  readonly products: Mock;
  readonly product: Mock;
  readonly setDialogOpen: Mock;
}
const site = vi.hoisted((): Site => ({
  config: { imageOrigin: 'https://media.example' },
  products: vi.fn(),
  product: vi.fn(),
  setDialogOpen: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers({ host: 'storefront.localhost:3003' })),
}));
vi.mock('next-intl/server', () => ({
  getLocale: () => Promise.resolve('en'),
  getTranslations: (namespace: string) =>
    Promise.resolve(createTranslator({ locale: 'en', messages, namespace: namespace as 'store' })),
}));
vi.mock('../src/storefront/api.ts', async (original) => ({
  ...(await original<object>()),
  ...api,
}));
vi.mock('../src/storefront/config.ts', async (original) => ({
  ...(await original<object>()),
  storefrontApiConfig: () => site.config,
}));
vi.mock('../src/storefront/catalog.ts', () => ({ findProducts: site.products }));
vi.mock('../src/storefront/product-route.ts', () => ({ productForMetadata: site.product }));
vi.mock('../src/shell/store-context.tsx', () => ({
  useStore: () => ({ layers: {}, setDialogOpen: site.setDialogOpen }),
}));
// The page behind the popup is drawn by its own route, which has its own tests.
vi.mock('../app/(shop)/(home)/page.tsx', () => ({ default: () => <p>home page</p> }));
vi.mock('../app/(shop)/c/[slug]/page.tsx', () => ({ default: () => <p>category page</p> }));
vi.mock('../app/(shop)/p/[id]/page.tsx', () => ({ default: () => <p>product page</p> }));

import PopupPreviewRoute from '../app/(shop)/popup-preview/page.tsx';
import { PopupPreviewStage } from '../src/popup/popup-preview-stage.tsx';
import { popupAnswerOf } from '../src/popup/popup-answer.ts';
import { popupPreviewFrom, popupPreviewToken, previewBackdrop } from '../src/popup/preview-read.ts';
import { carriesModulePictures } from '../src/storefront/picture-market.ts';
import { privacyControlOn } from '../src/storefront/showcase-stats.ts';

// The buyer site's side of the popup preview (popup upgrade PR 2.3): framed by the admin only and
// never cached or indexed; the token is checked before it leaves, sent in a body and taken out of
// the address; the popup shows at once over a real page, again as often as asked, remembers and
// counts nothing, and its button goes nowhere.

const TOKEN = `mpu1_${'a'.repeat(43)}`;
const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const popup = {
  id: ID,
  versionNo: 0,
  format: 'modal',
  eyebrow: null,
  headline: 'Welcome to Mondapac',
  body: 'Fresh groceries from local sellers.',
  ctaLabel: 'Shop now',
  href: '/offers',
  dismissLabel: null,
  image: null,
  trigger: 'delay',
  delaySeconds: 0,
  restDays: null,
  maxViews: 1,
  offerText: '$10 off',
  terms: 'First order only. Min. spend $35.',
} as const;
const read = popupPreviewFrom({ popup, offer: 'live' }, null);
if (read.kind !== 'popup') throw new Error('not a popup');

beforeEach(() => {
  site.config = { imageOrigin: 'https://media.example' };
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn());
  window.history.replaceState(null, '', `/popup-preview?token=${TOKEN}&page=product`);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const stage = (over: Partial<ComponentProps<typeof PopupPreviewStage>> = {}) =>
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <PopupPreviewStage popup={read.popup} offer="live" pageMissing={false} {...over} />
    </NextIntlClientProvider>,
  );

describe('the popup preview on the page', () => {
  it('shows the popup at once, again when asked, and keeps nothing', () => {
    stage();
    expect(screen.getByRole('dialog', { name: 'Welcome to Mondapac' })).toBeTruthy();
    expect(screen.getByText('$10 off')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'No, thanks' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('keeps the button here and says where it leads', () => {
    stage();
    const press = (event: Event) => {
      fireEvent(screen.getByRole('link', { name: 'Shop now' }), event);
      return event.defaultPrevented;
    };
    const link = screen.getByRole('link', { name: 'Shop now' });
    expect(press(createEvent.click(link))).toBe(true);
    expect(screen.getByRole('status', { name: 'Preview' }).textContent).toContain(
      'The button takes buyers to /offers.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show again' }));
    const again = screen.getByRole('link', { name: 'Shop now' });
    const middle = new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true });
    fireEvent(again, middle);
    expect(middle.defaultPrevented).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('says where the picture of a picture-only popup leads', () => {
    const picture = {
      key: ID,
      popupUrl: `/storefront/slide-images/AU/${ID}/popup`,
      width: 900,
      height: 900,
      description: 'Eid Mubarak',
    };
    const design = popupPreviewFrom(
      { popup: { ...popup, layout: 'picture', picture }, offer: 'live' },
      'https://media.example',
    );
    if (design.kind !== 'popup') throw new Error('not a popup');
    stage({ popup: design.popup });
    fireEvent.click(screen.getByRole('link', { name: 'Eid Mubarak' }));
    expect(screen.getByRole('status', { name: 'Preview' }).textContent).toContain(
      'The picture takes buyers to /offers.',
    );
  });

  describe('of a sign-up form (guest sign-up PR 1.1)', () => {
    const form = {
      ...popup,
      layout: 'sign-up',
      eyebrow: null,
      headline: 'Make your next shop easier',
      body: null,
      ctaLabel: null,
      href: null,
      dismissLabel: null,
      image: null,
      offerText: null,
      terms: null,
      signUp: {
        benefits: ['Keep your cart', 'Follow the stores you like'],
        pageNumber: 3,
        holdoutPercent: 50,
      },
    };
    const read = (raw: object) =>
      popupPreviewFrom({ popup: raw, offer: 'none' }, 'https://media.example');
    const open = () => {
      const answer = read(form);
      if (answer.kind !== 'popup') throw new Error('not a popup');
      stage({ popup: answer.popup, offer: 'none' });
    };
    const type = (digits: string) =>
      fireEvent.paste(screen.getByRole('textbox', { name: 'Digit 1 of 6' }), {
        clipboardData: { getData: () => digits },
      });
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

    it('goes through every step and sends nothing', () => {
      open();
      const first = screen.getByRole('dialog', { name: 'Make your next shop easier' });
      expect(document.activeElement).toBe(within(first).getByRole('heading'));
      expect(
        within(first)
          .getAllByRole('listitem')
          .map((row) => row.textContent),
      ).toEqual(['Keep your cart', 'Follow the stores you like']);
      expect(screen.getByRole('link', { name: /^Terms of use/ }).getAttribute('target')).toBe(
        '_blank',
      );
      fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), {
        target: { value: 'nobody' },
      });
      press('Email me a code');
      expect(screen.getByText('Enter an email address like name@example.com.')).toBeTruthy();
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Email' }));
      fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: '' } });
      press('Email me a code');

      const second = screen.getByRole('dialog', { name: 'Enter your code' });
      expect(document.activeElement).toBe(within(second).getByRole('heading'));
      expect(second.textContent).toContain(
        'If a code can be sent to name@example.com, it will arrive shortly.',
      );
      // A press beside the window does not close it any more.
      fireEvent.click(second.parentElement!);
      expect(screen.getByRole('dialog')).toBe(second);
      type('000000');
      expect(screen.getByRole('alert').textContent).toBe(
        'That code is not right. You have 4 tries left.',
      );
      expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Digit 1 of 6' }));
      type('482110');

      expect(screen.getByRole('dialog', { name: 'Welcome to Mondapac' })).toBeTruthy();
      expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false);
      press('Create account');
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getByRole('status', { name: 'Preview' }).textContent).toContain(
        'The preview made none.',
      );
      press('Show again');
      expect(screen.getByRole('dialog', { name: 'Make your next shop easier' })).toBeTruthy();
      expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
    });

    it('goes on without submitting a form, which the frame of the admin does not allow', () => {
      open();
      const submits = vi.fn();
      document.addEventListener('submit', submits);
      press('Email me a code');
      type('12345');
      press('Continue');
      expect(screen.getByRole('alert').textContent).toBe('Enter the 6 digits from the email.');
      type('123456');
      press('Create account');
      expect(screen.queryByRole('dialog')).toBeNull();
      document.removeEventListener('submit', submits);
      expect(submits).not.toHaveBeenCalled();
    });

    it('closes by its label, by Esc on every step, and says where the password goes', () => {
      open();
      press('Keep browsing');
      expect(screen.queryByRole('dialog')).toBeNull();
      press('Show again');
      press('Email me a code');
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(screen.queryByRole('dialog')).toBeNull();
      press('Show again');
      press('Email me a code');
      type('123');
      press('Change email');
      press('Email me a code');
      // What was typed for the first address is gone.
      for (const box of screen.getAllByRole('textbox')) {
        expect((box as HTMLInputElement).value).toBe('');
      }
      press('Use password instead');
      expect(screen.getByRole('status', { name: 'Preview' }).textContent).toContain(
        'The log-in window opens here',
      );
    });

    it('has its discount with the terms under it, and says how buyers get it without', () => {
      const answer = read({ ...form, offerText: '$10 off', terms: 'First order only.' });
      if (answer.kind !== 'popup') throw new Error('not a popup');
      for (const [offer, said] of [
        ['hidden', 'or it is not the approved one'],
        ['missing', 'The first-order discount is off'],
        ['unavailable', 'could not be read just now'],
      ] as const) {
        stage({ popup: answer.popup, offer });
        expect(screen.getByRole('status', { name: 'Preview' }).textContent).toContain(said);
        cleanup();
      }
      stage({ popup: answer.popup, offer: 'live' });
      const dialog = screen.getByRole('dialog', { name: 'Make your next shop easier' });
      const words = (dialog.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((each) => document.getElementById(each)?.textContent);
      expect(words).toEqual(['$10 off', 'First order only.']);
      press('Email me a code');
      expect(screen.getByRole('dialog').textContent).not.toContain('$10 off');
    });

    it('is checked like any popup, for the preview and for buyers', () => {
      for (const raw of [
        { ...form, headline: null },
        { ...form, format: 'top-bar' },
        { ...form, signUp: undefined },
        { ...form, signUp: { benefits: ['a', 'b', 'c', 'd'] } },
        { ...form, signUp: { benefits: ['<b>a</b>'] } },
      ]) {
        expect(read(raw).kind).toBe('failed');
      }
      // Buyers get it beside the three popups of an answer, and one from a newer API takes no place.
      const promos = ['1', '2', '3'].map((n) => ({ ...popup, id: ID.slice(0, -1) + n }));
      const served = { ...form, trigger: 'page-number', delaySeconds: 2 };
      const read4 = (first: object) =>
        popupAnswerOf({ popups: [first, ...promos] }, 'https://media.example').popups;
      expect(read4(served).map((each) => each.id.at(-1))).toEqual(['e', '1', '2', '3']);
      expect(read4(served)[0]).toMatchObject({ signUp: true, pageNumber: 3, holdoutPercent: 50 });
      expect(read4({ ...served, layout: 'quiz' })).toHaveLength(3);
      for (const bad of [{ pageNumber: 1 }, { pageNumber: null }, { holdoutPercent: 51 }]) {
        const signUp = { ...form.signUp, ...bad };
        expect(read4({ ...served, signUp })).toHaveLength(3);
      }
    });
  });

  it('takes the token out of the address', () => {
    stage();
    expect(window.location.pathname + window.location.search).toBe('/popup-preview');
  });

  it('says what buyers do not get', () => {
    stage({ offer: 'hidden', pageMissing: true });
    const text = screen.getByRole('status', { name: 'Preview' }).textContent;
    expect(text).toContain('Only you can see this.');
    expect(text).toContain('Buyers cannot use this offer now, so they do not see this popup.');
    expect(text).toContain('this is the home page');
  });

  it('never counts the real page behind the popup', () => {
    expect(privacyControlOn({})).toBe(true);
    window.history.replaceState(null, '', '/');
    expect(privacyControlOn({})).toBe(false);
  });
});

describe('the popup preview read', () => {
  const open = async (query: Record<string, string>) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        {await PopupPreviewRoute({ searchParams: Promise.resolve(query) })}
      </NextIntlClientProvider>,
    );

  it('spends the token in a body and draws the popup over the page', async () => {
    api.apiSendWith.mockResolvedValue({ kind: 'ok', body: { popup, offer: 'none' } });
    await open({ token: TOKEN });
    expect(api.apiSendWith).toHaveBeenCalledTimes(1);
    expect(api.apiSendWith.mock.calls[0]!.slice(2)).toEqual([
      'storefront/popup-preview',
      { method: 'POST', body: { token: TOKEN } },
    ]);
    expect(screen.getByText('home page')).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Welcome to Mondapac' })).toBeTruthy();
  });

  it('sends the language and the popup of its address, and nothing that is not one', async () => {
    api.apiSendWith.mockResolvedValue({ kind: 'ok', body: { popup, offer: 'none' } });
    await open({ token: TOKEN, language: 'fa', popup: ID });
    cleanup();
    await open({ token: TOKEN, language: '../x', popup: 'x' });
    const bodies = api.apiSendWith.mock.calls.map((call) => (call[3] as { body: object }).body);
    expect(bodies).toEqual([
      { token: TOKEN, language: 'fa', popupId: ID },
      { token: TOKEN, language: 'en' },
    ]);
  });

  it('says the link has ended, or that it failed, and asks nothing for a malformed token', async () => {
    await open({ token: 'mpp1_x' });
    expect(api.apiSendWith).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'This preview has ended' })).toBeTruthy();
    cleanup();
    api.apiSendWith.mockResolvedValue({ kind: 'failed', code: 'storefront.preview-invalid' });
    await open({ token: TOKEN });
    expect(screen.getByRole('heading', { name: 'This preview has ended' })).toBeTruthy();
    cleanup();
    api.apiSendWith.mockResolvedValue({ kind: 'failed', code: 'other' });
    await open({ token: TOKEN });
    expect(screen.getByText(/could not be loaded/u)).toBeTruthy();
  });

  it('trusts neither the token nor the answer', () => {
    expect(popupPreviewToken(TOKEN)).toBe(TOKEN);
    for (const bad of [undefined, [TOKEN], '', `${TOKEN}x`, TOKEN.replace('mpu1', 'mpp1')]) {
      expect(popupPreviewToken(bad)).toBeNull();
    }
    expect(popupPreviewFrom({ popup, offer: 'odd' }, null)).toEqual({ kind: 'failed' });
    expect(
      popupPreviewFrom({ popup: { ...popup, href: 'https://x.example' }, offer: 'none' }, null),
    ).toEqual({ kind: 'failed' });
    expect(popupPreviewFrom(null, null)).toEqual({ kind: 'failed' });
    // The Market check on library pictures covers this read too.
    expect(carriesModulePictures('storefront/popup-preview')).toBe(true);
  });
});

describe('the page behind the popup', () => {
  const row = (n: number, slug: string, over: object = {}) => ({
    id: ID.replace(/0e$/u, `0${n}`),
    parentId: null,
    slug,
    name: slug,
    inMenu: true,
    ...over,
  });
  const tree = (...categories: object[]) =>
    api.apiGet.mockResolvedValue({ kind: 'ok', body: { categories } });

  it('finds the category asked for, or the first with something to show', async () => {
    tree(
      row(1, 'hidden', { inMenu: false, hasLiveProducts: true }),
      row(2, 'empty', { hasLiveProducts: false }),
      row(3, 'meat', { hasLiveProducts: true }),
    );
    expect(await previewBackdrop('category', undefined)).toEqual({
      kind: 'category',
      slug: 'meat',
    });
    expect(await previewBackdrop('category', row(2, '').id)).toEqual({
      kind: 'category',
      slug: 'empty',
    });
    expect(await previewBackdrop('category', ID)).toEqual({ kind: 'home', missing: true });
    api.apiGet.mockResolvedValue({ kind: 'failed' });
    expect(await previewBackdrop('category', ID)).toEqual({ kind: 'home', missing: true });
  });

  it("uses the product page's own address, or the home page", async () => {
    site.product.mockResolvedValue({ id: ID, name: 'Ajwa dates' });
    site.products.mockResolvedValue({ items: [{ id: ID }] });
    const segment = `ajwa-dates-${ID}`;
    expect(await previewBackdrop('product', ID)).toEqual({ kind: 'product', segment });
    expect(await previewBackdrop('product', undefined)).toEqual({ kind: 'product', segment });
    site.products.mockRejectedValue(new Error('down'));
    expect(await previewBackdrop('product', undefined)).toEqual({ kind: 'home', missing: true });
    expect(await previewBackdrop('checkout', ID)).toEqual({ kind: 'home', missing: false });
  });
});

describe('the popup preview route', () => {
  it('is private, no-store, noindex and referrer-free, framed by the admin alone', async () => {
    vi.stubEnv('PAGE_PREVIEW_FRAME_ORIGINS', 'AU=http://admin.localhost:3002');
    const { parseStorefrontApiConfig } = await import('../src/storefront/config.ts');
    site.config = parseStorefrontApiConfig({
      API_BASE_URL: 'http://localhost:3000',
      STOREFRONT_HOSTS: 'http://storefront.localhost:3003=AU',
    });
    const { proxy } = await import('../proxy.ts');
    const answer = await proxy(
      new NextRequest(`http://storefront.localhost:3003/popup-preview?token=${TOKEN}`, {
        headers: { host: 'storefront.localhost:3003' },
      }),
    );
    expect(answer.headers.get('Content-Security-Policy')).toContain(
      'frame-ancestors http://admin.localhost:3002;',
    );
    expect(answer.headers.get('Cache-Control')).toBe('private, no-store');
    expect(answer.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(answer.headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
  });
});
