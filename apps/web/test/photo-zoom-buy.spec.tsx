// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { ProductPage } from '../src/product/product-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { photoUrlBuilder } from '../src/storefront/photos.ts';
import { productDetailOf, type ProductDetailBody } from '../src/storefront/product-detail.ts';

// next/link, with what the test asks for: whether it takes the place of the history entry.
vi.mock('next/link', () => ({
  default: ({
    href,
    replace,
    className,
    children,
  }: ComponentProps<'a'> & { readonly replace?: boolean }) => (
    <a href={href} className={className} data-replace={String(replace ?? false)}>
      {children}
    </a>
  ),
}));

// Price and Add to cart in the lightbox of the product page. Both Markets: AU, and a synthetic one
// with another currency.

const PRODUCT = '01990000-0000-7000-8000-000000000900';
const V1 = '01990000-0000-7000-8000-000000002001';
const V2 = '01990000-0000-7000-8000-000000002002';
const photo = photoUrlBuilder('https://img.example.com', 'AU')!;
const labels = { minimum: (a: string) => a, noMinimum: 'none' };
type Unit = ProductDetailBody['offers'][number]['units'][number];

const unit = (variantId: string, label: string | null, amount: string, more: Partial<Unit> = {}) =>
  ({
    variantId,
    label,
    price: { amount, currency: 'AUD' },
    taxInclusive: true,
    special: null,
    stock: { status: 'in-stock', onlyLeft: null },
    ...more,
  }) satisfies Unit;

const body = (units: Unit[]): ProductDetailBody => ({
  productId: PRODUCT,
  name: 'Basmati rice',
  shortDescription: null,
  description: null,
  categoryIds: [],
  images: [{ imageId: '01990000-0000-7000-8000-0000000000a1', width: 1600, height: 1600, alt: '' }],
  offers: [
    {
      offerId: '01990000-0000-7000-8000-000000001001',
      sellerId: '01990000-0000-7000-8000-000000005001',
      seller: { storeName: 'Kedron Grocers', storeSlug: 'kedron' },
      units,
    },
  ],
});

let wide = true;
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes('min-width'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  wide = true;
  window.history.replaceState(null, '', '/p/rice');
});
afterEach(cleanup);

function lightbox(units: Unit[], variantId?: string) {
  const view = render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <ProductPage
          product={productDetailOf(body(units), 'en', labels, photo)!}
          category={undefined}
          initialVariantId={variantId}
        />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
  const dialog = view.container.querySelector<HTMLElement>('dialog.gzoom')!;
  // Closed, it repeats no price: a search engine or a reader would find it twice.
  expect(dialog.querySelector('.gzoom-buy, .gzoom-seller a')).toBeNull();
  fireEvent.click(view.getByRole('button', { name: 'Enlarge photo' }));
  return { ...view, dialog, inside: within(dialog) };
}

describe('buying in the lightbox', () => {
  it('leaves by View cart in the place of its history entry', () => {
    const { inside } = lightbox([unit(V1, null, '900')]);
    fireEvent.click(inside.getByRole('button', { name: 'Add to cart' }));
    expect(inside.getByRole('link', { name: 'View cart' }).getAttribute('href')).toBe('/cart');
    expect(inside.getByRole('link', { name: 'View cart' }).dataset['replace']).toBe('true');
  });

  it('keeps the focus inside when the limit disables Increase', () => {
    const { inside } = lightbox([unit(V1, null, '900', { stock: { status: 'low', onlyLeft: 2 } })]);
    fireEvent.click(inside.getByRole('button', { name: 'Add to cart' }));
    const more = inside.getByRole<HTMLButtonElement>('button', { name: 'Increase' });
    more.focus();
    fireEvent.click(more);
    expect(more.disabled).toBe(true);
    expect(document.activeElement).toBe(inside.getByRole('button', { name: 'Decrease' }));
  });

  it('names the seller, the Variant on sale and its price', () => {
    const { dialog, inside } = lightbox([unit(V1, '1 kg', '900'), unit(V2, '5 kg', '3500')], V2);
    expect(dialog.querySelector('.gzoom-seller')!.textContent).toBe('Sold by Kedron Grocers');
    const link = inside.getByRole('link', { name: 'Kedron Grocers' });
    expect(link.getAttribute('href')).toBe('/s/kedron');
    expect(link.dataset['replace']).toBe('true');
    expect(inside.getByText('A$35.00')).toBeTruthy();
    expect(inside.getByText('5 kg ·')).toBeTruthy();
  });

  it('shows the price in the currency of the Market', () => {
    const { inside } = lightbox([
      unit(V1, null, '1250', { price: { amount: '1250', currency: 'NZD' } }),
    ]);
    expect(inside.getByText('NZ$12.50')).toBeTruthy();
  });

  it('adds to the cart of the page, and the focus follows the button and the stepper', () => {
    const { inside, container } = lightbox([unit(V1, null, '900')]);
    const add = inside.getByRole('button', { name: 'Add to cart' });
    add.focus();
    fireEvent.click(add);
    expect(document.activeElement).toBe(inside.getByRole('button', { name: 'Increase' }));
    // One cart: the buy box behind the lightbox counts the same unit.
    const box = container.querySelector<HTMLElement>('aside')!;
    expect(within(box).getByRole('button', { name: 'Decrease', hidden: true })).toBeTruthy();
    const less = inside.getByRole('button', { name: 'Decrease' });
    less.focus();
    fireEvent.click(less);
    expect(document.activeElement).toBe(inside.getByRole('button', { name: 'Add to cart' }));
  });

  it('is one line with the name in the phone layout', () => {
    wide = false;
    const { dialog, inside } = lightbox([unit(V1, null, '900')]);
    expect(dialog.querySelector('.gzoom-offer.bar .gzoom-what')!.textContent).toBe('Basmati rice');
    expect(inside.getByRole('button', { name: 'Add to cart' }).className).toContain('bar');
  });

  it('sells nothing that is out of stock', () => {
    const { inside } = lightbox([
      unit(V1, null, '900', { stock: { status: 'out', onlyLeft: null } }),
    ]);
    expect(inside.queryByRole('button', { name: 'Add to cart' })).toBeNull();
    expect(inside.getByRole<HTMLButtonElement>('button', { name: 'Out of stock' }).disabled).toBe(
      true,
    );
  });
});
