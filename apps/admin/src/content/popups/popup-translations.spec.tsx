// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';

const router = { replace: vi.fn(), push: vi.fn(), refresh: vi.fn() };
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('../../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('./popup-performance.tsx', () => ({ PopupPerformance: () => null }));

import { callApi } from '../../api/client.ts';
import { PopupEditor } from './popup-editor.tsx';
import type { PopupDetail, PopupVersion } from './popup-types.ts';

// The Translations line of the popup editor (popup upgrade PR 4.3): the words of one popup in the
// store of Content › Translations, usable by a translator who may not edit the popup.

const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-0000000000a1';
const P = `page.p-${ID}.`;
const LANGUAGES = [
  { code: 'fa', englishName: 'Persian', nativeName: 'فارسی', direction: 'rtl', state: 'published' },
  {
    code: 'de',
    englishName: 'German',
    nativeName: 'Deutsch',
    direction: 'ltr',
    state: 'turned-off',
  },
];
const text = (
  part: string,
  english: string,
  status: string,
  value: string | null,
  version = 0,
) => ({
  key: `${P}${part}`,
  english,
  status,
  text: value,
  version,
  sensitive: false,
});
let rows: ReturnType<typeof text>[] = [];

const version: PopupVersion = {
  id: 'v1',
  versionNo: 1,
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
    offer: null,
  },
  targeting: {
    audience: 'everyone',
    devices: 'all',
    areas: [],
    pages: [{ scope: 'home', scopeId: null, includeSubcategories: false }],
  },
  timing: { trigger: 'delay', delaySeconds: 8, restDays: 7, maxViews: 3 },
  priority: 50,
  startsAt: '2026-12-05T00:00:00Z',
  endsAt: '2027-12-20T00:00:00Z',
  endsWithOffer: false,
  createdAt: '2026-12-03T00:00:00Z',
  approvedAt: null,
};
const popup = (patch: Partial<PopupDetail> = {}): PopupDetail => ({
  id: ID,
  format: 'modal',
  internalName: 'Eid specials',
  status: 'draft',
  startsAt: version.startsAt,
  endsAt: version.endsAt,
  priority: 50,
  hasDraft: true,
  updatedAt: '2026-12-03T02:00:00Z',
  attention: [],
  draft: version,
  live: null,
  blockedFields: [],
  offers: {},
  pending: false,
  submittedBy: null,
  ownDraft: false,
  versions: [],
  ...patch,
});
const live = (patch: Partial<PopupDetail> = {}) =>
  popup({
    status: 'live',
    hasDraft: false,
    draft: null,
    live: { ...version, approvedAt: '2026-12-04T00:00:00Z' },
    ...patch,
  });

const mount = (detail: PopupDetail | null, { edit = true, canTranslate = true } = {}) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <PopupEditor
        popup={detail}
        gates={{ edit, pause: false, approve: false }}
        csrfToken="c1"
        zone="Australia/Brisbane"
        canTranslate={canTranslate}
      />
    </NextIntlClientProvider>,
  );
const openWindow = async () => {
  const button = await screen.findByRole('button', { name: 'Translations' });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  fireEvent.click(button);
  return screen.findByRole('dialog', { name: 'Popup text in other languages' });
};
const reads = () =>
  call.mock.calls.map(([, path]) => path).filter((path) => path.startsWith('languages/'));

beforeEach(() => {
  vi.clearAllMocks();
  rows = [
    text('button', 'Shop offers', 'missing', null),
    text('headline', 'Eid specials are here', 'reviewed', 'ویژه‌های عید', 2),
  ];
  call.mockImplementation((method, path) => {
    const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, body } as never);
    if (path === 'languages/admin/translation-list/languages') return ok({ languages: LANGUAGES });
    if (method === 'GET' && path.startsWith('languages/admin/translations?')) return ok({ rows });
    if (path === 'languages/admin/translations/save') return ok({});
    return Promise.resolve({ ok: false, failure: { status: 503, code: 'network' } } as never);
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the translations of a popup', () => {
  it('reads the popup’s own words for each language in use, and saves only a changed one', async () => {
    mount(popup());
    await screen.findByText('Persian missing');
    const query = new URLSearchParams(reads()[1]!.split('?')[1]);
    expect(Object.fromEntries(query)).toEqual({
      language: 'fa',
      area: 'page',
      search: P,
      pageSize: '10',
    });
    expect(reads()).toHaveLength(2);

    const dialog = await openWindow();
    // In the order of the popup, whatever the order of the store.
    expect(
      within(dialog)
        .getAllByRole('heading', { level: 3 })
        .map((each) => each.textContent),
    ).toEqual(['Headline', 'Button label']);
    const button = within(dialog).getByRole('region', { name: 'Button label' });
    fireEvent.change(within(button).getByRole('textbox'), { target: { value: 'خرید' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save translations' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(call.mock.calls.filter(([method]) => method === 'POST')).toEqual([
      [
        'POST',
        'languages/admin/translations/save',
        { language: 'fa', key: `${P}button`, text: 'خرید', expectedVersion: 0 },
        'c1',
      ],
    ]);
  });

  it('stays usable for a translator who may only read the popup', async () => {
    mount(popup(), { edit: false });
    expect(screen.getByLabelText('Headline').closest('fieldset')?.disabled).toBe(true);
    const button = await screen.findByRole('button', { name: 'Translations' });
    expect(button.closest('fieldset')).toBeNull();
    expect(await openWindow()).toBeTruthy();
  });

  it('says whose words they are when the form or the draft holds others', async () => {
    mount(popup());
    fireEvent.change(await screen.findByLabelText('Headline'), { target: { value: 'New' } });
    expect(within(await openWindow()).getByText(/^These are the saved words/u)).toBeTruthy();
    cleanup();
    mount(live());
    expect(within(await openWindow()).queryByText(/^These are the live words/u)).toBeNull();
    cleanup();
    mount(live({ draft: { ...version, id: 'v2', versionNo: 2 }, hasDraft: true }));
    expect(within(await openWindow()).getByText(/^These are the live words/u)).toBeTruthy();
  });

  it('says when there is nothing to translate yet, and reads nothing without the key', async () => {
    rows = [];
    mount(popup());
    expect(await screen.findByText(/ready to translate shortly after a save/u)).toBeTruthy();
    cleanup();
    mount(live());
    expect(await screen.findByText(/shortly after the next approval/u)).toBeTruthy();
    cleanup();
    call.mockClear();
    mount(null);
    expect(screen.getByText(/save the popup first/u)).toBeTruthy();
    cleanup();
    mount(popup(), { canTranslate: false });
    expect(screen.getByText('Translations: your role cannot translate texts.')).toBeTruthy();
    cleanup();
    mount(popup({ status: 'archived', draft: null, live: null }));
    expect(screen.queryByText('Translations:')).toBeNull();
    expect(reads()).toEqual([]);
  });

  it('warns at the top while buyers read a part in English', () => {
    mount(live({ attention: ['no-translation'] }));
    expect(screen.getByText('Not fully translated')).toBeTruthy();
    cleanup();
    mount(live());
    expect(screen.queryByText('Not fully translated')).toBeNull();
  });
});
