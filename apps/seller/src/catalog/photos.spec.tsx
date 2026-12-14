// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  // These tests count the form's own calls; the writer's status read is tested in writer-in-form.
  DescriptionWriter: () => null,
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./photo-prepare.ts', () => ({ preparePhoto: vi.fn() }));
vi.mock('./photo-preview.ts', () => ({ loadPreview: vi.fn() }));
vi.mock('./camera.ts', () => ({
  cameraSupported: vi.fn(() => true),
  openCamera: vi.fn(),
  stopCamera: vi.fn(),
  sampleFrame: vi.fn(),
  takeFrame: vi.fn(),
}));
const refresh = vi.fn();
const assign = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { EditForm } from './edit-form.tsx';
import { preparePhoto } from './photo-prepare.ts';
import { loadPreview, type PhotoPreview } from './photo-preview.ts';
import { cameraSupported, openCamera, sampleFrame, stopCamera, takeFrame } from './camera.ts';
import type { PhotoQuota, ProductPhoto, ProductView } from './types.ts';

const call = vi.mocked(callApi);
const prepare = vi.mocked(preparePhoto);
const preview = vi.mocked(loadPreview);
const draw = vi.fn();
const goodMetrics = {
  longestSide: 1200,
  laplacianVariance: 300,
  meanLuma: 140,
  veryLight: 0.1,
  notLight: 0.8,
  veryDark: 0.05,
};
const measure = vi.fn(() => goodMetrics as ReturnType<PhotoPreview['measure']>);
const readyPreview = () =>
  preview.mockResolvedValue({
    kind: 'ready',
    preview: { width: 1200, height: 800, draw, measure, close: vi.fn() },
  });

const photo = (imageId: string): ProductPhoto => ({
  imageId,
  width: 1200,
  height: 800,
  createdAt: '2026-10-14T00:00:00Z',
});
const product = (content: Record<string, unknown>): ProductView => ({
  productId: 'p1',
  productCode: 'P00000001',
  typeCode: 'grocery',
  familyCode: 'food',
  variantModel: 'single',
  status: 'draft',
  pausedAt: null,
  variants: [{ variantId: 'v1', state: 'active', variantCode: 'P-000001-0v1' }],
  maxVariants: 5,
  sensitiveFields: [],
  lastChangedAt: '2026-10-01T00:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  pendingSubmittedAt: null,
  form: { taxCategories: [], units: [], fields: [], categories: [] },
  workingCopy: { content, lastSavedAt: '2026-10-01T00:00:00Z', baseRevisionId: null },
  published: null,
  pending: null,
});
const mount = (
  library: readonly ProductPhoto[] | null,
  content: Record<string, unknown> = {},
  photoQuota: PhotoQuota | null = null,
  upgradeUrl: string | null = null,
) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <EditForm
        product={product({ texts: { 'en-AU': { name: 'Dates' } }, ...content })}
        photos={library}
        photoQuota={photoQuota}
        upgradeUrl={upgradeUrl}
        locales={['en-AU']}
        defaultLocale="en-AU"
        marketName="Australia"
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const saved = { ok: true, status: 200, body: { variantIds: ['v1'], refusedFields: [] } } as const;
const file = (name = 'a.jpg') => new File(['x'], name, { type: 'image/jpeg' });
const tilesOf = (): HTMLElement[] =>
  within(screen.getByRole('list', { name: 'Photos' })).getAllByRole('listitem');
const choose = (files: File[]) =>
  fireEvent.change(screen.getByLabelText('Add photos'), { target: { files } });
/**
 * The edit dialog shows its title at once, but its Send button stays disabled until the picture
 * has loaded; a click on a disabled button does nothing, so wait for it to be enabled first.
 */
const sendAsItIs = async () => {
  await waitFor(() =>
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send as it is' }).disabled).toBe(
      false,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Send as it is' }));
};
/** Picks photos and sends the first as it is, through the edit dialog (photo studio 4a). */
const pick = async (files: File[]) => {
  choose(files);
  await sendAsItIs();
};

beforeEach(() => {
  // jsdom has no modal dialogs: open and close the element as the browser would.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.clearAllMocks();
  vi.mocked(cameraSupported).mockReturnValue(true);
  HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve());
  readyPreview();
  Object.defineProperty(window, 'location', { value: { assign }, writable: true });
});
afterEach(cleanup);

describe('photos on the product form', () => {
  it('shows the empty state and a notice when the photo list cannot be read', () => {
    mount([]);
    expect(screen.getByText('No photos yet. Add the first one.')).toBeTruthy();
    cleanup();
    mount(null);
    expect(screen.getByText(/Photos are unavailable right now/)).toBeTruthy();
    expect(screen.queryByLabelText('Add photos')).toBeNull();
  });

  it('lists the draft photos in order with the first as main, and the others as library photos', () => {
    mount([photo('i1'), photo('i2'), photo('i3')], { imageIds: ['i2', 'i1'] });
    const tiles = tilesOf();
    expect(tiles).toHaveLength(3);
    expect(within(tiles[0]!).getByText('Main photo')).toBeTruthy();
    expect(within(tiles[1]!).getByText('Photo 2')).toBeTruthy();
    expect(within(tiles[2]!).getByText('Not on the product')).toBeTruthy();
    expect(within(tiles[0]!).getByRole('img').getAttribute('src')).toBe(
      '/api/catalog/seller/products/p1/images/i2/medium',
    );
  });

  it('uploads a photo, adds it to the draft and saves it with the draft', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    call
      .mockResolvedValueOnce({ ok: true, status: 201, body: photo('new1') })
      .mockResolvedValue(saved);
    mount([]);
    await pick([file()]);
    await waitFor(() => expect(screen.getByText('Main photo')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'POST',
      'catalog/seller/products/p1/images',
      { data: 'QUJD' },
      'csrf',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(2));
    expect(call).toHaveBeenLastCalledWith(
      'PUT',
      'catalog/seller/products/p1/draft',
      {
        content: { texts: { 'en-AU': { name: 'Dates' } }, imageIds: ['new1'] },
        variantIds: ['v1'],
      },
      'csrf',
    );
  });

  it('keeps an untouched draft without photos free of an imageIds key', async () => {
    call.mockResolvedValue(saved);
    mount([]);
    // Edit and put back: the form is unsaved, the content is what it was.
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Dates 2' } });
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Dates' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[2]).toEqual({
      content: { texts: { 'en-AU': { name: 'Dates' } } },
      variantIds: ['v1'],
    });
  });

  it('makes a photo the main one and takes one off the product, then saves the new order', async () => {
    call.mockResolvedValue(saved);
    mount([photo('i1'), photo('i2'), photo('i3')], { imageIds: ['i1', 'i2', 'i3'] });
    const second = tilesOf()[1]!;
    fireEvent.click(within(second).getByRole('button', { name: 'Make main' }));
    // i2 is first now; take i3 (last tile) off the product.
    const last = tilesOf()[2]!;
    fireEvent.click(within(last).getByRole('button', { name: 'Take off' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(call).toHaveBeenCalledTimes(1));
    expect(call.mock.calls[0]?.[2]).toMatchObject({
      content: { imageIds: ['i2', 'i1'] },
    });
    // The photo taken off stays in the library and can be added back.
    expect(screen.getByRole('button', { name: 'Add back' })).toBeTruthy();
  });

  it('asks before deleting and drops a photo that the API deleted', async () => {
    call.mockResolvedValue({ ok: true, status: 200, body: { deleted: true } });
    mount([photo('i1')], { imageIds: ['i1'] });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(call).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    await waitFor(() => expect(screen.getByText('No photos yet. Add the first one.')).toBeTruthy());
    expect(call).toHaveBeenCalledWith(
      'DELETE',
      'catalog/seller/products/p1/images/i1',
      undefined,
      'csrf',
    );
  });

  it('says why a photo cannot be deleted and keeps it', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 409, code: 'image.in-use' } });
    mount([photo('i1')], { imageIds: ['i1'] });
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete' }));
    expect(await screen.findByText(/part of a version you submitted/)).toBeTruthy();
    expect(tilesOf()).toHaveLength(1);
  });

  it('names a refused upload and a photo the browser cannot read, and adds nothing', async () => {
    prepare.mockResolvedValueOnce({ kind: 'refused', reason: 'unreadable' });
    mount([]);
    await pick([file()]);
    expect(await screen.findByText('A photo could not be read. Choose another file.')).toBeTruthy();
    expect(call).not.toHaveBeenCalled();

    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    call.mockResolvedValue({ ok: false, failure: { status: 415, code: 'file.unsupported-type' } });
    await pick([file('b.jpg')]);
    expect(await screen.findByText('Only JPEG, PNG and WebP photos are accepted.')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Photos' })).toBeNull();
  });

  it('sends the seller to sign in again when the session ended during an upload', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
    mount([]);
    await pick([file()]);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
  });

  it('stops offering uploads at eight photos', () => {
    const eight = Array.from({ length: 8 }, (_, index) => photo(`i${index}`));
    mount(eight, { imageIds: eight.map((item) => item.imageId) });
    expect(screen.getByLabelText<HTMLInputElement>('Add photos').disabled).toBe(true);
  });
  describe('the photo studio (1d)', () => {
    const studioPhoto = (
      imageId: string,
      state: 'none' | 'processing' | 'studio' | 'original-used' | 'unavailable',
      choice: 'studio' | 'original' = 'studio',
      flags: string[] = [],
    ): ProductPhoto => ({ ...photo(imageId), studio: { state, choice, flags } });

    it('shows nothing extra for a photo the studio never ran for', () => {
      mount([studioPhoto('i1', 'none')], { imageIds: ['i1'] });
      expect(screen.queryByRole('radiogroup')).toBeNull();
    });

    it('says a studio version is being made and shows the original meanwhile', () => {
      vi.useFakeTimers();
      try {
        mount([studioPhoto('i1', 'processing')], { imageIds: ['i1'] });
        const tile = tilesOf()[0]!;
        expect(within(tile).getByText('Studio version in progress')).toBeTruthy();
        expect(within(tile).getByAltText('Photo 1 of the product').getAttribute('src')).toBe(
          '/api/catalog/seller/products/p1/images/i1/medium',
        );
      } finally {
        vi.useRealTimers();
      }
    });

    it('shows the studio version with the before and after choice and its warnings', () => {
      mount([studioPhoto('i1', 'studio', 'studio', ['small', 'blurry'])], { imageIds: ['i1'] });
      const tile = tilesOf()[0]!;
      expect(within(tile).getByText('Studio version shown')).toBeTruthy();
      expect(within(tile).getByAltText('Photo 1 of the product').getAttribute('src')).toBe(
        '/api/catalog/seller/products/p1/images/i1/medium?version=studio',
      );
      expect(
        within(tile).getByRole('radio', { name: 'Studio version' }).getAttribute('aria-checked'),
      ).toBe('true');
      expect(within(tile).getByText('Looks blurry')).toBeTruthy();
      expect(within(tile).getByText(/^Small:/)).toBeTruthy();
    });

    it('saves the Original as the shop version and then shows the original', async () => {
      call.mockResolvedValue({ ok: true, status: 200, body: { choice: 'original' } });
      mount([studioPhoto('i1', 'studio')], { imageIds: ['i1'] });
      fireEvent.click(screen.getByRole('radio', { name: 'Original' }));
      await waitFor(() => expect(screen.getByText('Original shown')).toBeTruthy());
      expect(call).toHaveBeenCalledWith(
        'PUT',
        'catalog/seller/products/p1/images/i1/studio-choice',
        { choice: 'original' },
        'csrf',
      );
      expect(screen.getByAltText('Photo 1 of the product').getAttribute('src')).toBe(
        '/api/catalog/seller/products/p1/images/i1/medium',
      );
    });

    it('keeps the choice and says so when saving it failed', async () => {
      call.mockResolvedValue({ ok: false, failure: { status: 503, code: 'access.unavailable' } });
      mount([studioPhoto('i1', 'studio')], { imageIds: ['i1'] });
      fireEvent.click(screen.getByRole('radio', { name: 'Original' }));
      expect(
        await screen.findByText('Photos are unavailable right now. Try again later.'),
      ).toBeTruthy();
      expect(screen.getByText('Studio version shown')).toBeTruthy();
    });

    it('locks the choice when Mondapac forced the original, and says why (3c)', () => {
      mount(
        [
          {
            ...photo('i1'),
            studio: { state: 'original-used', choice: 'original', flags: [], originalForced: true },
          },
        ],
        { imageIds: ['i1'] },
      );
      expect(screen.getByText(/Mondapac chose the original for this photo/)).toBeTruthy();
      const studio = screen.getByRole('radio', { name: 'Studio version' });
      expect((studio as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(studio);
      expect(call).not.toHaveBeenCalledWith(
        'PUT',
        'catalog/seller/products/p1/images/i1/studio-choice',
        expect.anything(),
        expect.anything(),
      );
    });

    it('says so when the original was forced meanwhile (3c)', async () => {
      call.mockResolvedValue({
        ok: false,
        failure: { status: 409, code: 'image.original-forced' },
      });
      mount([studioPhoto('i1', 'original-used', 'original')], { imageIds: ['i1'] });
      fireEvent.click(screen.getByRole('radio', { name: 'Studio version' }));
      expect(
        await screen.findByText(
          "Mondapac chose the original for this photo. The studio version can't be chosen.",
        ),
      ).toBeTruthy();
    });

    it('asks again while a version is being made and shows it when it is ready', async () => {
      vi.useFakeTimers();
      try {
        call.mockResolvedValue({
          ok: true,
          status: 200,
          body: { images: [studioPhoto('i1', 'studio')] },
        });
        mount([studioPhoto('i1', 'processing')], { imageIds: ['i1'] });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5100);
        });
        expect(call).toHaveBeenCalledWith('GET', 'catalog/seller/products/p1/images');
        expect(screen.getByText('Studio version shown')).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('background removal (photo studio 2d)', () => {
    const quota = (used: number, extra: Partial<PhotoQuota> = {}): PhotoQuota => ({
      available: true,
      cutoutMode: 'manual',
      cutoutsPerMonth: 30,
      used,
      resetsOn: '2027-01-01',
      ...extra,
    });
    const ready = (
      imageId: string,
      background: 'removed' | 'requested' | 'kept' = 'kept',
    ): ProductPhoto => ({
      ...photo(imageId),
      studio: { state: 'studio', choice: 'studio', flags: [], background },
    });
    const upgrade = 'https://shop.example/help/contact?topic=selling';

    it('shows nothing while the Market has no background removal, or the plan has none', () => {
      mount([ready('i1')], { imageIds: ['i1'] }, quota(0, { available: false }));
      expect(screen.queryByText(/left this month/)).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove background' })).toBeNull();
      cleanup();
      mount([ready('i1')], { imageIds: ['i1'] }, quota(0, { cutoutMode: 'off' }));
      expect(screen.queryByText(/left this month/)).toBeNull();
      cleanup();
      mount([ready('i1')], { imageIds: ['i1'] }, null);
      expect(screen.queryByRole('button', { name: 'Remove background' })).toBeNull();
    });

    it('counts what is left, says when a photo counts, and offers Remove background', () => {
      mount([ready('i1'), ready('i2', 'removed')], { imageIds: ['i1', 'i2'] }, quota(12));
      expect(screen.getByText('18 of 30 left this month')).toBeTruthy();
      expect(screen.getByText(/counts when its background removal starts, even if/)).toBeTruthy();
      expect(screen.getByText(/starts again on 1 Jan 2027/)).toBeTruthy();
      // The date never breaks over two lines.
      expect(document.body.textContent).toContain('1\u00a0Jan\u00a02027');
      expect(screen.queryByText(/background removals this month/)).toBeNull();
      const [first, second] = tilesOf();
      expect(within(first!).getByRole('button', { name: 'Remove background' })).toBeTruthy();
      expect(within(second!).queryByRole('button', { name: 'Remove background' })).toBeNull();
      expect(within(second!).getByText('Background removed')).toBeTruthy();
    });

    it('warns from 80% of the month, not before', () => {
      mount([ready('i1')], { imageIds: ['i1'] }, quota(23));
      expect(screen.queryByText(/^Only .* left this month\.$/)).toBeNull();
      cleanup();
      mount([ready('i1')], { imageIds: ['i1'] }, quota(24));
      expect(screen.getByText('Only 6 background removals left this month.')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Remove background' })).toBeTruthy();
      cleanup();
      mount([ready('i1')], { imageIds: ['i1'] }, quota(29));
      expect(screen.getByText('Only 1 background removal left this month.')).toBeTruthy();
    });

    it('shows nothing when the plan gives no removals a month', () => {
      mount([ready('i1')], { imageIds: ['i1'] }, quota(0, { cutoutsPerMonth: 0 }));
      expect(screen.queryByText(/left this month/)).toBeNull();
      expect(screen.queryByText('Monthly background removal limit reached')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Remove background' })).toBeNull();
    });

    it('offers no removal while a version is being made or the original is used', () => {
      const processing: ProductPhoto = {
        ...photo('i1'),
        studio: { state: 'processing', choice: 'studio', flags: [], background: 'kept' },
      };
      const original: ProductPhoto = {
        ...photo('i2'),
        studio: { state: 'original-used', choice: 'original', flags: [], background: 'kept' },
      };
      const failed: ProductPhoto = {
        ...photo('i3'),
        studio: { state: 'unavailable', choice: 'studio', flags: [], background: 'kept' },
      };
      mount([processing, original, failed], { imageIds: ['i1', 'i2', 'i3'] }, quota(2));
      const [first, second, third] = tilesOf();
      expect(within(first!).queryByRole('button', { name: 'Remove background' })).toBeNull();
      expect(within(second!).queryByRole('button', { name: 'Remove background' })).toBeNull();
      expect(within(third!).getByRole('button', { name: 'Remove background' })).toBeTruthy();
    });

    it('shows Background removed only on the studio version', () => {
      const original: ProductPhoto = {
        ...photo('i1'),
        studio: { state: 'original-used', choice: 'original', flags: [], background: 'removed' },
      };
      mount([original], { imageIds: ['i1'] }, quota(2));
      expect(screen.queryByText('Background removed')).toBeNull();
    });

    it('at the limit on a manual plan says when removals come back and links Upgrade plan', () => {
      mount([ready('i1')], { imageIds: ['i1'] }, quota(30), upgrade);
      expect(screen.getByText('Monthly background removal limit reached')).toBeTruthy();
      expect(screen.getByText(/You can remove more backgrounds from 1 Jan 2027\./)).toBeTruthy();
      expect(screen.queryByText(/Choose Remove background under a photo/)).toBeNull();
      const link = screen.getByRole('link', { name: /Upgrade plan/ });
      expect(link.getAttribute('href')).toBe(upgrade);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toContain('noopener');
      expect(screen.queryByRole('button', { name: 'Remove background' })).toBeNull();
      cleanup();
      mount([ready('i1')], { imageIds: ['i1'] }, quota(30), null);
      expect(screen.queryByRole('link', { name: /Upgrade plan/ })).toBeNull();
    });

    it('at the limit on an automatic plan says new photos keep their own background', () => {
      mount(
        [ready('i1')],
        { imageIds: ['i1'] },
        quota(300, { cutoutMode: 'automatic', cutoutsPerMonth: 300 }),
      );
      expect(
        screen.getByText(/New photos keep their own background until 1 Jan 2027\./),
      ).toBeTruthy();
      expect(screen.queryByText(/removed automatically/)).toBeNull();
    });

    it('checks again while a removal runs and refreshes the count', async () => {
      vi.useFakeTimers();
      try {
        call.mockImplementation((_method, path) =>
          Promise.resolve(
            path === 'catalog/seller/photo-studio/quota'
              ? { ok: true, status: 200, body: quota(4) }
              : { ok: true, status: 200, body: { images: [ready('i1', 'removed')] } },
          ),
        );
        mount([ready('i1', 'requested')], { imageIds: ['i1'] }, quota(3));
        expect(screen.getByText('Removing background…')).toBeTruthy();
        await act(async () => {
          await vi.advanceTimersByTimeAsync(5100);
        });
        expect(call).toHaveBeenCalledWith('GET', 'catalog/seller/photo-studio/quota');
        expect(screen.getByText('Background removed')).toBeTruthy();
        expect(screen.getByText('26 of 30 left this month')).toBeTruthy();
      } finally {
        vi.useRealTimers();
      }
    });

    it('sends the seller to sign in again when the session ended', async () => {
      call.mockResolvedValue({ ok: false, failure: { status: 401, code: 'session.invalid' } });
      mount([ready('i1')], { imageIds: ['i1'] }, quota(3));
      fireEvent.click(screen.getByRole('button', { name: 'Remove background' }));
      await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    });

    it('asks for the removal and shows it in progress', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        call.mockResolvedValue({ ok: true, status: 202, body: { background: 'requested' } });
        mount([ready('i1')], { imageIds: ['i1'] }, quota(3));
        fireEvent.click(screen.getByRole('button', { name: 'Remove background' }));
        expect(await screen.findByText('Removing background…')).toBeTruthy();
        expect(call).toHaveBeenCalledWith(
          'POST',
          'catalog/seller/products/p1/images/i1/remove-background',
          undefined,
          'csrf',
        );
        expect(screen.queryByRole('button', { name: 'Remove background' })).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it('says why a removal was refused', async () => {
      call.mockResolvedValue({
        ok: false,
        failure: { status: 409, code: 'cutout.monthly-limit' },
      });
      mount([ready('i1')], { imageIds: ['i1'] }, quota(3));
      fireEvent.click(screen.getByRole('button', { name: 'Remove background' }));
      expect(await screen.findByText("You've used this month's background removals.")).toBeTruthy();
    });
  });
});

describe('rotate and crop before upload (photo studio 4a)', () => {
  const uploaded = () => call.mockResolvedValue({ ok: true, status: 201, body: photo('new1') });

  it('sends nothing until the seller sends the photo, and sends it as it is when untouched', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    uploaded();
    mount([]);
    choose([file()]);
    expect(await screen.findByText('Adjust photo 1 of 1')).toBeTruthy();
    expect(prepare).not.toHaveBeenCalled();
    expect(call).not.toHaveBeenCalled();
    // Enter sends the photo; it does not leave it out.
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Send as it is' })),
    );
    expect(screen.getByText('Size after your changes: 1200 × 800 px')).toBeTruthy();
    await sendAsItIs();
    await waitFor(() => expect(screen.getByText('Main photo')).toBeTruthy());
    expect(prepare.mock.calls[0]![1]).toEqual({
      turns: 0,
      trim: { left: 0, top: 0, right: 0, bottom: 0 },
    });
  });

  it('turns the photo and trims an edge, and sends those choices to the upload', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    uploaded();
    mount([]);
    choose([file()]);
    // The picture loads after the dialog opens; edit only once it is shown.
    await screen.findByText('Size after your changes: 1200 × 800 px');
    fireEvent.click(screen.getByRole('button', { name: 'Turn right' }));
    expect(screen.getByText('Size after your changes: 800 × 1200 px')).toBeTruthy();
    expect(draw).toHaveBeenLastCalledWith(expect.anything(), 1);
    fireEvent.change(screen.getByLabelText(/^Top/), { target: { value: '25' } });
    expect(screen.getByText('Size after your changes: 800 × 900 px')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send photo' }));
    await waitFor(() => expect(prepare).toHaveBeenCalled());
    expect(prepare.mock.calls[0]![1]).toEqual({
      turns: 1,
      trim: { left: 0, top: 0.25, right: 0, bottom: 0 },
    });
  });

  it('makes the largest centred square at once and undoes every change', async () => {
    mount([]);
    choose([file()]);
    // The picture loads after the dialog opens; edit only once it is shown.
    await screen.findByText('Size after your changes: 1200 × 800 px');
    fireEvent.click(screen.getByRole('button', { name: 'Make square' }));
    expect(screen.getByText('Size after your changes: 800 × 800 px')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Undo changes' }));
    expect(screen.getByText('Size after your changes: 1200 × 800 px')).toBeTruthy();
  });

  it('steps through several photos, leaves one out and stops the rest on cancel', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    uploaded();
    mount([]);
    choose([file('a.jpg'), file('b.jpg'), file('c.jpg')]);
    expect(await screen.findByText('Adjust photo 1 of 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Leave this photo out' }));
    expect(await screen.findByText('Adjust photo 2 of 3')).toBeTruthy();
    await sendAsItIs();
    expect(await screen.findByText('Adjust photo 3 of 3')).toBeTruthy();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByText(/Adjust photo/)).toBeNull());
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(1));
    expect(prepare.mock.calls[0]![0]).toHaveProperty('name', 'b.jpg');
  });

  it('names a photo the browser cannot open and moves on without sending it', async () => {
    preview.mockResolvedValueOnce({ kind: 'refused', reason: 'unreadable' });
    mount([]);
    choose([file()]);
    expect(await screen.findByText('A photo could not be read. Choose another file.')).toBeTruthy();
    expect(screen.queryByText(/Adjust photo/)).toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it('shows no hint for a good photo and the hints that fit a poor one, as it is edited', async () => {
    mount([]);
    choose([file()]);
    await screen.findByText('Adjust photo 1 of 1');
    await waitFor(() => expect(measure).toHaveBeenCalled());
    expect(screen.queryByRole('list', { name: 'Notes about this photo' })).toBeNull();
    measure.mockReturnValue({
      ...goodMetrics,
      longestSide: 420,
      laplacianVariance: 5,
      meanLuma: 30,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Turn right' }));
    const notes = await screen.findByRole('list', { name: 'Notes about this photo' });
    expect(within(notes).getByText(/Too small: under 500 px/)).toBeTruthy();
    expect(within(notes).getByText(/Looks blurry/)).toBeTruthy();
    expect(within(notes).getByText(/Too dark/)).toBeTruthy();
    expect(within(notes).queryByText(/Too bright/)).toBeNull();
    // The hints never stop the seller from sending the photo.
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send photo' }).disabled).toBe(
      false,
    );
  });
});

describe('take a photo with the camera (photo studio 4c)', () => {
  const stream = { id: 'stream' } as unknown as MediaStream;

  it('offers the camera only where the browser has one', () => {
    vi.mocked(cameraSupported).mockReturnValue(false);
    mount([]);
    expect(screen.queryByRole('button', { name: 'Take a photo' })).toBeNull();
  });

  it('shows the live picture with light and shake warnings, then sends the photo to the adjust step', async () => {
    vi.mocked(openCamera).mockResolvedValue({ kind: 'ready', stream });
    vi.mocked(sampleFrame).mockReturnValue(new Uint8Array(100).fill(20));
    const shot = file('camera.jpg');
    vi.mocked(takeFrame).mockResolvedValue(shot);
    mount([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Take a photo' }));
    expect(
      await screen.findByText('Not enough light. Move to daylight or near a window.'),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(await screen.findByText('Adjust photo 1 of 1')).toBeTruthy();
    // The dialog's effect cleanup stops the camera. React runs it as a passive effect after the
    // commit that shows the adjust step, so the heading can be found a moment before it ran.
    await waitFor(() => expect(stopCamera).toHaveBeenCalledWith(stream));
    // Nothing is sent until the seller sends it from the adjust step.
    expect(call).not.toHaveBeenCalled();
  });

  it('says what to do when the camera is blocked, and sends nothing', async () => {
    vi.mocked(openCamera).mockResolvedValue({ kind: 'failed', reason: 'denied' });
    mount([]);
    fireEvent.click(await screen.findByRole('button', { name: 'Take a photo' }));
    expect(await screen.findByText(/The camera is blocked for this page/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Take photo' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/The camera is blocked/)).toBeNull());
    expect(call).not.toHaveBeenCalled();
  });
});

describe('HEIC photos (photo studio 4d)', () => {
  it('tells the seller how to get a JPEG when the browser cannot open a HEIC photo', async () => {
    preview.mockResolvedValueOnce({ kind: 'refused', reason: 'heic' });
    mount([]);
    choose([file('IMG_0001.HEIC')]);
    expect(await screen.findByText(/This browser can't open a HEIC photo/)).toBeTruthy();
    expect(screen.queryByText(/Adjust photo/)).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('adjusts and sends a HEIC photo the browser can open like any other', async () => {
    prepare.mockResolvedValue({ kind: 'ready', data: 'QUJD' });
    call.mockResolvedValue({ ok: true, status: 201, body: photo('h1') });
    mount([]);
    await pick([new File(['x'], 'IMG_0002.HEIC', { type: 'image/heic' })]);
    await waitFor(() => expect(screen.getByText('Main photo')).toBeTruthy());
  });
});
