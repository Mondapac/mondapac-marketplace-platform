// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('../../categories/image-prepare.ts', async (original) => ({
  ...(await original<object>()),
  prepareImage: vi.fn(() => Promise.resolve({ kind: 'ready', data: 'eA==' })),
}));

import { callApi } from '../../api/client.ts';
import { popupChanges, type ChangeWords } from './popup-changes.ts';
import { PopupEditor } from './popup-editor.tsx';
import { emptyForm, formOf, requestOf, type PopupFormState } from './popup-form.ts';
import { PopupNew } from './popup-new.tsx';
import {
  gatesOf,
  pictureAccessOf,
  type PopupContent,
  type PopupDetail,
  type PopupPicture,
  type PopupVersion,
} from './popup-types.ts';

// The picture-only popup (popup upgrade PR 3.7): the designed picture, its words, what it opens and
// its tall picture for phones, from the start window to the review.

const call = vi.mocked(callApi);
const ZONE = 'Australia/Brisbane';
const uuid = (n: number) => `0190a000-0000-7000-8000-0000000000${n}`;
const failed = { ok: false, failure: { status: 503, code: 'network' } };
let answers: (method: string, path: string) => unknown;
let size: { width: number; height: number };

beforeEach(() => {
  vi.clearAllMocks();
  answers = () => failed;
  size = { width: 1600, height: 1200 };
  call.mockImplementation((method, path) => Promise.resolve(answers(method, path) as never));
  vi.stubGlobal('createImageBitmap', () => Promise.resolve({ ...size, close: () => {} }));
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const wrap = (children: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages} timeZone={ZONE}>
      {children}
    </NextIntlClientProvider>,
  );
const EDITOR = {
  csrfToken: 'csrf-1',
  zone: ZONE,
  pictures: pictureAccessOf(['storefront.slide.read', 'storefront.slide.edit'], 'AU'),
};
const design = (patch: Partial<PopupFormState> = {}): PopupFormState => ({
  ...emptyForm(new Date('2026-12-23T00:00:00Z'), ZONE),
  layout: 'picture',
  internalName: 'Eid poster',
  pictureRef: uuid(11),
  description: 'Eid Mubarak from Mondapac',
  linkPath: '/offers',
  ...patch,
});
const mount = (patch: Partial<PopupFormState> = {}) =>
  wrap(
    <PopupEditor
      popup={null}
      start={design(patch)}
      gates={gatesOf(['storefront.popup.edit'])}
      {...EDITOR}
    />,
  );
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const bodies = (path: string) =>
  call.mock.calls
    .filter(([method, at]) => method === 'POST' && at === path)
    .map(([, , body]) => body as Record<string, unknown>);
const saved = () => bodies('storefront/admin/popups')[0]?.content;
const picture = (name: RegExp) => screen.getByRole('group', { name }).querySelector('img');
const file = () => new File(['x'], 'poster.png', { type: 'image/png' });
const upload = (label: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file()] } });

describe('the start window', () => {
  const start = () =>
    wrap(<PopupNew gates={{ edit: true, pause: false, approve: false }} {...EDITOR} />);
  const option = (name: string) => screen.getByRole<HTMLInputElement>('radio', { name });

  it('starts a picture-only popup, whose picture, words and page are still to be given', () => {
    start();
    fireEvent.click(option('Picture only'));
    press('Continue');
    expect(screen.getByText(/Popup window, picture only/)).toBeTruthy();
    expect(screen.queryByLabelText('Headline')).toBeNull();
    press('Save to draft');
    for (const text of [
      'Choose or upload the picture.',
      /^Type what the picture says\. Without it/,
      /^Choose what the picture opens/,
    ]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toEqual([]);
  });

  it('has none for a top bar, and lets go of one that was chosen', () => {
    start();
    fireEvent.click(option('Picture only'));
    fireEvent.click(option('Top bar'));
    expect(option('Picture only').disabled).toBe(true);
    expect(option('Blank').checked).toBe(true);
    fireEvent.click(option('Popup window'));
    expect(option('Picture only').disabled).toBe(false);
  });
});

describe('the editor of a picture-only popup', () => {
  it('sends the picture and its words, and nothing of a card', async () => {
    mount({
      headline: 'Left over',
      imageRef: 'meat',
      dismissLabel: 'Not now',
      description: 'Eid Mubarak\nfrom Mondapac ',
    });
    press('Save to draft');
    await waitFor(() =>
      expect(saved()).toEqual({
        layout: 'picture',
        picture: {
          desktop: { ref: uuid(11) },
          phone: null,
          description: 'Eid Mubarak from Mondapac',
          linkPath: '/offers',
        },
        dismissLabel: 'Not now',
        offer: null,
      }),
    );
  });

  it('needs no page once the picture is not a link', async () => {
    mount({ linkPath: '' });
    press('Save to draft');
    expect(screen.getByText(/^Choose what the picture opens/)).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: 'The picture opens a page' }));
    press('Save to draft');
    await waitFor(() => expect(saved()).toMatchObject({ picture: { linkPath: null } }));
  });

  it('warns that phones show the picture smaller, unless no phone sees it', () => {
    mount();
    const devices = (value: string) =>
      fireEvent.change(screen.getByLabelText('Devices'), { target: { value } });
    expect(screen.getByText(/Text may be too small on phones/)).toBeTruthy();
    devices('desktop');
    expect(screen.queryByRole('group', { name: /^Phone picture/ })).toBeNull();
    devices('all');
    expect(screen.getByRole('group', { name: /^Phone picture/ })).toBeTruthy();
  });

  it('uploads each picture by itself, in its own shape', async () => {
    let made = 30;
    answers = (method, path) =>
      method === 'POST' && path.endsWith('slide-images')
        ? { ok: true, body: { imageId: uuid((made += 1)) } }
        : failed;
    mount({ pictureRef: '' });
    upload('Upload a designed picture');
    fireEvent.click(await screen.findByRole('button', { name: 'Use this part' }));
    await waitFor(() => expect(picture(/^Designed picture/)).toBeTruthy());
    size = { width: 640, height: 800 };
    upload('Upload a phone picture');
    // The smallest phone picture the library takes.
    expect(await screen.findByText('The picture will be 640 × 800 px.')).toBeTruthy();
    press('Use this part');
    await waitFor(() => expect(picture(/^Phone picture/)).toBeTruthy());
    expect(bodies('storefront/admin/slide-images')).toEqual([
      { popup: 'eA==' },
      { mobile: 'eA==' },
    ]);
    expect(screen.queryByText(/Text may be too small on phones/)).toBeNull();
    press('Save to draft');
    await waitFor(() =>
      expect(saved()).toMatchObject({
        picture: { desktop: { ref: uuid(31) }, phone: { ref: uuid(32) } },
      }),
    );
  });

  it('does not send a designed picture under 800 px wide', async () => {
    size = { width: 700, height: 700 };
    mount();
    upload('Upload a designed picture');
    expect(await screen.findByText(/gives at most 700 px wide.*at least 800 px/)).toBeTruthy();
    const use = screen.getByRole<HTMLButtonElement>('button', { name: 'Use this part' });
    expect(use.disabled).toBe(true);
  });

  it('offers only the library pictures of the shape, and no ready-made one', async () => {
    answers = (_method, path) =>
      path.includes('slide-images')
        ? {
            ok: true,
            body: {
              items: [{ imageId: uuid(12), createdAt: '2026-12-20T04:00:00Z' }],
              nextBefore: null,
            },
          }
        : failed;
    mount();
    const reads = () =>
      call.mock.calls.map(([, path]) => path).filter((path) => path.includes('slide-images'));
    press('Choose a designed picture');
    const dialog = within(screen.getByRole('dialog', { name: 'Choose a designed picture' }));
    fireEvent.click(await dialog.findByLabelText('20 Dec 2026, 2:00 pm'));
    expect(dialog.queryByLabelText('Meat')).toBeNull();
    fireEvent.click(dialog.getByRole('button', { name: 'Use this picture' }));
    expect(picture(/^Designed picture/)?.getAttribute('src')).toBe(
      `/api/storefront/slide-images/AU/${uuid(12)}/popup-small`,
    );
    press('Choose a phone picture');
    await screen.findByLabelText('20 Dec 2026, 2:00 pm');
    expect(reads()).toEqual([
      'storefront/admin/slide-images?shape=popup',
      'storefront/admin/slide-images?shape=mobile',
    ]);
  });

  it('marks a picture that was not uploaded in the shape', async () => {
    answers = (method) =>
      method === 'POST'
        ? {
            ok: false,
            failure: {
              status: 400,
              code: 'validation.failed',
              details: { fields: [{ path: 'content.picture.desktop.ref', code: 'shape' }] },
            },
          }
        : failed;
    mount();
    press('Save to draft');
    expect(await screen.findByText(/does not have the shape needed here/)).toBeTruthy();
  });
});

const poster = (patch: Partial<PopupPicture> = {}): PopupContent => ({
  layout: 'picture',
  eyebrow: null,
  headline: null,
  body: null,
  ctaLabel: null,
  ctaPath: null,
  dismissLabel: null,
  image: null,
  picture: {
    desktop: { ref: uuid(11) },
    phone: { ref: uuid(12) },
    description: 'Eid Mubarak from Mondapac',
    linkPath: '/offers',
    ...patch,
  },
});
const version = (versionNo: number, content: PopupContent): PopupVersion => ({
  id: `v${versionNo}`,
  versionNo,
  internalName: 'Eid poster',
  format: 'modal',
  content,
  targeting: {
    audience: 'everyone',
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
  },
  timing: { trigger: 'delay', delaySeconds: 5, restDays: 7, maxViews: 3 },
  priority: 50,
  startsAt: '2026-12-01T00:00:00.000Z',
  endsAt: '2026-12-31T00:00:00.000Z',
  endsWithOffer: false,
  createdAt: '2026-12-09T00:00:00.000Z',
  approvedAt: null,
});
const popup = (draft: PopupVersion): PopupDetail => ({
  id: uuid(99),
  format: 'modal',
  internalName: 'Eid poster',
  status: 'pending',
  startsAt: draft.startsAt,
  endsAt: draft.endsAt,
  priority: 50,
  hasDraft: true,
  updatedAt: draft.createdAt,
  attention: [],
  draft,
  live: null,
  blockedFields: ['content.picture.description'],
  offers: {},
  pending: true,
  submittedBy: null,
  ownDraft: false,
  versions: [],
});

describe('a saved picture-only popup', () => {
  it('comes back as it was sent', () => {
    for (const content of [poster(), poster({ phone: null, linkPath: null })]) {
      const form = formOf(popup(version(1, content)), ZONE);
      expect(requestOf(form, ZONE, false)?.content).toEqual({
        layout: 'picture',
        picture: content.picture,
        dismissLabel: null,
        offer: null,
      });
    }
  });

  it('is reviewed with its pictures large and its words beside them', () => {
    wrap(
      <PopupEditor
        popup={popup(version(1, { ...poster(), dismissLabel: 'Later' }))}
        gates={{ edit: true, pause: false, approve: true }}
        {...EDITOR}
        startReview
      />,
    );
    expect(screen.getByText('What the picture says', { selector: 'li' })).toBeTruthy();
    const dialog = within(screen.getByRole('dialog'));
    expect(
      dialog
        .getAllByRole('img', { name: 'Eid Mubarak from Mondapac' })
        .map((each) => each.getAttribute('src')),
    ).toEqual([
      `/api/storefront/slide-images/AU/${uuid(11)}/popup`,
      `/api/storefront/slide-images/AU/${uuid(12)}/mobile-small`,
    ]);
    expect(dialog.getByText('Picture opens')).toBeTruthy();
    expect(dialog.getByText('“Not now” text')).toBeTruthy();
  });

  it('is compared by its pictures, words and page', () => {
    const words = {
      image: (ref: string) => `picture ${ref.slice(-2)}`,
      devices: String,
      page: ({ scope }) => scope,
      trigger: ({ trigger }) => trigger,
      frequency: ({ maxViews }) => String(maxViews),
      instant: String,
      everyArea: 'every area',
    } as Partial<ChangeWords> as ChangeWords;
    const next = poster({ desktop: { ref: uuid(13) }, phone: null, linkPath: null });
    expect(popupChanges(version(1, poster()), version(2, next), words).changes).toEqual([
      { field: 'picture', before: ['picture 11'], after: ['picture 13'] },
      { field: 'picturePhone', before: ['picture 12'], after: [] },
      { field: 'link', before: ['/offers'], after: [] },
    ]);
  });
});
