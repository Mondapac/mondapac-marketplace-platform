// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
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

  /** Gives the stage and the photo a size, which jsdom has not: 800 x 600, the photo 400 wide. */
  const sized = (dialog: HTMLElement) => {
    const stage = dialog.querySelector<HTMLElement>('.gzoom-stage')!;
    const rect = (left: number, top: number, width: number, height: number) => () =>
      new DOMRect(left, top, width, height);
    stage.getBoundingClientRect = rect(0, 0, 800, 600);
    Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 800 });
    const frame = dialog.querySelector<HTMLElement>('.gzoom-photo')!;
    frame.getBoundingClientRect = rect(200, 100, 400, 400);
    Object.defineProperty(frame, 'offsetWidth', { configurable: true, value: 400 });
    Object.defineProperty(frame, 'offsetHeight', { configurable: true, value: 400 });
    return { stage, frame };
  };
  const at = (pointerType: string, clientX: number, clientY: number, pointerId = 1) => ({
    pointerType,
    pointerId,
    clientX,
    clientY,
    button: 0,
  });

  it('zooms in steps with the buttons, tells the percentage and stops at the largest', () => {
    const { dialog, getByRole } = opened();
    const { stage } = sized(dialog);
    const more = getByRole('button', { name: 'Zoom in' });
    const status = dialog.querySelector('[role="status"]')!;
    expect(getByRole('button', { name: 'Zoom out' }).getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(more);
    expect(status.textContent).toBe('Zoom 150%');
    expect(stage.classList.contains('zoomed')).toBe(true);
    expect(more.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(more);
    fireEvent.click(more);
    expect(status.textContent).toBe('Zoom 200%');
    expect(more.getAttribute('aria-disabled')).toBe('true');
    // Another photo starts fitted.
    fireEvent.click(getByRole('button', { name: 'Next photo' }));
    expect(stage.classList.contains('zoomed')).toBe(false);
    expect(status.textContent).toBe('Photo 2 of 2');
  });

  it('zooms with + - and 0 on the photo, and pans with the arrows', () => {
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    fireEvent.keyDown(stage, { key: '+', shiftKey: true });
    fireEvent.keyDown(stage, { key: '=' });
    expect(frame.style.transform).toBe('translate(0px, 0px) scale(2)');
    fireEvent.keyDown(stage, { key: 'ArrowDown' });
    expect(frame.style.transform).toBe('translate(0px, -60px) scale(2)');
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    // The browser's own zoom keys stay the browser's.
    fireEvent.keyDown(stage, { key: '0', ctrlKey: true });
    expect(frame.style.transform).not.toBe('');
    fireEvent.keyDown(stage, { key: '0' });
    expect(frame.style.transform).toBe('');
    // Away from the photo and the zoom buttons these keys do nothing.
    fireEvent.keyDown(dialog.querySelector('h2')!, { key: '+' });
    expect(frame.style.transform).toBe('');
  });

  it('zooms to a click, moves with a drag, and a drag is no click', () => {
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    fireEvent.pointerDown(stage, at('mouse', 500, 300));
    fireEvent.pointerUp(stage, at('mouse', 502, 300));
    // 100 right of the middle stays under the mouse; 800 wide fills the stage, so x is held.
    expect(frame.style.transform).toBe('translate(0px, 0px) scale(2)');
    fireEvent.pointerDown(stage, at('mouse', 500, 300));
    fireEvent.pointerMove(stage, at('mouse', 500, 250));
    fireEvent.pointerUp(stage, at('mouse', 500, 250));
    expect(frame.style.transform).toBe('translate(0px, -50px) scale(2)');
    fireEvent.pointerDown(stage, at('mouse', 500, 300));
    fireEvent.pointerUp(stage, at('mouse', 500, 300));
    expect(frame.style.transform).toBe('');
  });

  it('zooms with a double tap and with two fingers, and one tap does nothing', () => {
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    const tap = () => {
      fireEvent.pointerDown(stage, at('touch', 400, 300));
      fireEvent.pointerUp(stage, at('touch', 400, 300));
    };
    tap();
    expect(frame.style.transform).toBe('');
    tap();
    expect(frame.style.transform).toContain('scale(2)');
    tap();
    tap();
    expect(frame.style.transform).toBe('');
    fireEvent.pointerDown(stage, at('touch', 350, 300, 1));
    fireEvent.pointerDown(stage, at('touch', 450, 300, 2));
    fireEvent.pointerMove(stage, at('touch', 480, 300, 2));
    expect(frame.style.transform).toContain('scale(1.3)');
    // Pinched smaller than the screen, it springs back.
    fireEvent.pointerMove(stage, at('touch', 370, 300, 2));
    fireEvent.pointerUp(stage, at('touch', 370, 300, 2));
    fireEvent.pointerUp(stage, at('touch', 350, 300, 1));
    expect(frame.style.transform).toBe('');
  });

  it('turns to the next photo with a swipe and stops at the last one', () => {
    const { dialog } = opened();
    const swipe = (fromX: number, toX: number) => {
      const { stage } = sized(dialog);
      fireEvent.pointerDown(stage, at('touch', fromX, 300));
      fireEvent.pointerMove(stage, at('touch', (fromX + toX) / 2, 300));
      fireEvent.pointerMove(stage, at('touch', toX, 300));
      fireEvent.pointerUp(stage, at('touch', toX, 300));
    };
    // From the edge of the screen it is the phone's own Back or Forward.
    swipe(window.innerWidth - 5, 300);
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    swipe(600, 300);
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    swipe(600, 300);
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    expect(dialog.querySelector<HTMLElement>('.gzoom-photo')!.style.transform).toBe('');
    swipe(300, 600);
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
  });

  it('closes with a pull down, and springs back from a short one', async () => {
    const { dialog, isOpen } = opened();
    const { stage, frame } = sized(dialog);
    const pull = async (to: number) => {
      fireEvent.pointerDown(stage, at('touch', 400, 200));
      fireEvent.pointerMove(stage, at('touch', 400, to));
      await new Promise((resolve) => setTimeout(resolve, 120));
      fireEvent.pointerUp(stage, at('touch', 400, to));
    };
    await pull(260);
    expect(isOpen()).toBe(true);
    expect(frame.style.transform).toBe('');
    const gone = popped();
    await pull(320);
    await gone;
    expect(isOpen()).toBe(false);
  });

  it('follows the reading direction with a swipe', () => {
    const { dialog } = opened();
    dialog.style.direction = 'rtl';
    const { stage } = sized(dialog);
    for (const [name, x] of [
      ['pointerDown', 300],
      ['pointerMove', 600],
      ['pointerUp', 600],
    ] as const)
      fireEvent[name](stage, at('touch', x, 300));
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
  });

  it('does nothing with a swipe or a pull that the browser takes over', () => {
    const { dialog, isOpen } = opened();
    const { stage, frame } = sized(dialog);
    for (const [x, y] of [
      [100, 300],
      [400, 550],
    ] as const) {
      fireEvent.pointerDown(stage, at('touch', 400, 300));
      fireEvent.pointerMove(stage, at('touch', x, y));
      expect(frame.style.transform).not.toBe('');
      fireEvent.pointerCancel(stage, at('touch', x, y));
      expect(frame.style.transform).toBe('');
    }
    expect(zoomSrc(dialog)).toBe(url(P1, 'zoom'));
    expect(isOpen()).toBe(true);
  });

  it('goes on smoothly when fingers come and go', () => {
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    const scale = () => Number(/scale\((.*)\)/.exec(frame.style.transform)?.[1] ?? 1);
    // A swipe that gets a second finger is a pinch.
    fireEvent.pointerDown(stage, at('touch', 350, 300, 1));
    fireEvent.pointerMove(stage, at('touch', 320, 300, 1));
    fireEvent.pointerDown(stage, at('touch', 420, 300, 2));
    fireEvent.pointerMove(stage, at('touch', 510, 300, 2));
    expect(scale()).toBeCloseTo(1.9);
    // A third finger, and the first one lifted: the two that stay do not make it jump.
    fireEvent.pointerDown(stage, at('touch', 700, 500, 3));
    fireEvent.pointerUp(stage, at('touch', 320, 300, 1));
    fireEvent.pointerMove(stage, at('touch', 511, 300, 2));
    expect(scale()).toBeCloseTo(1.9, 1);
    // One finger left moves the photo.
    fireEvent.pointerUp(stage, at('touch', 700, 500, 3));
    const before = frame.style.transform;
    fireEvent.pointerMove(stage, at('touch', 511, 260, 2));
    expect(frame.style.transform).not.toBe(before);
    expect(scale()).toBeCloseTo(1.9, 1);
  });

  it('pinches from where a finger is, also when a zoom button ended its move', () => {
    const { dialog, getByRole } = opened();
    const { stage, frame } = sized(dialog);
    fireEvent.pointerDown(stage, at('touch', 300, 300, 1));
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    fireEvent.pointerMove(stage, at('touch', 200, 300, 1));
    fireEvent.pointerDown(stage, at('touch', 400, 300, 2));
    fireEvent.pointerMove(stage, at('touch', 402, 300, 2));
    expect(frame.style.transform).toContain('scale(1.51');
  });

  it('zooms with Ctrl and the wheel, not with the wheel alone or the right button', () => {
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    fireEvent.wheel(stage, { deltaY: -50 });
    fireEvent.pointerDown(stage, { ...at('mouse', 400, 300), button: 2 });
    fireEvent.pointerUp(stage, { ...at('mouse', 400, 300), button: 2 });
    expect(frame.style.transform).toBe('');
    // False: the browser is kept from zooming the page.
    expect(fireEvent.wheel(stage, { deltaY: -50, ctrlKey: true, clientX: 400, clientY: 300 })).toBe(
      false,
    );
    expect(frame.style.transform).toContain('scale(1.6');
  });

  it('is fitted again when its size changes', () => {
    let changed = () => undefined as void;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          changed = callback;
        }
        observe() {
          changed();
        }
        disconnect() {}
      },
    );
    const { dialog, getByRole } = opened();
    const { frame } = sized(dialog);
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    expect(frame.style.transform).not.toBe('');
    act(() => changed());
    expect(frame.style.transform).toBe('');
    vi.unstubAllGlobals();
  });

  it('leaves the fingers to the browser while the page itself is zoomed in', () => {
    const port = Object.assign(new EventTarget(), { scale: 2 });
    vi.stubGlobal('visualViewport', port);
    const { dialog } = opened();
    const { stage, frame } = sized(dialog);
    expect(stage.classList.contains('page-zoomed')).toBe(true);
    for (let i = 0; i < 2; i += 1) {
      fireEvent.pointerDown(stage, at('touch', 400, 300));
      fireEvent.pointerUp(stage, at('touch', 400, 300));
    }
    expect(frame.style.transform).toBe('');
    vi.unstubAllGlobals();
  });

  it('frames the part in view on the mini map, and goes where the map is pressed', () => {
    const { dialog, getByRole } = opened();
    const { frame } = sized(dialog);
    expect(dialog.querySelector('.gzoom-map')).toBeNull();
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    const map = dialog.querySelector<HTMLElement>('.gzoom-map')!;
    const mark = map.querySelector('span')!;
    expect(map.getAttribute('aria-hidden')).toBe('true');
    // 800 high in a stage of 600: an eighth is hidden above and below.
    expect([mark.style.top, mark.style.height]).toEqual(['12.5%', '75%']);
    map.querySelector('div')!.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    fireEvent.click(map, { clientX: 50, clientY: 99 });
    expect(frame.style.transform).toBe('translate(0px, -100px) scale(2)');
    expect(mark.style.top).toBe('25%');
  });

  it('tells the largest zoom again when the zoom file arrives', () => {
    const { dialog, getByRole } = opened();
    sized(dialog);
    const more = getByRole('button', { name: 'Zoom in' });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(more.getAttribute('aria-disabled')).toBe('true');
    const file = [...dialog.querySelectorAll('.gzoom-photo img')].at(-1)!;
    Object.defineProperty(file, 'naturalWidth', { value: 2048 });
    Object.defineProperty(file, 'naturalHeight', { value: 2048 });
    fireEvent.load(file);
    expect(more.getAttribute('aria-disabled')).toBeNull();
  });

  it('tells the zoom of a button every time, and no percentage during a pinch', () => {
    const { dialog, getByRole } = opened();
    const { stage } = sized(dialog);
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    fireEvent.pointerDown(stage, at('touch', 350, 300, 1));
    fireEvent.pointerDown(stage, at('touch', 450, 300, 2));
    fireEvent.pointerMove(stage, at('touch', 470, 300, 2));
    expect(dialog.querySelector('.gzoom-scale span')!.textContent).toBe('180%');
    const status = dialog.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('Photo 1 of 2');
    fireEvent.pointerUp(stage, at('touch', 470, 300, 2));
    fireEvent.pointerUp(stage, at('touch', 350, 300, 1));
    fireEvent.click(getByRole('button', { name: 'Zoom out' }));
    expect(status.textContent).toBe('Zoom 150%');
  });

  it('goes back to fitted from the thumbnail of the photo on show', () => {
    const { dialog, getByRole } = opened();
    const { frame } = sized(dialog);
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Photo 1' }));
    expect(frame.style.transform).toBe('');
  });

  it('lets a finger take over from the slide of the last swipe', () => {
    const { dialog } = opened();
    const { stage } = sized(dialog);
    fireEvent.pointerDown(stage, at('touch', 600, 300));
    fireEvent.pointerMove(stage, at('touch', 300, 300));
    fireEvent.pointerUp(stage, at('touch', 300, 300));
    const slide = dialog.querySelector('.gzoom-photo')!;
    expect(slide.classList.contains('from-right')).toBe(true);
    fireEvent.pointerDown(stage, at('touch', 400, 300));
    expect(slide.classList.contains('from-right')).toBe(false);
  });

  it('starts the next photo fitted when the zoomed one fails', () => {
    const { dialog, getByRole } = opened();
    sized(dialog);
    fireEvent.click(getByRole('button', { name: 'Zoom in' }));
    for (const image of dialog.querySelectorAll('.gzoom-photo img')) fireEvent.error(image);
    expect(zoomSrc(dialog)).toBe(url(P2, 'zoom'));
    expect(dialog.querySelector('.gzoom-stage')!.classList.contains('zoomed')).toBe(false);
    expect(dialog.querySelector('.gzoom-scale span')!.textContent).toBe('100%');
  });

  it('on an upright phone fades the bars out, without their focus, and shows the hint once', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: query.includes('max-width: 899.98px') || query.includes('coarse'),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const { dialog, getByRole, queryByText, unmount } = opened();
    const { stage } = sized(dialog);
    expect(queryByText('Pinch or double-tap to zoom')).not.toBeNull();
    const foot = dialog.querySelector<HTMLElement>('.gzoom-foot')!;
    expect(foot.hasAttribute('inert')).toBe(false);
    getByRole('button', { name: 'Add to cart' }).focus();
    fireEvent.wheel(stage, { deltaY: -50, ctrlKey: true, clientX: 400, clientY: 300 });
    expect(foot.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(stage);
    unmount();
    window.history.replaceState(null, '', '/p/lamb');
    expect(opened().queryByText('Pinch or double-tap to zoom')).toBeNull();
    vi.unstubAllGlobals();
  });

  it('closes with Close, back on the button that opened it', async () => {
    const { dialog, getByRole, opener } = opened();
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
