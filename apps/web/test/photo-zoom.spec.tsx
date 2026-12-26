// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Gallery } from '../src/product/gallery.tsx';
import { photoUrlBuilder, zoomPhotoOf } from '../src/storefront/photos.ts';
import { productDetailOf, type ProductDetailBody } from '../src/storefront/product-detail.ts';
import messages from '../messages/en.json';

// The lightbox of the product photos (the zoom size, up to 2048 px).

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

describe('the lightbox', () => {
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
          seller={<a href="/s/kedron">Kedron Butchers</a>}
          buy={
            <>
              <a href="#food">See details</a>
              <button type="button">Add to cart</button>
            </>
          }
        />
      </NextIntlClientProvider>,
    );
  /** The gallery with the lightbox open on the first photo. */
  const opened = () => {
    const view = gallery();
    const opener = view.getByRole('button', { name: 'Enlarge photo' });
    fireEvent.click(opener);
    const dialog = view.container.querySelector<HTMLDialogElement>('dialog.gzoom')!;
    return { ...view, opener, dialog, isOpen: () => dialog.hasAttribute('open') };
  };
  /** The zoom file on show: the last image of the photo, over the page's own file. */
  const zoomSrc = (dialog: Element) =>
    [...dialog.querySelectorAll('.gzoom-photo img')].at(-1)?.getAttribute('src');
  const popped = () =>
    new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));

  beforeEach(() => window.history.replaceState(null, '', '/p/lamb'));

  it('has no Enlarge photo button and no dialog without zoom photos', () => {
    const { container, queryByRole } = gallery(false);
    expect(queryByRole('button', { name: 'Enlarge photo' })).toBeNull();
    expect(container.querySelector('dialog')).toBeNull();
  });

  it("opens at the current photo: the page's file at once, the zoom picture over it", () => {
    const { container, getByRole } = gallery();
    const dialog = container.querySelector('dialog.gzoom')!;
    expect(dialog.hasAttribute('open')).toBe(false);
    // Closed, the view holds no image, so a page visit never downloads a zoom file.
    expect(dialog.querySelector('img, source')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Enlarge photo' }));
    expect(dialog.hasAttribute('open')).toBe(true);
    const [page, zoom] = dialog.querySelectorAll('.gzoom-photo picture');
    const slide = container.querySelector('.gslide img')!;
    expect(page!.querySelector('img')!.getAttribute('srcset')).toBe(slide.getAttribute('srcset'));
    expect(page!.querySelector('img')!.getAttribute('sizes')).toBe(slide.getAttribute('sizes'));
    expect([...zoom!.children].map((el) => el.tagName)).toEqual(['SOURCE', 'SOURCE', 'IMG']);
    expect(zoom!.querySelector('img')!.getAttribute('src')).toBe(url(P1, 'zoom'));
    expect(zoom!.querySelector('source')!.getAttribute('srcset')).toBe(url(P1, 'zoom.avif'));
  });

  it('is named by the product, starts on the name and tells which photo is on show', () => {
    const { dialog, getByRole } = opened();
    expect(getByRole('dialog', { name: 'Lamb shoulder' })).toBe(dialog);
    expect(document.activeElement).toBe(getByRole('heading', { name: 'Lamb shoulder' }));
    const status = dialog.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('Photo 1 of 2');
    fireEvent.click(getByRole('button', { name: 'Next photo' }));
    expect(status.textContent).toBe('Photo 2 of 2');
    expect(dialog.querySelector('.gzoom-count')!.textContent).toBe('2/2');
  });

  it('opens on the photo that was clicked, moves with Next, Previous and the arrow keys', () => {
    const { container, getByRole } = gallery();
    fireEvent.click(container.querySelectorAll('.gslide')[1]!);
    const dialog = container.querySelector('dialog.gzoom')!;
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    fireEvent.click(getByRole('button', { name: 'Next photo' }));
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    fireEvent.click(getByRole('button', { name: 'Previous photo' }));
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
  });

  it("leaves the browser's own arrow keys and those of the buy area alone", () => {
    const { dialog, getByRole } = opened();
    fireEvent.keyDown(dialog, { key: 'ArrowRight', altKey: true });
    fireEvent.keyDown(getByRole('button', { name: 'Add to cart' }), { key: 'ArrowRight' });
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
  });

  it('shows a photo from its thumbnail and marks the current one', () => {
    const { dialog } = opened();
    const thumbs = within(dialog).getByRole('group', { name: 'Photos' });
    const second = within(thumbs).getByRole('button', { name: 'Photo 2' });
    expect(second.getAttribute('aria-current')).toBeNull();
    fireEvent.click(second);
    expect(second.getAttribute('aria-current')).toBe('true');
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
  });

  it('moves on with the arrow keys from a thumbnail, and the focus goes along', () => {
    const { dialog } = opened();
    const thumbs = within(within(dialog).getByRole('group', { name: 'Photos' }));
    const first = thumbs.getByRole('button', { name: 'Photo 1' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    expect(document.activeElement).toBe(thumbs.getByRole('button', { name: 'Photo 2' }));
  });

  it('closes when no photo is left to show', async () => {
    const { container, dialog } = opened();
    const gone = popped();
    fireEvent.error(container.querySelectorAll('.gslide img')[1]!);
    for (const image of dialog.querySelectorAll('.gzoom-photo img')) fireEvent.error(image);
    await gone;
    expect(container.querySelector('dialog')).toBeNull();
    expect(document.documentElement.style.overflow).toBe('');
  });

  it('closes when every photo of the page behind it fails', async () => {
    const { container, dialog } = opened();
    const gone = popped();
    for (const image of container.querySelectorAll('.gslide img')) fireEvent.error(image);
    await gone;
    expect(dialog.isConnected).toBe(false);
  });

  it('holds the browser from scrolling to the part of the page in the address, until closed', async () => {
    window.history.replaceState(null, '', '/p/lamb#food');
    window.history.scrollRestoration = 'auto';
    const { getByRole } = opened();
    expect(window.history.scrollRestoration).toBe('manual');
    const gone = popped();
    fireEvent.click(getByRole('button', { name: 'Close' }));
    await gone;
    await waitFor(() => expect(window.history.scrollRestoration).toBe('auto'));
  });

  it('zooms in and out, and closes with Close back on the button that opened it', async () => {
    const { dialog, getByRole, opener } = opened();
    const stage = dialog.querySelector('.gzoom-stage')!;
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    expect(stage.classList.contains('zoomed')).toBe(true);
    expect(getByRole('button', { name: 'Zoom out' })).toBeTruthy();
    // Zoomed in, the arrow keys pan the photo instead of changing it.
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    fireEvent.click(dialog.querySelector('.gzoom-photo img')!);
    expect(stage.classList.contains('zoomed')).toBe(false);
    const gone = popped();
    fireEvent.click(getByRole('button', { name: 'Close' }));
    await gone;
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(dialog.querySelector('img')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('closes on a press beside the panel, never on a drag that ends or starts there', async () => {
    const { dialog, isOpen } = opened();
    const panel = dialog.querySelector('.gzoom-panel')!;
    const press = (down: Element, up: Element) => {
      fireEvent.pointerDown(down);
      fireEvent.pointerUp(up);
      // The browser sends the click to what both ends share: the dialog.
      fireEvent.click(down === up ? down : dialog);
    };
    press(panel, dialog);
    press(dialog, panel);
    press(panel, panel);
    expect(isOpen()).toBe(true);
    const gone = popped();
    press(dialog, dialog);
    expect(isOpen()).toBe(false);
    await gone;
  });

  it("closes on the browser's Back, which stays on the page", async () => {
    const { isOpen } = opened();
    const back = vi.spyOn(window.history, 'back');
    const gone = popped();
    window.history.go(-1);
    await gone;
    expect(isOpen()).toBe(false);
    expect(window.location.pathname).toBe('/p/lamb');
    // Its entry is gone already: going back once more would leave the page.
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
  });

  it('takes its history entry away when it closes in another way', async () => {
    const before: unknown = window.history.state;
    const { getByRole } = opened();
    expect(window.history.state).not.toEqual(before);
    const gone = popped();
    fireEvent.click(getByRole('button', { name: 'Close' }));
    await gone;
    expect(window.history.state).toEqual(before);
  });

  it('takes its entry away also after a page refresh wrote the state again', async () => {
    const { getByRole } = opened();
    window.history.replaceState({ tree: 1 }, '');
    const back = vi.spyOn(window.history, 'back');
    const gone = popped();
    fireEvent.click(getByRole('button', { name: 'Close' }));
    await gone;
    expect(back).toHaveBeenCalledOnce();
    back.mockRestore();
  });

  it('follows a link to a part of the page, in the place of its history entry', () => {
    render(
      <section id="food">
        <details open>
          <summary>Food and nutrition</summary>
        </details>
      </section>,
    );
    // What Next.js keeps in the entry; without it, Back to this entry would draw nothing.
    window.history.replaceState({ tree: 1 }, '');
    const push = vi.spyOn(window.history, 'pushState');
    push.mockImplementationOnce(function nextPushState(this: History, state, title, address) {
      this.pushState({ ...(state as object), tree: 1 }, title, address);
    });
    const back = vi.spyOn(window.history, 'back');
    const { getByRole, isOpen } = opened();
    const entries = window.history.length;
    fireEvent.click(getByRole('link', { name: 'See details' }));
    expect(isOpen()).toBe(false);
    expect(window.location.hash).toBe('#food');
    expect(window.history.state).toEqual({ tree: 1 });
    expect(document.activeElement?.textContent).toBe('Food and nutrition');
    expect(window.history.length).toBe(entries);
    expect(back).not.toHaveBeenCalled();
    back.mockRestore();
    push.mockRestore();
  });

  it('holds the page still while open', async () => {
    const root = document.documentElement;
    const { getByRole } = opened();
    expect(root.style.overflow).toBe('hidden');
    const gone = popped();
    fireEvent.click(getByRole('button', { name: 'Close' }));
    await gone;
    expect(root.style.overflow).toBe('');
  });

  it('keeps a photo whose zoom file fails, and drops it only when both files fail', () => {
    const { dialog, container } = opened();
    const [page, zoom] = dialog.querySelectorAll('.gzoom-photo img');
    fireEvent.error(zoom!);
    expect(zoomSrc(dialog)).toBe(page!.getAttribute('src'));
    expect(dialog.querySelector('.gzoom-photo img')!.getAttribute('alt')).toBe(
      'Lamb shoulder, photo 1',
    );
    fireEvent.error(page!);
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    expect(container.querySelectorAll('.gslide')).toHaveLength(1);
  });

  it('leaves out the zoom of a photo that failed to load, so the counts stay in step', () => {
    const { container, getByRole, queryByRole } = gallery();
    fireEvent.error(container.querySelectorAll('.gslide img')[0]!);
    fireEvent.click(getByRole('button', { name: 'Enlarge photo' }));
    const dialog = container.querySelector('dialog.gzoom')!;
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    // One photo left: nothing to move between.
    expect(queryByRole('button', { name: 'Next photo' })).toBeNull();
    expect(dialog.querySelector('.gzoom-ths, .gzoom-count')).toBeNull();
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
