// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi } from '../api/client.ts';
import { seoProblemOf } from './errors.ts';
import { templateProblem } from './page-types-card.tsx';
import { SeoPanel } from './seo-panel.tsx';
import {
  fillTemplate,
  iconIdOf,
  badPlaceholder,
  textLength,
  previewUrl,
  seoAnswerOf,
  EMPTY_MANAGE,
  type SeoAnswer,
  type SeoPageData,
} from './types.ts';

const call = vi.mocked(callApi);
const wrap = (node: ReactNode) => (
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    {node}
  </NextIntlClientProvider>
);
const NONE = { title: null, description: null };
const ICON = '22222222-2222-4222-8222-222222222222';
const SHARE = '11111111-1111-4111-8111-111111111111';

const answer = (patch: Partial<SeoAnswer> = {}): SeoAnswer => ({
  version: 3,
  settings: {
    indexing: 'off',
    siteName: 'Mondapac',
    titleTemplate: '{title} | {site}',
    defaultDescription:
      'Mondapac is an online marketplace where local sellers list their products for delivery.',
    defaultShareImage: null,
    sellerPages: 'with-products',
    sameAs: ['https://www.facebook.com/mondapac'],
    pageTemplates: {
      home: NONE,
      category: NONE,
      product: NONE,
      seller: NONE,
      sellers: NONE,
      landing: NONE,
    },
    manage: EMPTY_MANAGE,
  },
  sampleDataLock: true,
  envCeiling: 'on',
  lastChanged: null,
  ...patch,
});
const data = (seo = answer(), iconId: string | null = null): SeoPageData => ({ seo, iconId });

const history = {
  ok: true as const,
  status: 200,
  body: {
    items: [
      {
        id: 'a',
        version: 3,
        at: '2026-12-16T10:00:00Z',
        byDisplayName: 'Sara K.',
        byKind: 'member',
        fields: ['siteName', 'logo'],
        changes: [{ field: 'siteName', before: 'mondapac', after: 'My shop' }],
      },
      {
        id: 'b',
        version: 2,
        at: '2026-12-15T10:00:00Z',
        byDisplayName: 'Sara K.',
        byKind: 'member',
        fields: [],
      },
    ],
    next: null,
  },
};

/** The history read answers by path; every other call is answered in turn from `queue`. */
function route(queue: unknown[] = []) {
  call.mockImplementation(((method: string, path: string) => {
    if (method === 'GET' && path.startsWith('storefront/admin/seo/history')) {
      return Promise.resolve(history);
    }
    return Promise.resolve(queue.shift());
  }) as unknown as typeof callApi);
}
const mount = (initial = data(), canEdit = true) =>
  render(wrap(<SeoPanel initial={initial} canEdit={canEdit} csrfToken="csrf" />));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
const file = (name: string, bytes: number, type: string) =>
  new File([new Uint8Array(bytes)], name, { type });
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');

beforeEach(() => {
  // jsdom has no modal <dialog>.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
  vi.clearAllMocks();
  route();
});
afterEach(cleanup);

describe('SEO answers and helpers', () => {
  it('reads the settings and refuses another shape', () => {
    expect(seoAnswerOf(answer())).toMatchObject({ version: 3, sampleDataLock: true });
    expect(seoAnswerOf(null)).toBeNull();
    expect(seoAnswerOf({ version: 1, settings: { siteName: 1 } })).toBeNull();
  });

  it('reads the icon in use', () => {
    expect(iconIdOf({ version: ICON, files: {} })).toBe(ICON);
    expect(iconIdOf({ version: null, files: {} })).toBeNull();
    expect(iconIdOf('x')).toBeUndefined();
  });

  it('fills templates and finds placeholders', () => {
    expect(fillTemplate('{title} | {site} {x}', { title: 'A', site: 'B' })).toBe('A | B {x}');
    expect(badPlaceholder('{title} | {site}', ['title', 'site'])).toBe(false);
    for (const bad of ['{title} {foo}', '{title} {site', '{title} {}', '{Title}', 'a } b']) {
      expect(badPlaceholder(bad, ['title', 'site'])).toBe(true);
    }
    expect(textLength(' 😀😀 ')).toBe(2);
    expect(previewUrl('abc', 'share')).toBe('/api/storefront/admin/seo-images/abc/share');
  });

  it('checks the placeholders of a page type and the length', () => {
    expect(templateProblem('home', '{site}', 120)).toBeNull();
    expect(templateProblem('home', '{product}', 120)).toBe('placeholder');
    expect(templateProblem('home', '{site', 120)).toBe('placeholder');
    expect(templateProblem('home', '<b>{site}</b>', 120)).toBe('character');
    expect(templateProblem('landing', 'x'.repeat(121), 120)).toBe('too-long');
  });

  it('maps API failures to message keys', () => {
    expect(seoProblemOf({ status: 409, code: 'storefront.conflict' })).toBe('conflict');
    expect(seoProblemOf({ status: 422, code: 'file.not-square' })).toBe('file-not-square');
    expect(seoProblemOf({ status: 0, code: 'network' })).toBe('unavailable');
  });
});

describe('SeoPanel', () => {
  it('shows the page with its cards and no save bar until a change', async () => {
    mount();
    expect(screen.getByRole('heading', { name: 'SEO' })).toBeTruthy();
    // A page of its own in the Storefront group: no Appearance tab row.
    expect(screen.queryByRole('navigation', { name: 'Storefront settings' })).toBeNull();
    expect(screen.getByText('Search appearance')).toBeTruthy();
    expect(screen.getByText('Site icon', { selector: 'h2, h3' })).toBeTruthy();
    expect(screen.getByText('Page types')).toBeTruthy();
    expect(screen.getByText(/shop still runs on sample data/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    await screen.findByText('Version 3');
  });

  it('is read-only without the edit permission', async () => {
    mount(data(), false);
    expect(screen.getByText('You can view these settings but not change them.')).toBeTruthy();
    expect(screen.queryByText('Choose a picture')).toBeNull();
    await screen.findByText('Version 3');
    expect(screen.queryByRole('button', { name: /^Restore version/ })).toBeNull();
  });

  it('shows the previews from the draft', () => {
    mount();
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'Shop' } });
    expect(screen.getAllByText('Fresh dates 500 g | Shop').length).toBe(2);
  });

  it('saves the texts in one call with the version seen, keeping sameAs', async () => {
    const saved = answer({ version: 4 });
    route([{ ok: true, status: 200, body: saved }]);
    mount();
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: ' Mondapac AU ' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(writes().length).toBe(1));
    const [method, path, body, csrf] = writes()[0]!;
    expect([method, path, csrf]).toEqual(['PUT', 'storefront/admin/seo', 'csrf']);
    expect(body).toMatchObject({
      expectedVersion: 3,
      settings: {
        siteName: 'Mondapac AU',
        titleTemplate: '{title} | {site}',
        defaultShareImage: null,
        sellerPages: 'with-products',
        sameAs: ['https://www.facebook.com/mondapac'],
      },
    });
  });

  it('uploads the icon when chosen and writes the choice only on save', async () => {
    route([
      { ok: true, status: 201, body: { imageId: ICON } },
      { ok: true, status: 200, body: { version: ICON, files: {} } },
    ]);
    mount();
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
    fireEvent.change(inputs[1]!, { target: { files: [file('icon.png', 10, 'image/png')] } });
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]).toEqual([
      'POST',
      'storefront/admin/seo-images/site-icon',
      { image: expect.stringMatching(/^[A-Za-z0-9+/=]+$/) as string },
      'csrf',
    ]);
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(writes().length).toBe(2));
    // Only the icon changed: no SEO settings write, one icon choice.
    expect(writes()[1]).toEqual([
      'PUT',
      'storefront/admin/seo-images/site-icon',
      { imageId: ICON },
      'csrf',
    ]);
  });

  it('refuses a wrong type or a too large file before any call', async () => {
    mount();
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
    fireEvent.change(inputs[1]!, { target: { files: [file('a.jpg', 10, 'image/jpeg')] } });
    await screen.findByText(/Use a PNG or WebP picture/);
    fireEvent.change(inputs[1]!, {
      target: { files: [file('big.png', 2 * 1024 * 1024 + 1, 'image/png')] },
    });
    await screen.findByText('That picture is too large.');
    expect(writes().length).toBe(0);
  });

  it('needs the picture description when a share picture is set', async () => {
    mount(
      data(
        answer({
          settings: { ...answer().settings, defaultShareImage: { ref: SHARE, alt: 'Shop' } },
        }),
      ),
    );
    fireEvent.change(screen.getByLabelText('Share picture description'), { target: { value: '' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await screen.findByText('Describe the picture in 1 to 125 characters.');
    expect(writes().length).toBe(0);
  });

  it('edits a page type in a drawer and sends it with the one save', async () => {
    route([{ ok: true, status: 200, body: answer({ version: 4 }) }]);
    mount();
    const row = screen.getByRole('row', { name: /Home page/ });
    fireEvent.click(within(row).getByRole('button', { name: 'Edit Home page' }));
    fireEvent.change(await screen.findByLabelText('Page title'), {
      target: { value: 'Buy online | {site}' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    expect(writes().length).toBe(0);
    save();
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]![2]).toMatchObject({
      settings: { pageTemplates: { home: { title: 'Buy online | {site}', description: null } } },
    });
  });

  it('restores an older version as a new one', async () => {
    route([{ ok: true, status: 200, body: answer({ version: 4 }) }]);
    mount();
    await screen.findByText('Version 2');
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 2' }));
    const dialog = (await screen.findByText('Restore version 2?')).closest('dialog')!;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(writes().length).toBe(1));
    expect(writes()[0]).toEqual([
      'POST',
      'storefront/admin/seo/restore',
      { expectedVersion: 3, version: 2 },
      'csrf',
    ]);
  });

  it('refuses a title template with an unknown word before any call', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Title template'), {
      target: { value: '{title} {foo}' },
    });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await screen.findAllByText(/Keep '?\{title\}'? in the template/);
    expect(writes().length).toBe(0);
  });

  it('refuses markup characters in the description before any call', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('Default description'), {
      target: { value: 'x'.repeat(60) + '<b>' },
    });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await screen.findAllByText('Use 50 to 160 characters.');
    expect(writes().length).toBe(0);
  });

  it('keeps the icon in the draft when the texts are saved but the icon is refused', async () => {
    route([
      { ok: true, status: 201, body: { imageId: ICON } },
      { ok: true, status: 200, body: answer({ version: 4 }) },
      { ok: false, failure: { status: 422, code: 'validation.failed' } },
      { ok: true, status: 200, body: { version: ICON, files: {} } },
    ]);
    mount();
    const inputs = document.querySelectorAll<HTMLInputElement>('input[type="file"]');
    fireEvent.change(inputs[1]!, { target: { files: [file('icon.png', 10, 'image/png')] } });
    await waitFor(() => expect(writes().length).toBe(1));
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'Mondapac AU' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(writes().length).toBe(3));
    await screen.findByText(/The texts are saved, but the site icon was not/);
    // Still dirty (the icon), and a second save sends only the icon.
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(writes().length).toBe(4));
    expect(writes()[3]).toEqual([
      'PUT',
      'storefront/admin/seo-images/site-icon',
      { imageId: ICON },
      'csrf',
    ]);
  });

  it('shows each version as a card with the fields before and after, the newest open', async () => {
    route();
    mount();
    expect(await screen.findByText('Version 3')).toBeTruthy();
    expect(screen.getByText('2 settings changed')).toBeTruthy();
    const card = screen.getByText('Version 3').closest('li')!;
    const rows = within(within(card).getByRole('table'))
      .getAllByRole('row')
      .slice(1)
      .map((r) => r.textContent);
    // A typed text stays as typed (no code wording); an image is named with "Changed".
    expect(rows).toEqual(['Site nameBefore:mondapacAfter:My shop', 'LogoAfter:Changed']);
    expect(screen.queryByRole('button', { name: 'Show older changes' })).toBeNull();
  });

  it('adds older versions under the list with Show older, and keeps the list when that fails', async () => {
    const older = (id: string, version: number) => ({
      ...history.body.items[1],
      id,
      version,
      at: '2026-12-14T10:00:00Z',
    });
    const pages = new Map<string | null, unknown>([
      [null, { ...history, body: { ...history.body, next: 'c1' } }],
      ['c1', { ok: false, failure: { status: 503, code: 'network' } }],
    ]);
    call.mockImplementation(((method: string, path: string) => {
      if (method === 'GET' && path.startsWith('storefront/admin/seo/history')) {
        const after = new URLSearchParams(path.split('?')[1]).get('after');
        return Promise.resolve(pages.get(after));
      }
      return Promise.resolve(undefined);
    }) as unknown as typeof callApi);
    mount();
    await screen.findByText('Version 3');
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    expect(await screen.findByText('Older changes could not be loaded.')).toBeTruthy();
    expect(screen.getByText('Version 2')).toBeTruthy();
    pages.set('c1', {
      ok: true,
      status: 200,
      body: { items: [older('c', 1)], next: null },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    expect(await screen.findByText('Version 1')).toBeTruthy();
    expect(screen.queryByText('Older changes could not be loaded.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show older changes' })).toBeNull();
    expect(call).toHaveBeenCalledWith('GET', 'storefront/admin/seo/history?limit=20&after=c1');
  });

  it('drops an older page that answers after the list was read again', async () => {
    let finishOlder: (value: unknown) => void = () => undefined;
    let firstReads = 0;
    call.mockImplementation(((method: string, path: string) => {
      if (method === 'GET' && path.startsWith('storefront/admin/seo/history')) {
        if (path.includes('after=')) return new Promise((resolve) => (finishOlder = resolve));
        firstReads += 1;
        return Promise.resolve({ ...history, body: { ...history.body, next: 'c1' } });
      }
      return Promise.resolve({ ok: true, status: 200, body: answer({ version: 4 }) });
    }) as unknown as typeof callApi);
    mount();
    await screen.findByText('Version 3');
    fireEvent.click(screen.getByRole('button', { name: 'Show older changes' }));
    // A restore moves the version on, so the list is read again while the older page is out.
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 2' }));
    const dialog = (await screen.findByText('Restore version 2?')).closest('dialog')!;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await waitFor(() => expect(firstReads).toBe(2));
    finishOlder({
      ok: true,
      status: 200,
      body: {
        items: [{ ...history.body.items[1], id: 'stale', version: 1 }],
        next: null,
      },
    });
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Show older changes' }).disabled,
      ).toBe(false),
    );
    expect(screen.queryByText('Version 1')).toBeNull();
  });

  it('turns Restore off while the tab has unsaved edits', async () => {
    mount();
    await screen.findByText('Version 2');
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'Other' } });
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>('button', { name: 'Restore version 2' }).disabled,
      ).toBe(true),
    );
  });

  it('shows why a restore was refused', async () => {
    route([{ ok: false, failure: { status: 422, code: 'storefront.seo-version-not-found' } }]);
    mount();
    await screen.findByText('Version 2');
    fireEvent.click(screen.getByRole('button', { name: 'Restore version 2' }));
    const dialog = (await screen.findByText('Restore version 2?')).closest('dialog')!;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restore' }));
    await screen.findByText('That version no longer exists.');
  });

  it('sends the visitor to the signed-out page on a 401 while saving', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    route([{ ok: false, failure: { status: 401, code: 'access.unauthenticated' } }]);
    mount();
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'New' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/session-ended'));
    vi.unstubAllGlobals();
  });

  it('keeps the draft and says so when someone saved first', async () => {
    route([
      { ok: false, failure: { status: 409, code: 'storefront.conflict' } },
      { ok: false, failure: { status: 503, code: 'network' } },
      { ok: false, failure: { status: 503, code: 'network' } },
    ]);
    mount();
    fireEvent.change(screen.getByLabelText('Site name'), { target: { value: 'New' } });
    await waitFor(() => screen.getByRole('button', { name: 'Save changes' }));
    save();
    await waitFor(() => expect(writes().length).toBe(1));
    await waitFor(() =>
      expect(screen.getByLabelText<HTMLInputElement>('Site name').value).toBe('New'),
    );
  });
});
