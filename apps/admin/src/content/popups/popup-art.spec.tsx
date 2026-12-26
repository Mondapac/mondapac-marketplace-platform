// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../library-picture.ts', async (original) => ({
  ...(await original<object>()),
  uploadLibraryPicture: vi.fn(),
  uploadPopupPicture: vi.fn(),
}));

import { callApi } from '../../api/client.ts';
import { TRANSLATION_LANGUAGES_PATH } from '../../translations/types.ts';
import { uploadLibraryPicture, uploadPopupPicture } from '../library-picture.ts';
import { agree } from '../../../test/confirm-question.ts';
import { useCrop } from '../../../test/use-crop.ts';
import { PopupEditor } from './popup-editor.tsx';
import {
  emptyForm,
  formOf,
  mapProblems,
  newArtRow,
  requestOf,
  validate,
  type PopupFormState,
} from './popup-form.ts';
import { PopupReviewDialog } from './popup-review-dialog.tsx';
import {
  POPUP_EDIT_PERMISSION,
  gatesOf,
  pictureAccessOf,
  type PopupContent,
  type PopupDetail,
  type PopupVersion,
  type SignUpArt,
} from './popup-types.ts';

// The looks and pictures of a sign-up form (guest sign-up PR 1.4): one tall and one wide picture for
// each language, the discount they may promise, and an approval that shows them all.

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const TALL = '0190a000-0000-7000-8000-0000000000a1';
const WIDE = '0190a000-0000-7000-8000-0000000000a2';
const FA = '0190a000-0000-7000-8000-0000000000b1';
const languages = [
  { code: 'fa', englishName: 'Persian', state: 'published' },
  { code: 'ar', englishName: 'Arabic', state: 'draft' },
  { code: 'tr', englishName: 'Turkish', state: 'turned-off' },
];

beforeEach(() => {
  vi.clearAllMocks();
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      (path === TRANSLATION_LANGUAGES_PATH
        ? { ok: true, body: { languages } }
        : path.includes('slide-images')
          ? { ok: true, body: { items: [], nextBefore: null } }
          : { ok: false, failure: { status: 503, code: 'network' } }) as never,
    ),
  );
  vi.stubGlobal('createImageBitmap', () =>
    Promise.resolve({ width: 1920, height: 1500, close: () => {} }),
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

const show = (node: ReactElement) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
      {node}
    </NextIntlClientProvider>,
  );
const formWith = (patch: Partial<PopupFormState> = {}): PopupFormState => ({
  ...emptyForm(new Date('2026-12-26T00:00:00Z'), ZONE),
  layout: 'sign-up',
  internalName: 'Guest sign-up',
  headline: 'Join us',
  trigger: 'page-number',
  noEnd: true,
  ...patch,
});
const mount = (patch: Partial<PopupFormState> = {}) =>
  show(
    <PopupEditor
      popup={null}
      start={formWith(patch)}
      gates={gatesOf([POPUP_EDIT_PERMISSION])}
      csrfToken="csrf-1"
      zone={ZONE}
      pictures={pictureAccessOf(['storefront.slide.read', 'storefront.slide.edit'], 'AU')}
    />,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const content = () =>
  (
    call.mock.calls.find(([method]) => method === 'POST')?.[2] as
      { content: Record<string, unknown> } | undefined
  )?.content;
const file = () => ({ target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });

describe('the look of a sign-up form in the editor', () => {
  it('is text only at first, and is always sent by its name', async () => {
    mount();
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Text only' }).checked).toBe(true);
    expect(screen.queryByLabelText('Upload a picture')).toBeNull();
    press('Save to draft');
    await waitFor(() => expect(content()).toMatchObject({ look: 'text', art: null, offer: null }));
  });

  it('uploads the tall picture and the wide phone one, each cut to its shape', async () => {
    vi.mocked(uploadPopupPicture).mockResolvedValue({ kind: 'ready', imageId: TALL, preview: '' });
    vi.mocked(uploadLibraryPicture).mockResolvedValue({
      kind: 'ready',
      imageId: WIDE,
      preview: '',
    });
    mount();
    fireEvent.click(screen.getByRole('radio', { name: 'Designed picture' }));
    press('Save to draft');
    expect(screen.getByText('Choose or upload the picture.')).toBeTruthy();
    expect(screen.getByText(/^Type what the picture says\./u)).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Upload a picture'), file());
    await useCrop();
    expect(await screen.findByText(/phones show the text only\.$/u)).toBeTruthy();
    expect(vi.mocked(uploadPopupPicture).mock.lastCall?.[1]).toBe('mobile');
    fireEvent.change(screen.getByLabelText('Upload a phone picture'), file());
    // Typed while the phone picture is on its way: neither edit loses the other.
    fireEvent.change(screen.getByLabelText('What the picture says'), {
      target: { value: ' Fresh food,\n every week ' },
    });
    await useCrop();
    await waitFor(() => expect(screen.queryByText(/phones show the text only\.$/u)).toBeNull());
    expect(vi.mocked(uploadLibraryPicture).mock.lastCall?.[1]).toBeNull();
    press('Save to draft');
    await waitFor(() =>
      expect(content()).toMatchObject({
        look: 'designed',
        art: {
          desktop: { ref: TALL },
          phone: { ref: WIDE },
          description: 'Fresh food, every week',
          byLanguage: {},
        },
        offer: null,
      }),
    );
  });

  it('asks the library for the shape of each place', async () => {
    mount({ look: 'designed' });
    const shapes = () =>
      call.mock.calls.map(([, path]) => /shape=(\w+)/u.exec(path)?.[1]).filter(Boolean);
    press('Choose a picture');
    await waitFor(() => expect(shapes()).toEqual(['mobile']));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    press('Choose a phone picture');
    await waitFor(() => expect(shapes()).toEqual(['mobile', 'wide']));
  });

  it('lets only a picture beside its text have no words', () => {
    const art = [{ ...newArtRow(), pictureRef: TALL, decorative: true }];
    mount({ look: 'picture-text', art });
    expect(screen.queryByLabelText('What the picture says')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Designed picture' }));
    expect(screen.getByLabelText('What the picture says')).toBeTruthy();
    expect(screen.queryByRole('switch', { name: /no words/u })).toBeNull();
    expect(validate(formWith({ look: 'designed', art }), ZONE).fields).toEqual({
      'art.main.description': 'required',
    });
    expect(validate(formWith({ look: 'picture-text', art }), ZONE).fields).toEqual({});
    expect(requestOf(formWith({ look: 'picture-text', art }), ZONE, true)).toMatchObject({
      content: { art: { description: null } },
    });
  });

  it('warns about an amount in the words of the picture', () => {
    mount({
      look: 'designed',
      art: [{ ...newArtRow(), pictureRef: TALL, description: '20% off' }],
    });
    expect(screen.getByText(/To promise a discount, link it under Offer/u)).toBeTruthy();
    expect(screen.getByText(/this form has no offer/u)).toBeTruthy();
    cleanup();
    mount({
      look: 'designed',
      offer: { kind: 'first-order' },
      art: [{ ...newArtRow(), pictureRef: TALL, description: '$10 off' }],
    });
    expect(screen.getByText(/Write exactly what is on the picture/u)).toBeTruthy();
    expect(screen.getByText(/must be exactly the one under Offer/u)).toBeTruthy();
  });

  it('gives a language its own pictures, and asks before it takes them away', async () => {
    mount({
      look: 'designed',
      art: [{ ...newArtRow(), pictureRef: TALL, description: 'Fresh food' }],
    });
    // The Market's own language is the main picture; one turned off is not offered.
    const choice = await screen.findByLabelText<HTMLSelectElement>('Language');
    expect([...choice.options].map(({ value }) => value)).toEqual(['fa', 'ar']);
    press('Add language');
    const persian = () => screen.queryByRole('group', { name: 'Persian' });
    expect(persian()).not.toBeNull();
    expect(document.activeElement).toBe(persian());
    expect(screen.getByRole('button', { name: 'Choose a phone picture, Persian' })).toBeTruthy();
    press('Save to draft');
    expect(within(persian()!).getByText('Choose or upload the picture.')).toBeTruthy();
    expect(content()).toBeUndefined();
    press('Remove Persian pictures');
    expect(persian()).not.toBeNull();
    await agree();
    expect(persian()).toBeNull();
    expect(document.activeElement?.textContent).toBe('Pictures in other languages');
    press('Save to draft');
    await waitFor(() => expect(content()).toMatchObject({ art: { byLanguage: {} } }));
  });
});

describe('without a list of languages', () => {
  it('says why none can be added', async () => {
    call.mockResolvedValue({ ok: false, failure: { status: 403, code: 'access.denied' } } as never);
    mount({ look: 'designed' });
    expect(await screen.findByText(/^The languages could not be read/u)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add language' })).toBeNull();
  });
});

const signUpContent = (patch: Partial<PopupContent> = {}): PopupContent => ({
  layout: 'sign-up',
  eyebrow: null,
  headline: 'Join us',
  body: null,
  benefits: [],
  ctaLabel: null,
  ctaPath: null,
  dismissLabel: null,
  image: null,
  offer: null,
  ...patch,
});
const art: SignUpArt = {
  desktop: { ref: TALL },
  phone: { ref: WIDE },
  description: 'Fresh food',
  byLanguage: { fa: { desktop: { ref: FA }, phone: null, description: 'غذای تازه' } },
};
const version = (content: PopupContent, versionNo = 2): PopupVersion => ({
  id: `v${versionNo}`,
  versionNo,
  internalName: 'Guest sign-up',
  format: 'modal',
  content,
  targeting: {
    audience: 'guests',
    holdoutPercent: 50,
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
  },
  timing: { trigger: 'page-number', pageNumber: 3, delaySeconds: 5, restDays: 14, maxViews: 3 },
  priority: 80,
  startsAt: '2026-12-25T00:00:00Z',
  endsAt: '9999-12-31T00:00:00Z',
  noEnd: true,
  endsWithOffer: false,
  createdAt: '2026-12-24T00:00:00Z',
  approvedAt: null,
});
const detail = (content: PopupContent, live: PopupVersion | null = null): PopupDetail => ({
  id: 'p1',
  format: 'modal',
  internalName: 'Guest sign-up',
  status: 'pending',
  startsAt: '2026-12-25T00:00:00Z',
  endsAt: '9999-12-31T00:00:00Z',
  noEnd: true,
  priority: 80,
  hasDraft: true,
  updatedAt: '2026-12-24T00:00:00Z',
  attention: [],
  draft: version(content),
  live,
  blockedFields: [],
  pending: true,
  offers: {},
  submittedBy: null,
  ownDraft: false,
  signUpForms: true,
  versions: [],
});

describe('the pictures as the API keeps them', () => {
  it('come back into the form and go out the same', () => {
    const form = formOf(detail(signUpContent({ look: 'designed', art })), ZONE);
    expect(form.art.map(({ language }) => language)).toEqual(['', 'fa']);
    expect(requestOf(form, ZONE, false)).toMatchObject({ content: { look: 'designed', art } });
  });

  it('take their problems back to the language they belong to', () => {
    const { fields, other } = mapProblems(formWith({ look: 'designed' }), [
      { path: 'content.art.desktop.ref', code: 'not-found' },
      { path: 'content.art.byLanguage.fa.phone.ref', code: 'shape' },
      { path: 'content.art.byLanguage.zh-Hant.description', code: 'markup' },
      { path: 'content.artful', code: 'markup' },
    ]);
    expect(fields).toEqual({
      'art.main.picture': 'gone',
      'art.fa.phone': 'shape',
      'art.zh-Hant.description': 'markup',
    });
    expect(other).toHaveLength(1);
    const { fields: whole } = mapProblems(formWith(), [{ path: 'content.art', code: 'too-large' }]);
    expect(whole).toEqual({ 'art.main.description': 'too-large' });
  });
});

describe('the pictures in the review', () => {
  const review = (popup: PopupDetail) => {
    show(
      <PopupReviewDialog
        open
        popup={popup}
        zone={ZONE}
        categories={{ rowOf: () => null, pathOf: () => [] } as never}
        marketId="AU"
        csrfToken="csrf-1"
        onClose={() => {}}
        onDone={() => {}}
        onStale={() => {}}
      />,
    );
    return within(screen.getByRole('dialog'));
  };

  it('shows every language with its pictures and what they say, and what changed', () => {
    const dialog = review(
      detail(
        signUpContent({ look: 'designed', art }),
        version(signUpContent({ look: 'designed', art: { ...art, byLanguage: {} } }), 1),
      ),
    );
    const main = within(dialog.getByRole('region', { name: 'Main language' }));
    expect(
      main.getAllByRole('img', { name: 'Fresh food' }).map((img) => img.getAttribute('src')),
    ).toEqual([
      `/api/storefront/slide-images/AU/${TALL}/mobile-small`,
      `/api/storefront/slide-images/AU/${WIDE}/desktop-small`,
    ]);
    const persian = within(dialog.getByRole('region', { name: 'Persian' }));
    expect(persian.getAllByRole('img')).toHaveLength(1);
    expect(persian.getByText('غذای تازه')).toBeTruthy();
    expect(persian.getByText('Phones show the text only.')).toBeTruthy();
    expect(dialog.getByText(/^Persian: picture …\w+, no phone picture$/u)).toBeTruthy();
    expect(dialog.getByText('Persian: غذای تازه')).toBeTruthy();
    expect(dialog.queryByText('Look')).toBeNull();
    expect(dialog.getAllByRole('checkbox')).toHaveLength(1);
  });

  it('does not speak of phones for a form that is on desktops only', () => {
    const popup = detail(signUpContent({ look: 'designed', art: { ...art, phone: null } }));
    const draft = popup.draft!;
    const targeting = { ...draft.targeting!, devices: 'desktop' as const };
    const dialog = review({ ...popup, draft: { ...draft, targeting } });
    expect(dialog.getAllByText('This form is not shown on phones.')).toHaveLength(2);
    expect(dialog.queryByText('Phones show the text only.')).toBeNull();
  });

  it('needs a word from the approver that a picture sent without words has none', () => {
    const dialog = review(
      detail(
        signUpContent({ look: 'picture-text', art: { ...art, description: null, byLanguage: {} } }),
      ),
    );
    expect(dialog.getByText('Picture and text')).toBeTruthy();
    const [wordless, read] = dialog.getAllByRole('checkbox');
    fireEvent.click(read!);
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(dialog.getByText(/^Tick both boxes/u)).toBeTruthy();
    expect(wordless!.getAttribute('aria-invalid')).toBe('true');
    expect(call.mock.calls.some(([method]) => method === 'POST')).toBe(false);
    fireEvent.click(wordless!);
    fireEvent.click(dialog.getByRole('button', { name: 'Approve' }));
    expect(call.mock.calls.some(([method]) => method === 'POST')).toBe(true);
  });
});
