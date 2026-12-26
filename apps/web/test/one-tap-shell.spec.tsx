import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import type { ApiRead } from '../src/storefront/api.ts';
import { SAMPLE_CART_SOURCE, SAMPLE_CHECKOUT } from '../src/storefront/sample-cart.ts';
import { SAMPLE_DELIVERY_LOCATOR } from '../src/storefront/sample-delivery.ts';
import { SAMPLE_CONTENT } from '../src/storefront/sample-home.ts';

// What the shell hands to Google One Tap, the cookie bar and the popup (guest sign-up PR 4.1c), and
// who is asked about it at all.

const seen: { oneTap: unknown; bar: unknown; popup: unknown } = vi.hoisted(() => ({
  oneTap: null,
  bar: null,
  popup: null,
}));
const world: { gpc: boolean; read: unknown; paths: string[] } = vi.hoisted(() => ({
  gpc: false,
  read: null,
  paths: [] as string[],
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined, refresh: () => undefined }),
}));
vi.mock('next/headers', () => ({
  headers: () => Promise.resolve(new Headers(world.gpc ? { 'sec-gpc': '1' } : {})),
}));
vi.mock('../src/storefront/api.ts', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiGet: (path: string) => {
    world.paths.push(path);
    return Promise.resolve(world.read);
  },
}));
vi.mock('../src/one-tap/one-tap.tsx', () => ({
  OneTap: (props: unknown) => ((seen.oneTap = props), null),
}));
vi.mock('../src/consent/consent-bar.tsx', () => ({
  ConsentBar: (props: unknown) => ((seen.bar = props), null),
}));
vi.mock('../src/popup/promo-popup.tsx', () => ({
  PromoPopup: (props: unknown) => ((seen.popup = props), null),
}));
const { StoreShell } = await import('../src/shell/store-shell.tsx');
const { loadOneTapAvailable } = await import('../src/one-tap/one-tap-source.ts');

const MARK = { clientId: 'client-1.apps.googleusercontent.com', nonce: 'n' };
const draw = (google: boolean | undefined, live = true, googleAvailable = true) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreShell
        content={SAMPLE_CONTENT}
        cartSource={SAMPLE_CART_SOURCE}
        locator={SAMPLE_DELIVERY_LOCATOR}
        deliverTo={null}
        consent={{
          personalization: true,
          analytics: false,
          ...(google === undefined ? {} : { google }),
        }}
        googleAvailable={googleAvailable}
        oneTap={MARK}
        signIn={SAMPLE_CHECKOUT.customer}
        live={live}
      >
        <p>page</p>
      </StoreShell>
    </NextIntlClientProvider>,
  );

beforeEach(() => {
  Object.assign(seen, { oneTap: null, bar: null, popup: null });
  Object.assign(world, { gpc: false, read: null, paths: [] });
});

describe('the shell and One Tap', () => {
  it.each([
    [true, { agreed: true, consentPending: false }],
    [false, { agreed: false, consentPending: false }],
    // Not asked yet: the bar asks, and neither One Tap nor a popup comes before the answer.
    [undefined, { agreed: false, consentPending: true }],
  ])('goes by the answer of the buyer: %s', (google, expected) => {
    draw(google);
    expect(seen.oneTap).toEqual({ mark: MARK, ...expected });
    expect(seen.bar).toMatchObject({ googleAvailable: true });
    expect(seen.popup).toMatchObject({ consentPending: expected.consentPending });
  });

  it('asks nobody while it is off, and has no One Tap on the sample site', () => {
    draw(undefined, false, false);
    expect(seen.bar).toMatchObject({ googleAvailable: false });
    expect(seen.popup).toMatchObject({ consentPending: false });
    expect(seen.oneTap).toBeNull();
  });
});

describe('who is asked about it', () => {
  it('nobody with Global Privacy Control, and nobody while it is off or cannot be read', async () => {
    const on: ApiRead<unknown> = { kind: 'ok', body: { googleOneTapClientId: MARK.clientId } };
    world.read = on;
    expect(await loadOneTapAvailable()).toBe(true);
    for (const read of [
      { kind: 'ok', body: { providers: [] } },
      { kind: 'failed' },
      { kind: 'off' },
    ]) {
      world.read = read;
      expect(await loadOneTapAvailable()).toBe(false);
    }
    world.read = on;
    world.paths = [];
    world.gpc = true;
    expect(await loadOneTapAvailable()).toBe(false);
    expect(world.paths).toEqual([]);
  });
});
