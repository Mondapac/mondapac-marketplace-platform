// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./popup-performance.tsx', () => ({ PopupPerformance: () => null }));

import { callApi } from '../../api/client.ts';
import { answerOf } from '../../../test/mega-menus-data.ts';
import { PreviewFrameOrigin } from '../pages/page-preview.tsx';
import { PopupEditor } from './popup-editor.tsx';
import { previewPages } from './popup-preview-subject.ts';
import { FRAME_PATIENCE_MS, SavedPopupPreview, fitFrame } from './popup-preview-window.tsx';
import type {
  PopupDetail,
  PopupOfferChoices,
  PopupTargeting,
  PopupVersion,
} from './popup-types.ts';

// The popup's Preview (popup upgrade PR 2.3): a one-time link for each opening, page, Show again
// and new tab; the saved version when nothing changed, else the form, checked as a save is and
// never saved.

const call = vi.mocked(callApi);
const SITE = 'http://storefront.localhost:3003';
const ID = '0190a000-0000-7000-8000-000000000003';
const CATEGORY = '0190a000-0000-7000-8000-0000000abcde';
/** What the offer picker of the editor reads: nothing to advertise. */
const NO_OFFERS: PopupOfferChoices = {
  promotions: 'on',
  firstOrder: {
    ref: { kind: 'first-order' },
    status: 'missing',
    state: 'ended',
    heldBy: null,
    label: null,
    startsAt: null,
    endsAt: null,
    timeZone: null,
    offerText: null,
    terms: null,
  },
  platform: [],
  more: false,
  chosen: null,
};
let minted = 0;
const link = (offer = 'none') => ({
  ok: true as const,
  status: 201,
  body: {
    url: `${SITE}/popup-preview?token=mpu1_${(minted += 1)}`,
    expiresAt: '2026-12-24T10:10:00.000Z',
    offer,
  },
});
const refused = (code: string, status: number, fields?: { path: string; code: string }[]) => ({
  ok: false as const,
  failure: { status, code, ...(fields === undefined ? {} : { details: { fields } }) },
});

const version = (targeting: Partial<PopupTargeting> = {}): PopupVersion => ({
  id: 'v4',
  versionNo: 4,
  internalName: 'Eid specials',
  format: 'modal',
  content: {
    eyebrow: null,
    headline: 'Eid specials are here',
    body: null,
    ctaLabel: 'Shop offers',
    ctaPath: '/offers',
    dismissLabel: null,
    image: null,
  },
  targeting: {
    audience: 'everyone',
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
    ...targeting,
  },
  timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
  priority: 50,
  startsAt: '2026-12-05T00:00:00Z',
  endsAt: '2026-12-20T00:00:00Z',
  endsWithOffer: false,
  createdAt: '2026-12-03T00:00:00Z',
  approvedAt: null,
});
const popup = (patch: Partial<PopupDetail> = {}): PopupDetail => ({
  id: ID,
  format: 'modal',
  internalName: 'Eid specials',
  status: 'draft',
  startsAt: '2026-12-05T00:00:00Z',
  endsAt: '2026-12-20T00:00:00Z',
  priority: 50,
  hasDraft: true,
  updatedAt: '2026-12-03T02:00:00Z',
  draft: version(),
  live: null,
  blockedFields: [],
  offers: {},
  attention: [],
  pending: false,
  submittedBy: null,
  ownDraft: false,
  versions: [
    {
      endsAt: '2026-12-31T00:00:00Z',
      createdBy: { displayName: 'Sara' },
      id: 'v4',
      versionNo: 4,
      createdAt: '2026-12-03T00:00:00Z',
      approvedAt: null,
    },
  ],
  ...patch,
});

const mount = (children: ReactNode, origin: string | null = SITE) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PreviewFrameOrigin origin={origin}>{children}</PreviewFrameOrigin>
    </NextIntlClientProvider>,
  );
const editor = (
  detail: PopupDetail | null = popup(),
  {
    edit = true,
    review = false,
    origin = SITE,
  }: { edit?: boolean; review?: boolean; origin?: string | null } = {},
) =>
  mount(
    <PopupEditor
      popup={detail}
      gates={{ edit, pause: false, approve: review }}
      csrfToken="c1"
      zone="Australia/Brisbane"
      startReview={review}
    />,
    origin,
  );
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const frame = () => document.querySelector('iframe');
/** What the editor itself reads: offers, the popups beside it, and what its pickers ask for. */
const ofEditor = (path: string) =>
  path.includes('/popups/offers') || path.endsWith('/overlaps') || answerOf(path) !== null;
/** The requests of the preview. */
const asked = () => call.mock.calls.filter(([, path]) => !ofEditor(path));
const bodies = () => asked().map(([, , body]) => body);
const NO_OVERLAPS = { versionNo: 1, priority: 50, items: [], complete: true };
/** The answers of the next previews, first in first out; a plain link after them. */
let answers: unknown[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  minted = 0;
  answers = [];
  call.mockImplementation((_method, path) =>
    Promise.resolve(
      (path.includes('/popups/offers')
        ? { ok: true, status: 200, body: NO_OFFERS }
        : path.endsWith('/overlaps')
          ? { ok: true, status: 200, body: NO_OVERLAPS }
          : ofEditor(path)
            ? { ok: true, status: 200, body: answerOf(path) }
            : (answers.shift() ?? link())) as never,
    ),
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the pages of Show on', () => {
  it('come from the popup’s own targeting, each once', () => {
    const none = { scopeId: null };
    expect(previewPages([{ scope: 'all', ...none }]).pages.map(({ kind }) => kind)).toEqual([
      'home',
      'category',
      'product',
    ]);
    expect(
      previewPages([
        { scope: 'category', scopeId: ` ${CATEGORY.toUpperCase()} ` },
        { scope: 'category', scopeId: CATEGORY },
        { scope: 'product', scopeId: '' },
      ]),
    ).toEqual({
      pages: [{ kind: 'category', id: CATEGORY }, { kind: 'product' }],
      otherPages: false,
    });
    // A store or a landing page cannot be drawn behind the popup: the home page stands in.
    expect(previewPages([{ scope: 'seller', scopeId: ID }])).toEqual({
      pages: [{ kind: 'home' }],
      otherPages: true,
    });
  });
});

describe('the size of the frame', () => {
  it('is a real screen, scaled down to the room and never up', () => {
    expect(fitFrame('desktop', 1280, 800)).toEqual({ width: 1280, height: 800, scale: 1 });
    expect(fitFrame('desktop', 640, 400)).toEqual({ width: 1280, height: 800, scale: 0.5 });
    // Short room: the phone keeps a real height and shrinks.
    const phone = fitFrame('mobile', 1200, 500);
    expect(phone).toMatchObject({ width: 390, height: 667 });
    expect(phone.height * phone.scale).toBeCloseTo(500);
  });
});

describe('Preview in the popup editor', () => {
  it('shows the saved draft in a sandboxed frame when nothing changed', async () => {
    editor();
    press('Preview');
    await waitFor(() => expect(frame()?.src).toBe(`${SITE}/popup-preview?token=mpu1_1`));
    expect(asked()).toEqual([
      [
        'POST',
        'storefront/admin/popups/preview',
        { popupId: ID, versionId: 'v4', page: { kind: 'home' } },
        'c1',
      ],
    ]);
    expect(frame()?.title).toBe('Buyer site preview');
    expect(frame()?.getAttribute('sandbox')).toBe('allow-scripts allow-same-origin allow-popups');
    expect(frame()?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(screen.getByText('Preview · Eid specials')).toBeTruthy();
    expect(screen.getByText('Draft v4')).toBeTruthy();
    // A change of size keeps the frame: its link is spent.
    press('Phone');
    expect(frame()?.src).toBe(`${SITE}/popup-preview?token=mpu1_1`);
    expect(asked()).toHaveLength(1);
  });

  it('shows the form as it stands, unsaved, and saves nothing', async () => {
    editor();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'New words' } });
    press('Preview');
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(asked()).toHaveLength(1);
    expect(asked()[0]?.slice(0, 2)).toEqual(['POST', 'storefront/admin/popups/preview']);
    expect(bodies()[0]).toMatchObject({
      draft: { format: 'modal', content: { headline: 'New words' } },
      page: { kind: 'home' },
    });
    expect(bodies()[0]).not.toHaveProperty('versionId');
    expect(screen.getByText('Draft v4, with unsaved changes')).toBeTruthy();
  });

  it('marks the fields of a new popup that is not filled yet, and asks for no link', () => {
    editor(null);
    press('Preview');
    expect(
      screen.getByText('Some fields need attention before the popup can be previewed.'),
    ).toBeTruthy();
    expect(screen.getByLabelText('Headline').getAttribute('aria-invalid')).toBe('true');
    expect(asked()).toEqual([]);
    expect(frame()).toBeNull();
  });

  it('closes and marks the field the API refused in the unsaved form', async () => {
    answers = [refused('validation.failed', 400, [{ path: 'content.headline', code: 'url' }])];
    editor();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'See example.com' } });
    press('Preview');
    await waitFor(() =>
      expect(screen.getByLabelText('Headline').getAttribute('aria-invalid')).toBe('true'),
    );
    expect(document.querySelector('dialog[open]')).toBeNull();
  });

  it('gives a read-only admin the Preview too', async () => {
    editor(popup({ status: 'live', draft: null, live: version() }), { edit: false });
    press('Preview');
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(bodies()[0]).toMatchObject({ popupId: ID, versionId: 'v4' });
    expect(screen.getByText('Version 4, approved')).toBeTruthy();
  });

  it('asks for a new link for another page, Show again and the new tab', async () => {
    editor(
      popup({
        draft: version({
          pages: [
            { scope: 'home', scopeId: null, includeSubcategories: false },
            { scope: 'category', scopeId: CATEGORY, includeSubcategories: false },
          ],
        }),
      }),
    );
    press('Preview');
    await waitFor(() => expect(frame()).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Show on'), { target: { value: '1' } });
    await waitFor(() => expect(frame()?.src).toContain('mpu1_2'));
    expect(bodies()[1]).toMatchObject({ page: { kind: 'category', id: CATEGORY } });
    press('Show again');
    await waitFor(() => expect(frame()?.src).toContain('mpu1_3'));
    expect(bodies()[2]).toMatchObject({ page: { kind: 'category', id: CATEGORY } });
    const tab = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as never);
    press('Open on site ↗');
    await waitFor(() =>
      expect(tab.location.replace).toHaveBeenCalledWith(`${SITE}/popup-preview?token=mpu1_4`),
    );
    expect(tab.opener).toBeNull();
    // The frame keeps its own link.
    expect(frame()?.src).toContain('mpu1_3');
  });

  it('says why buyers would not see the popup', async () => {
    answers = [link('hidden')];
    editor(popup({ draft: version({ devices: 'mobile' }) }));
    press('Preview');
    expect(await screen.findByText(/The site hides a popup with it/)).toBeTruthy();
    // A popup for phones opens at the phone size.
    expect(screen.getByRole('button', { name: 'Phone' }).getAttribute('aria-pressed')).toBe('true');
    press('Desktop');
    expect(screen.getByText(/it is set to phones only/)).toBeTruthy();
  });

  it('says so when it did not load, by the API or by the frame, and tries again', async () => {
    answers = [refused('network', 0)];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // jsdom says every frame loaded: held back here, as for a site that does not answer.
    const hold = (event: Event) => event.stopImmediatePropagation();
    document.addEventListener('load', hold, true);
    editor();
    press('Preview');
    const failure = 'The preview didn’t load. Your changes are safe.';
    // Inside act up to the effects of the new frame: one of them starts the clock advanced below.
    const tryAgain = () =>
      act(async () => {
        press('Try again');
        await Promise.resolve();
      });
    expect(await screen.findByText(failure)).toBeTruthy();
    await tryAgain();
    expect(frame()).toBeTruthy();
    act(() => void vi.advanceTimersByTime(FRAME_PATIENCE_MS + 1));
    expect(screen.getByText(failure)).toBeTruthy();
    await tryAgain();
    expect(frame()).toBeTruthy();
    document.removeEventListener('load', hold, true);
    fireEvent.load(frame()!);
    act(() => void vi.advanceTimersByTime(FRAME_PATIENCE_MS + 1));
    expect(frame()).toBeTruthy();
    expect(screen.queryByText('Loading the preview…')).toBeNull();
  });

  it('never frames a site the panel may not frame', async () => {
    editor(popup(), { origin: null });
    press('Preview');
    expect(await screen.findByText(/can’t be shown inside the panel/)).toBeTruthy();
    expect(frame()).toBeNull();
  });

  it('closes on Escape and gives focus back to its button', async () => {
    editor();
    const button = screen.getByRole('button', { name: 'Preview' });
    button.focus();
    press('Preview');
    await waitFor(() => expect(frame()).toBeTruthy());
    fireEvent(document.querySelector('dialog[open]')!, new Event('cancel', { cancelable: true }));
    expect(document.querySelector('dialog[open]')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(button));
  });
});

describe('Preview elsewhere', () => {
  it('opens over the review dialog, which stays', async () => {
    editor(popup({ status: 'pending', pending: true }), { review: true });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(bodies()[0]).toMatchObject({ popupId: ID, versionId: 'v4' });
    fireEvent(frame()!.closest('dialog')!, new Event('cancel', { cancelable: true }));
    expect(frame()).toBeNull();
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('from the list reads the popup first, and can read it again', async () => {
    answers = [refused('network', 0), { ok: true, status: 200, body: popup() }];
    mount(
      <SavedPopupPreview
        popup={{ id: ID, internalName: 'Eid specials' }}
        csrfToken="c1"
        onClose={vi.fn()}
      />,
    );
    await screen.findByText('The preview didn’t load. Your changes are safe.');
    press('Try again');
    await waitFor(() => expect(frame()).toBeTruthy());
    expect(asked().map(([method, path]) => `${method} ${path}`)).toEqual([
      `GET storefront/admin/popups/${ID}`,
      `GET storefront/admin/popups/${ID}`,
      'POST storefront/admin/popups/preview',
    ]);
  });
});

describe('the language of the preview', () => {
  const answered = (translation: string | null, languages = ['fa', 'ar']) => {
    const { body, ...rest } = link();
    return { ...rest, body: { ...body, languages, translation } };
  };
  const language = () => screen.findByRole('combobox', { name: 'Language' });
  const choose = async (code: string) =>
    fireEvent.change(await language(), { target: { value: code } });

  it('offers English and the Published languages, and says what is not translated', async () => {
    answers = [answered(null), answered('none'), answered('some'), answered('all')];
    editor();
    press('Preview');
    expect([...(await language()).querySelectorAll('option')].map((o) => o.textContent)).toEqual([
      'English',
      'Persian',
      'Arabic',
    ]);
    await choose('fa');
    expect(await screen.findByText('No Persian text yet — buyers see English.')).toBeTruthy();
    press('Show again');
    expect(await screen.findByText(/^Some parts have no reviewed Persian text yet/u)).toBeTruthy();
    press('Show again');
    await waitFor(() => expect(screen.queryByText(/Persian text yet/u)).toBeNull());
    await waitFor(() => expect(bodies()).toHaveLength(4));
    const saved = { popupId: ID, versionId: 'v4', page: { kind: 'home' } };
    const persian = { ...saved, language: 'fa' };
    expect(bodies()).toEqual([saved, persian, persian, persian]);
  });

  it('names the saved popup with an unsaved form, so its unchanged words stay translated', async () => {
    answers = [answered(null)];
    editor();
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'New headline' } });
    press('Preview');
    await language();
    expect(bodies()[0]).toMatchObject({
      popupId: ID,
      draft: { content: { headline: 'New headline' } },
    });
    expect(bodies()[0]).not.toHaveProperty('versionId');
  });

  it('keeps the choice after a failure, and has none where only English is Published', async () => {
    answers = [answered(null), refused('unexpected', 500)];
    editor();
    press('Preview');
    await choose('ar');
    expect(await screen.findByText(/The preview didn’t load/u)).toBeTruthy();
    expect((await language()) as HTMLSelectElement).toHaveProperty('value', 'ar');
    cleanup();
    answers = [answered(null, [])];
    editor();
    press('Preview');
    await waitFor(() => expect(frame()).not.toBeNull());
    expect(screen.queryByRole('combobox', { name: 'Language' })).toBeNull();
  });
});
