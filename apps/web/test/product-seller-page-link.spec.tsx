// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { ProductPage } from '../src/product/product-page.tsx';
import { SellerBlock, SellerCards } from '../src/product/seller-card.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { sellerHref } from '../src/storefront/links.ts';
import { productDetailOf, type ProductDetailBody } from '../src/storefront/product-detail.ts';

// Every link to a seller page uses the store's slug (`/s/<slug>`), never the seller's id (a UUID,
// which the store page answers with "not found"). A seller with no public page has no link.

afterEach(cleanup);

const SELLER_ID = '01a2236b-0000-7000-8000-00000000500a';
const labels = { minimum: (a: string) => `${a} minimum`, noMinimum: 'No minimum' };

const body = (storeSlug?: unknown): ProductDetailBody => ({
  productId: '01990000-0000-7000-8000-000000000900',
  name: 'Saffron',
  shortDescription: null,
  description: null,
  categoryIds: ['01990000-0000-7000-8000-0000000000ca'],
  offers: [
    {
      offerId: '01990000-0000-7000-8000-000000001001',
      sellerId: SELLER_ID,
      seller: {
        storeName: 'Chermside Spice Bazaar',
        ...(storeSlug === undefined ? {} : { storeSlug }),
      } as never,
      units: [
        {
          variantId: '01990000-0000-7000-8000-000000002001',
          label: null,
          price: { amount: '620', currency: 'AUD' },
          taxInclusive: true,
          special: null,
          stock: { status: 'in-stock', onlyLeft: null },
        },
      ],
    },
  ],
});

const wrap = (node: React.ReactNode) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <StoreProvider>{node}</StoreProvider>
  </NextIntlClientProvider>
);

const hrefs = () => [...document.querySelectorAll('a')].map((a) => a.getAttribute('href') ?? '');

describe('sellerHref', () => {
  it('is the slug page, encoded, and nothing without a slug', () => {
    expect(sellerHref('chermside-spice-bazaar')).toBe('/s/chermside-spice-bazaar');
    expect(sellerHref(undefined)).toBeUndefined();
    expect(sellerHref('')).toBeUndefined();
  });
});

describe('product detail mapping', () => {
  it('carries the API store slug on the seller, apart from the id', () => {
    const product = productDetailOf(body('chermside-spice-bazaar'), 'en', labels)!;
    expect(product.offers[0].seller).toMatchObject({
      id: SELLER_ID,
      slug: 'chermside-spice-bazaar',
    });
  });

  it('drops a slug that is not a store slug', () => {
    for (const bad of [SELLER_ID.toUpperCase() + '/..', 'a b', '', 7, 'x'.repeat(51)]) {
      const product = productDetailOf(body(bad), 'en', labels)!;
      expect(product.offers[0].seller.slug).toBeUndefined();
    }
  });
});

describe('product page seller links', () => {
  it('links "By <store>" to the slug page, never to the seller id', () => {
    const product = productDetailOf(body('chermside-spice-bazaar'), 'en', labels)!;
    render(wrap(<ProductPage product={product} category={undefined} />));
    const by = document.querySelector('.pby a');
    expect(by?.getAttribute('href')).toBe('/s/chermside-spice-bazaar');
    expect(hrefs().some((h) => h.includes(SELLER_ID))).toBe(false);
  });

  it('shows the store name as plain text when the store has no public page', () => {
    const product = productDetailOf(body(), 'en', labels)!;
    render(wrap(<ProductPage product={product} category={undefined} />));
    expect(document.querySelector('.pby')?.textContent).toContain('Chermside Spice Bazaar');
    expect(document.querySelector('.pby a')).toBeNull();
    expect(hrefs().some((h) => h.startsWith('/s/'))).toBe(false);
  });
});

describe('seller card link', () => {
  const open = (storeSlug?: string) => {
    const product = productDetailOf(body(storeSlug), 'en', labels)!;
    render(
      wrap(
        <SellerCards>
          <SellerBlock offer={product.offers[0]} placement="box" />
        </SellerCards>,
      ),
    );
    const opener = document.querySelector('button');
    if (opener !== null) fireEvent.click(opener);
  };

  it('opens the slug page', () => {
    open('chermside-spice-bazaar');
    expect(document.querySelector('a.spl')?.getAttribute('href')).toBe('/s/chermside-spice-bazaar');
  });

  it('has no seller page link without a slug', () => {
    open();
    expect(document.querySelector('a.spl')).toBeNull();
  });
});
