// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import { ProductPage } from '../src/product/product-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { productQuery } from '../src/storefront/links.ts';
import {
  productDetailOf,
  sellerFromParam,
  type ProductDetailBody,
} from '../src/storefront/product-detail.ts';

// The seller a buyer came from (`?s=`): the buy box shows that store's offer and the add names it.

afterEach(cleanup);

const V1 = '01990000-0000-7000-8000-000000002001';
const PADDINGTON = '01990000-0000-7000-8000-000000005001';
const labels = { minimum: (a: string) => `${a} minimum`, noMinimum: 'No minimum' };
type Stock = ProductDetailBody['offers'][number]['units'][number]['stock'];

const offer = (n: number, name: string, amount: string, stock: Stock) => ({
  offerId: `01990000-0000-7000-8000-00000000100${n}`,
  sellerId: `01990000-0000-7000-8000-00000000500${n}`,
  seller: { storeName: name },
  units: [
    {
      variantId: V1,
      label: null,
      price: { amount, currency: 'AUD' },
      taxInclusive: true,
      special: null,
      stock,
    },
  ],
});

const IN: Stock = { status: 'in-stock', onlyLeft: null };
const OUT: Stock = { status: 'out', onlyLeft: null };

const bread = (paddington: Stock = IN): ProductDetailBody => ({
  productId: '01990000-0000-7000-8000-000000000900',
  name: 'Turkish bread loaf',
  shortDescription: null,
  description: null,
  categoryIds: ['01990000-0000-7000-8000-0000000000ca'],
  // The API lists the offers lowest price first: Carindale is cheaper than Paddington.
  offers: [
    offer(2, 'Carindale Bakery', '620', IN),
    offer(1, 'Paddington Bakehouse', '650', paddington),
  ],
});

function page(body: ProductDetailBody, initialSellerId?: string, fromStoreLink?: boolean) {
  const product = productDetailOf(body, 'en', labels)!;
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <ProductPage
          product={product}
          category={undefined}
          initialSellerId={initialSellerId}
          fromStoreLink={fromStoreLink}
        />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const box = () => within(document.querySelector('.bb') as HTMLElement);
/** The seller named in the buy box's "Sold by" line. */
const soldBy = () => document.querySelector('.bb .sname .strig')?.textContent;

describe('links', () => {
  it('writes the variant and the seller into the query, only what is given', () => {
    expect(productQuery({})).toBe('');
    expect(productQuery({ sellerId: PADDINGTON })).toBe(`?s=${PADDINGTON}`);
    expect(productQuery({ variantId: V1, sellerId: PADDINGTON })).toBe(`?v=${V1}&s=${PADDINGTON}`);
    // A product card's own Offer (`?o=`); a store page's seller (`?s=`) takes its place.
    expect(productQuery({ variantId: V1, offerSellerId: PADDINGTON })).toBe(
      `?v=${V1}&o=${PADDINGTON}`,
    );
    expect(productQuery({ sellerId: PADDINGTON, offerSellerId: V1 })).toBe(`?s=${PADDINGTON}`);
  });

  it('accepts only a seller of the product', () => {
    const product = productDetailOf(bread(), 'en', labels)!;
    expect(sellerFromParam(product, PADDINGTON.toUpperCase())).toBe(PADDINGTON);
    expect(sellerFromParam(product, 'nobody')).toBeUndefined();
    expect(sellerFromParam(product, [PADDINGTON])).toBeUndefined();
    expect(sellerFromParam(product, undefined)).toBeUndefined();
  });
});

describe('the buy box', () => {
  beforeEach(() => window.history.replaceState(null, '', '/p/bread'));

  it('defaults to the cheapest seller without a seller in the link', () => {
    page(bread());
    expect(soldBy()).toBe('Carindale Bakery');
    expect(box().queryByText('From the store you were browsing')).toBeNull();
  });

  it('makes the Sold by name a link to the seller page, not a card opener', () => {
    const body = bread();
    const [first, ...rest] = body.offers;
    page({
      ...body,
      offers: [{ ...first!, seller: { ...first!.seller, storeSlug: 'carindale-bakery' } }, ...rest],
    });
    const name = document.querySelector('.bb .sname .strig') as HTMLElement;
    expect(name.tagName).toBe('A');
    expect(name.getAttribute('href')).toBe('/s/carindale-bakery');
  });

  it("shows the store's own offer, keeps the other seller below and says so", () => {
    page(bread(), PADDINGTON);
    expect(soldBy()).toBe('Paddington Bakehouse');
    expect(box().getByText('From the store you were browsing')).toBeTruthy();
    expect(box().getByText(/Also from 1 other seller from A\$6\.20/u)).toBeTruthy();
  });

  it("opens on a product card's Offer without the store note", () => {
    page(bread(), PADDINGTON, false);
    expect(soldBy()).toBe('Paddington Bakehouse');
    expect(box().queryByText('From the store you were browsing')).toBeNull();
    expect(box().getByText(/1 other seller from A\$6\.20/u)).toBeTruthy();
  });

  it('names the seller after an add', () => {
    page(bread(), PADDINGTON);
    fireEvent.click(box().getByRole('button', { name: 'Add to cart' }));
    expect(document.querySelector('.bb .addnote')?.textContent).toContain(
      'Added from Paddington Bakehouse',
    );
  });

  it('shows the seller on the sticky bar too', () => {
    page(bread(), PADDINGTON);
    fireEvent.click(
      within(document.querySelector('.buybar') as HTMLElement).getByRole('button', {
        name: 'Add to cart',
      }),
    );
    expect(document.querySelector('.buybar .addnote.bar')?.textContent).toBe(
      'Added from Paddington Bakehouse',
    );
  });

  it('falls back to the cheapest offer when the store is out of stock', () => {
    page(bread(OUT), PADDINGTON);
    expect(soldBy()).toBe('Carindale Bakery');
    expect(box().queryByText('From the store you were browsing')).toBeNull();
  });
});
