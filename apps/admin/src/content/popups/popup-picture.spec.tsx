// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../library-picture.ts', async (original) => ({
  ...(await original<object>()),
  uploadLibraryPicture: vi.fn(),
}));

import { callApi } from '../../api/client.ts';
import { uploadLibraryPicture } from '../library-picture.ts';
import { PopupEditor } from './popup-editor.tsx';
import { emptyForm, type PopupFormState } from './popup-form.ts';
import { POPUP_EDIT_PERMISSION, gatesOf, pictureAccessOf } from './popup-types.ts';
import { agree } from '../../../test/confirm-question.ts';

// The pictures of a popup window (popup upgrade PR 3.3): chosen from the slide library or the
// ready-made ones, uploaded with the slide key only, and one for phones beside the main one.

const call = vi.mocked(callApi);
const upload = vi.mocked(uploadLibraryPicture);
const uuid = (n: number) => `0190a000-0000-7000-8000-0000000000${n}`;
const failed = { ok: false, failure: { status: 503, code: 'network' } };
let library: (path: string) => unknown;

const libraryReads = () =>
  call.mock.calls.map(([, path]) => path).filter((path) => path.includes('slide-images'));

beforeEach(() => {
  vi.clearAllMocks();
  library = () => ({ ok: true, body: { items: [], nextBefore: null } });
  call.mockImplementation((_method, path) =>
    Promise.resolve((path.includes('slide-images') ? library(path) : failed) as never),
  );
  vi.stubGlobal('createImageBitmap', () =>
    Promise.resolve({ width: 1600, height: 600, close: () => {} }),
  );
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount(patch: Partial<PopupFormState> = {}, slideKeys = ['read', 'edit']) {
  const start: PopupFormState = {
    ...emptyForm(new Date('2026-12-23T00:00:00Z'), 'Australia/Brisbane'),
    internalName: 'Eid',
    headline: 'Eid specials',
    ctaLabel: 'Shop',
    ...patch,
  };
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone="Australia/Brisbane">
      <PopupEditor
        popup={null}
        start={start}
        gates={gatesOf([POPUP_EDIT_PERMISSION])}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        pictures={pictureAccessOf(
          slideKeys.map((key) => `storefront.slide.${key}`),
          'AU',
        )}
      />
    </NextIntlClientProvider>,
  );
}
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const picker = (title: string) => within(screen.getByRole('dialog', { name: title }));
const group = (name: RegExp) => screen.getByRole('group', { name });
const saved = () => {
  const post = call.mock.calls.find(([method]) => method === 'POST');
  return (post?.[2] as { content: { image: unknown } } | undefined)?.content.image;
};

describe('popup pictures', () => {
  it('lists the uploaded pictures a page at a time and uses the chosen one', async () => {
    library = (path) => ({
      ok: true,
      body: path.includes('before=')
        ? { items: [{ imageId: uuid(12), createdAt: '2026-12-01T00:00:00Z' }], nextBefore: null }
        : {
            items: [{ imageId: uuid(11), createdAt: '2026-12-20T04:00:00Z' }],
            nextBefore: uuid(11),
          },
    });
    mount();
    press('Choose a picture');
    const dialog = picker('Choose a picture');
    expect(await dialog.findByLabelText('20 Dec 2026, 2:00 pm')).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'Show more' }));
    fireEvent.click(await dialog.findByLabelText('1 Dec 2026, 10:00 am'));
    expect(dialog.queryByRole('button', { name: 'Show more' })).toBeNull();
    expect(libraryReads()).toEqual([
      'storefront/admin/slide-images',
      `storefront/admin/slide-images?before=${uuid(11)}`,
    ]);
    fireEvent.click(dialog.getByRole('button', { name: 'Use this picture' }));
    expect(
      group(/^Picture/)
        .querySelector('img')
        ?.getAttribute('src'),
    ).toBe(`/api/storefront/slide-images/AU/${uuid(12)}/desktop-small`);
    // It needs its words before it is saved, unless it is decoration.
    press('Save to draft');
    expect(screen.getByText('Describe the picture, or mark it as decoration.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Picture description'), { target: { value: 'Dates' } });
    press('Save to draft');
    await waitFor(() =>
      expect(saved()).toEqual({ ref: uuid(12), alt: 'Dates', decorative: false, phone: null }),
    );
  });

  it('says why the list failed and reads it again', async () => {
    library = () => failed;
    mount();
    press('Choose a picture');
    const dialog = picker('Choose a picture');
    expect(await dialog.findByText('The uploaded pictures could not be loaded.')).toBeTruthy();
    library = () => ({ ok: true, body: { items: [], nextBefore: null } });
    fireEvent.click(dialog.getByRole('button', { name: 'Try again' }));
    expect(await dialog.findByText('No picture has been uploaded yet.')).toBeTruthy();
    expect(dialog.getByLabelText('Apples')).toBeTruthy();
  });

  it('offers only the ready-made pictures without the slide keys, and says so', () => {
    mount({}, []);
    expect(screen.queryByLabelText('Upload a picture')).toBeNull();
    expect(screen.getByText(/needs permission to edit slides/)).toBeTruthy();
    press('Choose a picture');
    const dialog = picker('Choose a picture');
    expect(dialog.getByText(/needs permission to view slides/)).toBeTruthy();
    expect(libraryReads()).toEqual([]);
    fireEvent.click(dialog.getByLabelText('Meat'));
    fireEvent.click(dialog.getByRole('button', { name: 'Use this picture' }));
    expect(screen.getByRole('button', { name: 'Remove picture' })).toBeTruthy();
  });

  it('uploads a wide phone picture, holds the save meanwhile and sends both', async () => {
    let finish: (sent: Awaited<ReturnType<typeof uploadLibraryPicture>>) => void = () => {};
    upload.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    mount({ imageRef: 'meat', alt: 'Lamb' });
    fireEvent.change(screen.getByLabelText('Upload a phone picture'), {
      target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Use this part' }));
    expect(await screen.findByText('Uploading…')).toBeTruthy();
    fireEvent.submit(screen.getByRole('form'));
    expect(saved()).toBeUndefined();
    finish({ kind: 'ready', imageId: uuid(21), preview: 'data:image/jpeg;base64,eA==' });
    await waitFor(() =>
      expect(
        group(/^Phone picture/)
          .querySelector('img')
          ?.getAttribute('src'),
      ).toBe('data:image/jpeg;base64,eA=='),
    );
    // No separate tall file: the phone picture is a wide one of its own.
    expect(upload.mock.lastCall?.slice(1, 3)).toEqual([null, 'csrf-1']);
    press('Save to draft');
    await waitFor(() =>
      expect(saved()).toEqual({
        ref: 'meat',
        alt: 'Lamb',
        decorative: false,
        phone: { ref: uuid(21) },
      }),
    );
  });

  it('takes the phone picture away with the main one', async () => {
    mount({ imageRef: 'meat', alt: 'Lamb', phoneRef: 'apple' });
    press('Remove picture');
    await agree();
    expect(screen.queryByRole('group', { name: /^Phone picture/ })).toBeNull();
    press('Choose a picture');
    fireEvent.click(screen.getByLabelText('Meat'));
    press('Use this picture');
    expect(group(/^Phone picture/).querySelector('img')).toBeNull();
  });

  it('marks a picture that is no longer in the library', async () => {
    mount({ imageRef: uuid(11), alt: 'Dates' });
    call.mockImplementation(() =>
      Promise.resolve({
        ok: false,
        failure: {
          status: 400,
          code: 'validation.failed',
          details: { fields: [{ path: 'content.image.ref', code: 'not-found' }] },
        },
      } as never),
    );
    press('Save to draft');
    expect(await screen.findByText(/This picture is no longer in the library/)).toBeTruthy();
    expect(group(/^Picture/).getAttribute('aria-invalid')).toBe('true');
  });
});
