// @vitest-environment jsdom
// Language module phase 2: the storefront reads right to left. Prices, order numbers, phone
// numbers and postcodes stay left-to-right islands; arrows mirror; content of unknown language
// finds its own direction; the sheet keeps physical left/right only where it means a screen edge.
import { readFileSync } from 'node:fs';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { AccountArea } from '../src/account/account-area.tsx';
import { AccountOrders } from '../src/account/orders.tsx';
import { formatMoney } from '../src/format/money.ts';
import { ltr } from '../src/i18n/bidi.ts';
import { Icon } from '../src/icons/icon.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { SAMPLE_CART_SOURCE } from '../src/storefront/sample-cart.ts';
import { loadAccount } from '../src/storefront/source.ts';

vi.mock('next/navigation', () => ({
  usePathname: () => '/account/orders',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
}));

beforeEach(() => {
  window.matchMedia = (() => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const LRI = '⁦';
const PDI = '⁩';

const sheet = (path: string): string =>
  readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const SHEETS = {
  globals: sheet('../app/globals.css'),
  reviews: sheet('../src/reviews/reviews.css'),
  storeImages: sheet('../src/seller/store-images.css'),
};

describe('left-to-right islands on a right-to-left page', () => {
  it('isolates the text in Persian and Arabic, also from the request tag, and leaves English as is', () => {
    for (const locale of ['fa', 'ar', 'fa-u-ca-gregory-nu-latn', 'ar-u-ca-gregory-nu-latn'])
      expect(ltr('MP-1042', locale), locale).toBe(`${LRI}MP-1042${PDI}`);
    expect(ltr('MP-1042', 'en')).toBe('MP-1042');
    expect(ltr('MP-1042', 'en-u-ca-gregory-nu-latn')).toBe('MP-1042');
    expect(ltr('', 'fa')).toBe('');
  });

  it('makes every price one island in Persian and Arabic, and adds nothing in English', () => {
    const money = { amount: 990, currency: 'AUD' };
    for (const locale of ['fa', 'ar']) {
      const text = formatMoney(money, locale);
      expect(text.startsWith(LRI), locale).toBe(true);
      expect(text.endsWith(PDI), locale).toBe(true);
      expect(text, locale).toMatch(/9\.90/);
    }
    expect(formatMoney(money, 'en')).toBe('A$9.90');
  });

  it('shows the order number as an island in the order list, in its label and its link', async () => {
    const account = await loadAccount();
    const reference = account.orders[0]!.reference;
    render(
      <NextIntlClientProvider locale="fa" messages={messages} timeZone="UTC">
        <StoreProvider cartSource={SAMPLE_CART_SOURCE} initialCustomer={account.customer}>
          <AccountArea source={account}>
            <AccountOrders />
          </AccountArea>
        </StoreProvider>
      </NextIntlClientProvider>,
    );
    const island = `${LRI}${reference}${PDI}`;
    expect(screen.getAllByText(island).length).toBeGreaterThan(0);
    expect(screen.getByRole('article', { name: island })).toBeTruthy();
    expect(
      screen.getByRole('link', { name: `View order ${island}` }).getAttribute('href'),
    ).toContain('/account/orders/');
  });
});

describe('direction of icons, fields and content', () => {
  it('mirrors the chevrons, the sign-out arrow and the send arrow, and no other icon', () => {
    const flipped = (name: Parameters<typeof Icon>[0]['name']) => {
      const { container } = render(<Icon name={name} />);
      const has = container.querySelector('svg')!.classList.contains('ico-flip');
      cleanup();
      return has;
    };
    for (const name of ['chevl', 'chevr', 'out', 'send'] as const)
      expect(flipped(name), name).toBe(true);
    for (const name of ['home', 'external', 'share', 'truck', 'search'] as const)
      expect(flipped(name), name).toBe(false);
    expect(SHEETS.globals).toMatch(/:dir\(rtl\) \.ico-flip\s*\{\s*scale:\s*-1 1;/);
  });

  it('keeps phone, email and postcode fields left to right on a right-to-left page', () => {
    expect(SHEETS.globals).toMatch(
      /:dir\(rtl\) input:is\(\[type='tel'\], \[type='email'\], \[inputmode='tel'\], \[autocomplete='postal-code'\]\) \{\s*direction: ltr;\s*text-align: end;/,
    );
  });

  it('clips the screen-reader counts of the category chips inside their scroller', () => {
    expect(SHEETS.globals).toMatch(/\n\.fchips \{\s*position: relative;/);
  });
});

describe('physical left and right in the storefront sheets', () => {
  // A declaration that names a physical side does not follow the page direction. Each one left is
  // a screen edge on purpose: the safe-area gutters (--gl, --gr) and the centred dialog.
  const PHYSICAL =
    /^\s*(margin|padding|border)-(left|right)(-[a-z]+)?\s*:|^\s*(left|right)\s*:|text-align:\s*(left|right)\b|float:\s*(left|right)\b|clear:\s*(left|right)\b|border-(top|bottom)-(left|right)-radius\s*:/;
  const allowed = (line: string): boolean =>
    /var\(--g[lr]\)/.test(line) || /^\s*left:\s*50%;$/.test(line);

  it('uses logical properties everywhere else', () => {
    for (const [name, css] of Object.entries(SHEETS)) {
      const left = css
        .split('\n')
        .filter((line) => PHYSICAL.test(line) && !allowed(line))
        .map((line) => line.trim());
      expect(left, name).toEqual([]);
    }
  });
});
