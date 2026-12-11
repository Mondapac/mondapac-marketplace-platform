// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Gallery } from '../src/product/gallery.tsx';
import { photoUrlBuilder, zoomPhotoOf } from '../src/storefront/photos.ts';
import { productDetailOf, type ProductDetailBody } from '../src/storefront/product-detail.ts';
import messages from '../messages/en.json';

// Photo studio 3f: the enlarged view of the product photos (the zoom size, up to 2048 px).

const PRODUCT = '01990000-0000-7000-8000-000000000900';
const P1 = '01990000-0000-7000-8000-0000000000a1';
const P2 = '01990000-0000-7000-8000-0000000000a2';
const ORIGIN = 'https://img.example.com';
const photo = photoUrlBuilder(ORIGIN, 'AU')!;
const url = (id: string, size: string) =>
  `${ORIGIN}/catalog/public-images/AU/${PRODUCT}/${id}/${size}`;
const ref = (imageId: string) => ({ imageId, width: 1600, height: 1600, alt: '' });
const body = (images: unknown): ProductDetailBody => ({
  productId: PRODUCT,
  name: 'Lamb shoulder',
  shortDescription: null,
  description: null,
  categoryIds: [],
  images,
  offers: [
    {
      offerId: '01990000-0000-7000-8000-000000001001',
      sellerId: '01990000-0000-7000-8000-000000005001',
      seller: { storeName: 'Kedron Butchers' },
      units: [
        {
          variantId: '01990000-0000-7000-8000-000000002001',
          label: null,
          price: { amount: '1890', currency: 'AUD' },
          taxInclusive: true,
          special: null,
          stock: { status: 'in-stock', onlyLeft: null },
        },
      ],
    },
  ],
});
const labels = { minimum: (a: string) => a, noMinimum: 'none' };

beforeAll(() => {
  // jsdom has no modal dialogs: open and close them as a browser would, close firing `close`.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});
afterEach(cleanup);

describe('zoom photo urls', () => {
  it('ask for the zoom size with AVIF and WebP sources first', () => {
    expect(zoomPhotoOf(photo, PRODUCT, { imageId: P1 })).toEqual({
      src: url(P1, 'zoom'),
      sources: [
        { type: 'image/avif', srcSet: url(P1, 'zoom.avif') },
        { type: 'image/webp', srcSet: url(P1, 'zoom.webp') },
      ],
    });
    expect(zoomPhotoOf(photo, PRODUCT, { imageId: 'not-a-uuid' })).toBeUndefined();
  });

  it('are on the product detail, one per photo in order', () => {
    const detail = productDetailOf(body([ref(P1), ref(P2)]), 'en', labels, photo)!;
    expect(detail.photoZooms?.map((zoom) => zoom.src)).toEqual([url(P1, 'zoom'), url(P2, 'zoom')]);
    const none = productDetailOf(body([]), 'en', labels, photo)!;
    expect(none.photoZooms).toBeUndefined();
  });
});

describe('the enlarged view', () => {
  const detail = productDetailOf(body([ref(P1), ref(P2)]), 'en', labels, photo)!;
  const gallery = (withZoom = true) =>
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <Gallery
          name={detail.name}
          category="meat"
          photos={detail.photos}
          thumbs={detail.photoThumbs}
          sets={detail.photoSets}
          zooms={withZoom ? detail.photoZooms : undefined}
          certifications={[]}
          special={false}
        />
      </NextIntlClientProvider>,
    );

  it('has no Enlarge photo button and no dialog without zoom photos', () => {
    const { container, queryByRole } = gallery(false);
    expect(queryByRole('button', { name: 'Enlarge photo' })).toBeNull();
    expect(container.querySelector('dialog')).toBeNull();
  });

  it('opens on Enlarge photo at the current photo, with the zoom picture', () => {
    const { container, getByRole } = gallery();
    const dialog = container.querySelector('dialog.gzoom')!;
    expect(dialog.hasAttribute('open')).toBe(false);
    // Closed, the view holds no image, so a page visit never downloads a zoom file.
    expect(dialog.querySelector('img, source')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Enlarge photo' }));
    expect(dialog.hasAttribute('open')).toBe(true);
    const picture = dialog.querySelector('picture')!;
    expect([...picture.children].map((el) => el.tagName)).toEqual(['SOURCE', 'SOURCE', 'IMG']);
    expect(picture.querySelector('img')!.getAttribute('src')).toBe(url(P1, 'zoom'));
    expect(picture.querySelector('source')!.getAttribute('srcset')).toBe(url(P1, 'zoom.avif'));
    expect(dialog.querySelector('.gzoom-title')!.textContent).toBe('Lamb shoulder, photo 1 of 2');
  });

  it('opens on the photo that was clicked, moves with Next, Previous and the arrow keys', () => {
    const { container, getByRole } = gallery();
    const slides = container.querySelectorAll('.gslide');
    fireEvent.click(slides[1]!);
    const dialog = container.querySelector('dialog.gzoom')!;
    const src = () => dialog.querySelector('img')!.getAttribute('src');
    expect(src()).toBe(url(P2, 'zoom'));
    fireEvent.click(getByRole('button', { name: 'Next photo' }));
    expect(src()).toBe(url(P1, 'zoom'));
    fireEvent.click(getByRole('button', { name: 'Previous photo' }));
    expect(src()).toBe(url(P2, 'zoom'));
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(src()).toBe(url(P1, 'zoom'));
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(src()).toBe(url(P2, 'zoom'));
  });

  it('zooms in and out, and closes with Close', () => {
    const { container, getByRole } = gallery();
    fireEvent.click(getByRole('button', { name: 'Enlarge photo' }));
    const dialog = container.querySelector('dialog.gzoom')!;
    const stage = dialog.querySelector('.gzoom-stage')!;
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    expect(stage.classList.contains('zoomed')).toBe(true);
    expect(getByRole('button', { name: 'Zoom in' }).getAttribute('aria-pressed')).toBe('true');
    // Zoomed in, the arrow keys pan the photo instead of changing it.
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe(url(P1, 'zoom'));
    fireEvent.click(dialog.querySelector('img')!);
    expect(stage.classList.contains('zoomed')).toBe(false);
    fireEvent.click(getByRole('button', { name: 'Close' }));
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(dialog.querySelector('img')).toBeNull();
  });

  it('leaves out the zoom of a photo that failed to load, so the counts stay in step', () => {
    const { container, getByRole } = gallery();
    fireEvent.error(container.querySelectorAll('.gslide img')[0]!);
    fireEvent.click(getByRole('button', { name: 'Enlarge photo' }));
    const dialog = container.querySelector('dialog.gzoom')!;
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe(url(P2, 'zoom'));
    expect(dialog.querySelector('.gzoom-nav')).toBeNull();
  });
});

describe('the link preview (Open Graph)', () => {
  it("is the first photo's og size", () => {
    const detail = productDetailOf(body([ref(P2), ref(P1)]), 'en', labels, photo)!;
    expect(detail.previewImage).toBe(url(P2, 'og'));
  });

  it('is absent without photos or without a photo origin', () => {
    expect(productDetailOf(body([]), 'en', labels, photo)!.previewImage).toBeUndefined();
    expect(productDetailOf(body([ref(P1)]), 'en', labels, null)!.previewImage).toBeUndefined();
  });
});
