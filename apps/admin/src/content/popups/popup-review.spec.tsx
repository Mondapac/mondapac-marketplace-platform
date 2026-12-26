// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../../api/client.ts';
import { SELLER_LIST_PATH } from '../../sellers/types.ts';
import { popupChanges, type ChangeWords } from './popup-changes.ts';
import { PopupReviewChanges } from './popup-review-changes.tsx';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { PopupEditor } from './popup-editor.tsx';
import { AREAS_PATH } from '../../service-area-names/types.ts';
import type { PopupDetail, PopupVersion } from './popup-types.ts';

// The Review window, Duplicate and Restore version (popup upgrade PR 3.5).

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const MEAT = '0190a000-0000-7000-8000-0000000000c1';
const LAMB = '0190a000-0000-7000-8000-0000000000d1';
const STORE = '0190a000-0000-7000-8000-0000000000e1';
const LANDING = '0190a000-0000-7000-8000-0000000000f1';
const NOW = new Date('2026-12-10T00:00:00Z');

const version = (versionNo: number, patch: Partial<PopupVersion> = {}): PopupVersion => ({
  id: `v${versionNo}`,
  versionNo,
  internalName: 'Eid',
  format: 'modal',
  content: {
    eyebrow: null,
    headline: 'Eid specials',
    body: 'Fresh lamb.',
    ctaLabel: 'Shop',
    ctaPath: '/offers',
    dismissLabel: null,
    image: null,
  },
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
  ...patch,
});
const row = (versionNo: number, patch: Partial<PopupDetail['versions'][number]> = {}) => ({
  id: `v${versionNo}`,
  versionNo,
  endsAt: '2026-12-31T00:00:00.000Z',
  createdAt: '2026-12-09T00:00:00.000Z',
  createdBy: { displayName: 'Sara K.' },
  approvedAt: null,
  ...patch,
});
const LIVE = version(3, { approvedAt: '2026-12-02T00:00:00.000Z' });
const popup = (patch: Partial<PopupDetail> = {}): PopupDetail => ({
  id: ID,
  format: 'modal',
  internalName: 'Eid',
  status: 'pending',
  startsAt: LIVE.startsAt,
  endsAt: LIVE.endsAt,
  priority: 50,
  hasDraft: true,
  updatedAt: '2026-12-09T00:00:00.000Z',
  attention: [],
  draft: version(4),
  live: LIVE,
  blockedFields: [],
  offers: {},
  pending: true,
  submittedBy: { displayName: 'Sara K.' },
  ownDraft: false,
  versions: [
    row(4),
    row(3, { approvedAt: LIVE.approvedAt }),
    row(2, { createdBy: { displayName: null }, endsAt: '2026-12-05T00:00:00.000Z' }),
  ],
  ...patch,
});

/** The answer of the next command; every read answers something empty. */
let answer: unknown;
const commands = () =>
  call.mock.calls
    .filter(([method]) => method === 'POST')
    .map(([method, path, body]) => [method, path, body]);
const mount = (detail: PopupDetail, { review = false, edit = true } = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupEditor
        popup={detail}
        gates={{ edit, pause: false, approve: true }}
        csrfToken="tok"
        zone="UTC"
        startReview={review}
      />
    </NextIntlClientProvider>,
  );
/** The rows of the comparison: the field, then each version's words. */
const rows = () =>
  [...screen.getByRole('dialog').querySelectorAll('dl > div')].map((each) =>
    [...each.children].map((part) => part.textContent),
  );
const press = (name: string | RegExp, within_: HTMLElement = document.body) =>
  fireEvent.click(within(within_).getByRole('button', { name }));
const openMenu = (name: string) => press(name);
const item = (name: RegExp) => screen.getByRole('menuitem', { name });

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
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
  vi.clearAllMocks();
  answer = { ok: true, status: 200, body: popup() };
  call.mockImplementation((method, path) => {
    if (method === 'POST') return Promise.resolve(answer as never);
    if (path.includes('/popups/offers')) {
      return Promise.resolve({ ok: false, failure: { status: 503, code: 'network' } } as never);
    }
    const body = path.startsWith('catalog/categories')
      ? {
          categories: [
            { id: 'root', parentId: null, name: 'Food', inMenu: true },
            { id: MEAT, parentId: 'root', name: 'Meat', inMenu: true },
          ],
        }
      : path.startsWith('catalog/admin/products')
        ? { items: [{ productId: LAMB, name: 'Lamb shoulder' }], total: 1 }
        : { popups: [], items: [] };
    return Promise.resolve({ ok: true, status: 200, body } as never);
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('what a draft changes', () => {
  const words: ChangeWords = {
    image: (ref) => ref,
    decorative: 'decoration',
    look: (look) => look,
    artPictures: (language, { desktop }) => `${language}: ${desktop.ref}`,
    artDescription: (language, text) => `${language}: ${text}`,
    alignment: (alignment) => alignment,
    offer: (ref) => ref.kind,
    holdout: (percent) => `${percent}%`,
    noEnd: 'no end',
    devices: (devices) => devices,
    area: (id) => id,
    everyArea: 'every area',
    page: (page) => page.scope,
    trigger: (timing) => timing.trigger,
    frequency: (timing) => String(timing.maxViews),
    instant: (value) => value,
    withOffer: 'with offer',
  };
  const fields = (before: PopupVersion | null, after: PopupVersion) =>
    popupChanges(before, after, words).changes.map(({ field }) => field);
  const pages = (...scopes: ('home' | 'product')[]) => ({
    ...LIVE.targeting!,
    pages: scopes.map((scope) => ({ scope, scopeId: null, includeSubcategories: false })),
  });

  it('finds none in the same values written another way', () => {
    const draft = version(4, {
      content: { ...LIVE.content!, offer: null, alignment: 'center' },
      // The seconds count only for a delay, and the order of the pages means nothing.
      startsAt: '2026-12-01T00:00:00Z',
      targeting: pages('product', 'home'),
    });
    expect(popupChanges({ ...LIVE, targeting: pages('home', 'product') }, draft, words)).toEqual({
      changes: [],
      unchanged: ['content', 'offer', 'where', 'timing', 'order'],
      unreadable: false,
    });
    const scroll = (delaySeconds: number) =>
      version(4, { timing: { ...LIVE.timing!, trigger: 'scroll', delaySeconds } });
    expect(fields(scroll(5), scroll(9))).toEqual([]);
  });

  it('names every field that changed, in the order of the editor', () => {
    const image = { ref: 'meat', alt: 'Lamb', decorative: false };
    const draft = version(4, {
      internalName: 'Eid 2',
      content: {
        ...LIVE.content!,
        eyebrow: 'New',
        headline: 'Eid',
        body: null,
        ctaLabel: 'Go',
        ctaPath: '/express',
        dismissLabel: 'Later',
        image,
        offer: { kind: 'first-order' },
      },
      targeting: { ...pages('product'), devices: 'mobile', areas: ['x'] },
      timing: { trigger: 'delay', delaySeconds: 6, restDays: null, maxViews: 3 },
      priority: 51,
      startsAt: '2026-12-02T00:00:00Z',
      endsAt: '2026-12-30T00:00:00Z',
    });
    expect(fields(LIVE, draft)).toEqual([
      'internalName',
      'eyebrow',
      'headline',
      'body',
      'ctaLabel',
      'ctaPath',
      'dismissLabel',
      'image',
      'alt',
      'offer',
      'devices',
      'areas',
      'pages',
      'trigger',
      'frequency',
      'startsAt',
      'endsAt',
      'priority',
    ]);
    const decorated = {
      ...draft,
      content: { ...draft.content!, image: { ...image, decorative: true } },
    };
    expect(fields(draft, decorated)).toEqual(['alt']);
    // The phone picture is a change of its own; none and absent (an older version) are the same.
    const withPhone = (phone: { ref: string } | null) => ({
      ...draft,
      content: { ...draft.content!, image: { ...image, phone } },
    });
    expect(popupChanges(draft, withPhone({ ref: 'egg' }), words).changes).toEqual([
      { field: 'phoneImage', before: [], after: ['egg'] },
    ]);
    expect(fields(withPhone({ ref: 'egg' }), withPhone({ ref: 'meat' }))).toEqual(['phoneImage']);
    expect(fields(draft, withPhone(null))).toEqual([]);
    const bar = (alignment?: 'start') =>
      version(4, {
        format: 'top-bar',
        content: { ...LIVE.content!, ...(alignment && { alignment }) },
      });
    expect(fields(bar(), bar('start'))).toEqual(['alignment']);
  });

  it('lists what a first version holds, and says when a part cannot be read', () => {
    const first = popupChanges(null, version(1), words);
    expect(first.changes.every(({ before }) => before === null)).toBe(true);
    expect(first.changes.map(({ field }) => field)).not.toContain('eyebrow');
    expect(first.unchanged).toEqual([]);
    const broken = popupChanges({ ...LIVE, timing: null }, version(4), words);
    expect(broken.unreadable).toBe(true);
    expect(broken.changes.map(({ field, before }) => [field, before])).toEqual([
      ['trigger', null],
      ['frequency', null],
    ]);
  });
});

describe('the Review window', () => {
  it('names a changed picture for phones, ready-made or uploaded', () => {
    const withPhone = (ref: string) => ({
      ...LIVE.content!,
      image: { ref: 'fruits', alt: 'Fruit', decorative: false, phone: { ref } },
    });
    mount(
      popup({
        live: { ...LIVE, content: withPhone('meat') },
        draft: version(4, { content: withPhone(MEAT) }),
      }),
      { review: true },
    );
    expect(rows()).toEqual([['Phone picture', 'v3Meat', 'v4Picture …000000C1']]);
  });

  it('shows who sent the draft, each change with both values, and what stays', async () => {
    const draft = version(4, {
      content: { ...LIVE.content!, headline: 'Eid specials are here' },
      targeting: {
        ...LIVE.targeting!,
        pages: [
          { scope: 'category', scopeId: MEAT, includeSubcategories: true },
          { scope: 'product', scopeId: LAMB, includeSubcategories: false },
        ],
      },
    });
    mount(popup({ draft }), { review: true });
    const dialog = screen.getByRole('dialog');
    expect(
      within(dialog).getByText(/^Draft v4, sent for approval by Sara K\.\. Saved on/),
    ).toBeTruthy();
    expect(
      within(dialog).getByRole('heading', { name: '2 changes from v3, the approved version' }),
    ).toBeTruthy();
    await waitFor(() =>
      expect(rows()).toEqual([
        ['Headline', 'v3Eid specials', 'v4Eid specials are here'],
        [
          'Pages',
          'v3Home page',
          'v4A category: Food › Meat, with subcategoriesA product: Lamb shoulder',
        ],
      ]),
    );
    expect(within(dialog).getByText('Unchanged: Offer, When & how often, Order')).toBeTruthy();
    expect(call.mock.calls.filter(([, path]) => path === 'catalog/categories')).toHaveLength(1);
  });

  it('keeps working when the draft goes away while it is on the page', () => {
    const categories: SiteCategories = {
      state: 'ready',
      rows: [],
      rowOf: () => null,
      pathOf: () => [],
      retry: () => undefined,
    };
    const changes = (detail: PopupDetail) => (
      <NextIntlClientProvider locale="en-AU" messages={messages}>
        <PopupReviewChanges popup={detail} zone="UTC" categories={categories} csrfToken="tok" />
      </NextIntlClientProvider>
    );
    const { container, rerender } = render(changes(popup()));
    expect(container.textContent).not.toBe('');
    rerender(changes(popup({ draft: null, hasDraft: false, pending: false, status: 'live' })));
    expect(container.textContent).toBe('');
  });

  it('names the store and the landing page a draft is aimed at', async () => {
    const answerOf = call.getMockImplementation()!;
    const items = (...rows: object[]) =>
      Promise.resolve({ ok: true, status: 200, body: { items: rows, total: 1 } } as never);
    call.mockImplementation((method, path, ...rest) =>
      path === SELLER_LIST_PATH
        ? items({ sellerId: STORE, storeName: 'Halal Fields', slug: 'halal-fields', status: null })
        : path.startsWith('storefront/admin/link-pages')
          ? items({
              ref: `landing-page:${LANDING}`,
              kind: 'landing-page',
              key: LANDING,
              title: 'Weekend barbecue',
              path: '/l/weekend-barbecue',
              live: true,
            })
          : answerOf(method, path, ...rest),
    );
    const pages = [
      { scope: 'seller' as const, scopeId: STORE, includeSubcategories: false },
      { scope: 'landing' as const, scopeId: LANDING, includeSubcategories: false },
    ];
    mount(popup({ draft: version(4, { targeting: { ...LIVE.targeting!, pages } }) }), {
      review: true,
    });
    await waitFor(() =>
      expect(rows()).toEqual([
        [
          'Pages',
          'v3Home page',
          'v4A seller’s store: Halal FieldsA landing page: Weekend barbecue',
        ],
      ]),
    );
  });

  it('names the delivery areas, and shows the code of one it does not know', async () => {
    const answerOf = call.getMockImplementation()!;
    const names = { en: { name: 'Greater Brisbane', configuredName: null, edited: false } };
    const body = { defaultLanguage: 'en', areas: [{ code: 'greater-brisbane', names }] };
    call.mockImplementation((method, path, ...rest) =>
      path === AREAS_PATH
        ? Promise.resolve({ ok: true, status: 200, body } as never)
        : answerOf(method, path, ...rest),
    );
    const areas = ['greater-brisbane', 'old-area'];
    mount(popup({ draft: version(4, { targeting: { ...LIVE.targeting!, areas } }) }), {
      review: true,
    });
    await waitFor(() =>
      expect(rows()).toEqual([['Delivery areas', 'v3Every area', 'v4Greater Brisbaneold-area']]),
    );
  });

  it('reads no product names when no page needs one, and lists a first version whole', () => {
    mount(popup({ live: null, draft: version(1), submittedBy: { displayName: null } }), {
      review: true,
    });
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/^Draft v1 is waiting for approval\./)).toBeTruthy();
    expect(within(dialog).getByText(/^This is the first version\./)).toBeTruthy();
    expect(rows().slice(0, 2)).toEqual([
      ['Internal name', 'Eid'],
      ['Headline', 'Eid specials'],
    ]);
    // Only the editor's own read of the category tree.
    const reads = call.mock.calls.map(([, path]) => String(path));
    expect(reads.filter((path) => path.startsWith('catalog/'))).toEqual(['catalog/categories']);
  });

  it('shows the end approval will set when the popup ends with its offer', () => {
    const ref = { kind: 'promotion', id: LAMB } as const;
    const offer = (endsAt: string | null) => ({
      [`promotion:${LAMB}`]: {
        ref,
        status: 'found' as const,
        state: 'live',
        heldBy: null,
        label: 'Eid sale',
        startsAt: null,
        endsAt,
        timeZone: 'UTC',
        offerText: '20% off',
        terms: null,
      },
    });
    const content = { ...LIVE.content!, offer: ref };
    const following = {
      live: { ...LIVE, content, endsWithOffer: true },
      draft: version(4, { content, endsWithOffer: true }),
    };
    // The offer was extended after the draft was saved; then one with no end: 90 days at most.
    for (const [endsAt, said] of [
      ['2027-01-05T00:00:00Z', '5 Jan'],
      [null, '1 Mar'],
    ] as const) {
      mount(popup({ ...following, offers: offer(endsAt) }), { review: true });
      expect(rows()).toHaveLength(1);
      expect(rows()[0]?.[0]).toBe('Ends');
      expect(rows()[0]?.[2]).toContain(said);
      expect(rows()[0]?.[2]).toContain('It ends with the offer');
      expect(screen.getByText(/^It would run from/).textContent).toContain(said);
      cleanup();
    }
  });

  it('keeps Approve off, with the reason, for the admin who wrote or sent the draft', () => {
    mount(popup({ ownDraft: true }));
    press('Review…');
    const dialog = screen.getByRole('dialog');
    const approve = within(dialog).getByRole('button', { name: 'Approve' });
    expect(approve.getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById(approve.getAttribute('aria-describedby')!)?.textContent).toBe(
      'You saved or sent this draft yourself, so a second platform admin must approve it.',
    );
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    fireEvent.click(approve);
    expect(commands()).toEqual([]);
  });

  it('approves the version that was reviewed', async () => {
    mount(popup(), { review: true });
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('checkbox'));
    press('Approve', dialog);
    await waitFor(() =>
      expect(commands()).toEqual([
        ['POST', `storefront/admin/popups/${ID}/approve`, { versionNo: 4 }],
      ]),
    );
  });
});

describe('Restore version', () => {
  it('says what it replaces, copies the version and shows it in the form', async () => {
    mount(popup());
    openMenu('Actions for v2');
    fireEvent.click(item(/^Restore…/));
    const dialog = screen.getByRole('dialog', { name: 'Restore version 2?' });
    for (const said of [
      'The draft you have now, v4, stays in this list.',
      'The draft is waiting for approval. Restoring withdraws that request.',
      'The end of this version has passed. Check its dates before you send it for approval.',
    ]) {
      expect(within(dialog).getByText(said)).toBeTruthy();
    }
    const old = version(5, { content: { ...LIVE.content!, headline: 'The old words' } });
    answer = {
      ok: true,
      status: 200,
      body: popup({ draft: old, pending: false, status: 'live', submittedBy: null }),
    };
    press('Restore', dialog);
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Headline').value).toBe('The old words'),
    );
    expect(commands()).toEqual([
      ['POST', `storefront/admin/popups/${ID}/restore`, { versionNo: 2 }],
    ]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('is not offered for the draft, nor to an admin who cannot edit', () => {
    mount(popup());
    openMenu('Actions for v4');
    expect(screen.getAllByRole('menuitem').map((each) => each.textContent)).toEqual(['Preview']);
    cleanup();
    mount(popup(), { edit: false });
    openMenu('Actions for v2');
    expect(screen.getAllByRole('menuitem').map((each) => each.textContent)).toEqual(['Preview']);
  });

  it('waits, with the reason, while the form has unsaved changes; so does Duplicate', () => {
    mount(popup());
    fireEvent.change(screen.getByLabelText('Headline'), { target: { value: 'New words' } });
    openMenu('Actions for v2');
    const restore = item(/^Restore…/);
    expect(restore.getAttribute('aria-disabled')).toBe('true');
    expect(restore.textContent).toContain('Save or discard your changes first.');
    fireEvent.click(restore);
    fireEvent.keyDown(restore, { key: 'Escape' });
    openMenu('More actions');
    expect(item(/^Duplicate…/).getAttribute('aria-disabled')).toBe('true');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('says why a version cannot be used any more', async () => {
    mount(popup());
    openMenu('Actions for v2');
    fireEvent.click(item(/^Restore…/));
    answer = {
      ok: false,
      status: 409,
      failure: { status: 409, code: 'storefront.popup-version-unreadable' },
    };
    press('Restore', screen.getByRole('dialog'));
    expect(await screen.findByText(/^This version cannot be used any more/)).toBeTruthy();
  });

  it('names who saved each version, and previews an earlier one', async () => {
    mount(popup());
    expect(screen.getAllByText(/^Saved by Sara K\. on/)).toHaveLength(2);
    expect(screen.getAllByText(/^Saved by an unnamed admin on/)).toHaveLength(1);
    openMenu('Actions for v2');
    fireEvent.click(item(/^Preview/));
    await waitFor(() =>
      expect(commands()).toEqual([
        [
          'POST',
          'storefront/admin/popups/preview',
          { popupId: ID, versionId: 'v2', page: { kind: 'home' } },
        ],
      ]),
    );
    expect(screen.getByText('Version 2')).toBeTruthy();
  });
});

describe('Duplicate', () => {
  it('copies the popup and opens the copy, for an archived popup too', async () => {
    mount(popup({ status: 'archived', pending: false, draft: null }));
    openMenu('More actions');
    fireEvent.click(item(/^Duplicate…/));
    answer = { ok: true, status: 201, body: popup({ id: 'copy' }) };
    press('Duplicate', screen.getByRole('dialog', { name: 'Duplicate “Eid”?' }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/content/popups/copy'));
    expect(commands()).toEqual([['POST', `storefront/admin/popups/${ID}/duplicate`, {}]]);
  });
});
