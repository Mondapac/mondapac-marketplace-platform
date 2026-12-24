// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }),
}));

import { callApi, type ApiResult } from '../api/client.ts';
import {
  BRAND_LANGUAGES,
  BRAND_TEXT_PARTS,
  NO_SPELLING_COUNTS,
  language,
} from '../../test/brand-fixtures.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { BrandPage } from './brand-page.tsx';
import type { BrandDetail, BrandLanguage, BrandText } from './types.ts';
import { agree } from '../../test/confirm-question.ts';

// The brand page's texts, search texts and focus point (brands upgrade PR 3.2).

const replace = vi.hoisted(() => vi.fn());
const call = vi.mocked(callApi);
const ID = '0190a000-0000-7000-8000-000000000001';
const PAGE = `catalog/admin/brands/${ID}/page`;
const SAVED = BRAND_TEXT_PARTS.sourceFingerprint;
const text = (locale: string, summary: string, over: Partial<BrandText> = {}): BrandText => ({
  locale,
  summary,
  status: 'translated',
  sourceFingerprint: SAVED,
  updatedAt: '2026-10-12T01:00:00.000Z',
  ...over,
});
const detail = (over: Partial<BrandDetail> = {}): BrandDetail => ({
  ...BRAND_TEXT_PARTS,
  id: ID,
  slug: 'al-noor',
  name: 'Al Noor',
  summary: 'Maker of dates',
  originCountry: 'AU',
  logoImageId: null,
  logoAlt: null,
  headerImageId: 'h1',
  status: 'active',
  proposedBySellerId: null,
  approvedBy: ID,
  mergedIntoId: null,
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: '2026-10-14T01:00:00.000Z',
  version: 3,
  texts: [
    text('fa', 'سازنده خرما'),
    text('ar', 'صانع التمور', { status: 'needs-update', sourceFingerprint: 'b'.repeat(64) }),
    text('fr', 'Fabricant de dattes'),
  ],
  translations: { done: 1, total: 3 },
  aliases: [],
  ...NO_SPELLING_COUNTS,
  publishedProductCount: 1,
  sellerCount: 1,
  logo: null,
  header: { imageId: 'h1', width: 1600, height: 400 },
  proposedBySellerName: null,
  mergedIntoName: null,
  ...over,
});

const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details?: object): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});
const savedPage = (over: Partial<BrandDetail> = {}) =>
  ok({
    brand: detail({ version: 4, ...over }),
    aliases: [],
    productsLinked: 0,
    moreToLink: false,
  });

function serve(routes: Record<string, ApiResult<unknown>> = {}) {
  call.mockImplementation((method, path) => {
    if (path.includes('/history?')) {
      return Promise.resolve(ok({ items: [], next: null }) as never);
    }
    if (path.endsWith('/merges')) return Promise.resolve(ok({ items: [] }) as never);
    const answer = routes[`${method} ${path}`];
    if (answer === undefined) throw new Error(`unexpected call ${method} ${path}`);
    return Promise.resolve(answer as never);
  });
}

function mount(
  brand: BrandDetail | null,
  {
    tab = 'translations',
    canEdit = true,
    languages = BRAND_LANGUAGES,
  }: {
    readonly tab?: string;
    readonly canEdit?: boolean;
    readonly languages?: readonly BrandLanguage[] | null;
  } = {},
) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrandPage
        brand={brand}
        canEdit={canEdit}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        storefrontOrigin="https://shop.example"
        languages={languages}
        initialTab={tab}
      />
    </NextIntlClientProvider>,
  );
}

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const rowOf = (name: RegExp) => screen.getByRole('row', { name });
const field = (name: string) =>
  screen.getByRole<HTMLTextAreaElement>('textbox', {
    name: new RegExp(`Short description in ${name}`),
  });
const type = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const sent = (path = PAGE) =>
  call.mock.calls.filter(([method, to]) => method === 'PUT' && to === path).map(([, , b]) => b);

beforeEach(() => {
  vi.clearAllMocks();
  serve();
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('the Translations tab', () => {
  it('lists the languages of the settings with their status, the source first', () => {
    mount(detail());
    expect(screen.getByRole('tab', { name: 'Translations 1 of 3' })).toBeTruthy();
    const table = screen.getByRole('table', { name: 'Short description by language' });
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual([
      'EnglishDefault',
      'فارسیPersian',
      'العربيةArabic',
      'TürkçeTurkish · Draft language',
    ]);
    expect(within(rowOf(/English/)).getByText('Source')).toBeTruthy();
    expect(within(rowOf(/Persian/)).getByText('Translated')).toBeTruthy();
    expect(within(rowOf(/Arabic/)).getByText('Needs update')).toBeTruthy();
    expect(within(rowOf(/Turkish/)).getByText('Missing')).toBeTruthy();
    expect(
      within(rowOf(/Persian/))
        .getByText('سازنده خرما')
        .getAttribute('dir'),
    ).toBe('rtl');
    // A turned-off language keeps its text, read only, in a group of its own.
    expect(screen.queryByText('Français')).toBeNull();
    press('Turned off (1)');
    press('View French');
    expect(field('French').readOnly).toBe(true);
  });

  it('shows a language added to the settings as Missing, without a change of the brand', () => {
    mount(detail(), { languages: [...BRAND_LANGUAGES, language('ms', 'Melayu', 'Malay')] });
    expect(within(rowOf(/Malay/)).getByText('Missing')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Translations 1 of 4' })).toBeTruthy();
  });

  it('searches the languages and filters them by status', () => {
    mount(detail());
    const search = screen.getByRole('searchbox', { name: 'Search languages' });
    type(search, 'pers');
    expect(screen.getAllByRole('rowheader')).toHaveLength(1);
    // Enter in the search saves nothing.
    expect(fireEvent.keyDown(search, { key: 'Enter' })).toBe(false);
    type(search, '');
    press('Needs update (1)');
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual([
      'العربيةArabic',
    ]);
    press('Missing (1)');
    expect(screen.getAllByRole('rowheader')[0]?.textContent).toContain('Turkish');
    type(search, 'xyz');
    expect(screen.getByText('No language matches.')).toBeTruthy();
  });

  it('writes a missing text beside the source text and saves only that language', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail());
    press('Add Turkish');
    const dialog = screen.getByRole('dialog', { name: /Turkish/ });
    expect(within(dialog).getByText('Maker of dates')).toBeTruthy();
    // No other language is missing, so there is no next one.
    expect(within(dialog).queryByRole('button', { name: 'Done and next missing' })).toBeNull();
    type(field('Turkish'), ' Hurma üreticisi ');
    press('Done');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('tab', { name: /Translations 2 of 3, unsaved changes/ })).toBeTruthy();
    press('Save changes');
    await expectToast('Al Noor was saved.');
    expect(sent()).toEqual([
      {
        version: 3,
        texts: [{ locale: 'tr', summary: 'Hurma üreticisi', sourceFingerprint: SAVED }],
      },
    ]);
  });

  it('saves the page from inside the panel, which covers the Save bar on a phone', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail());
    press('Edit Persian');
    const dialog = screen.getByRole('dialog', { name: /Persian/ });
    expect(within(dialog).queryByRole('button', { name: 'Save changes' })).toBeNull();
    type(field('Persian'), 'خرما');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({ texts: [{ locale: 'fa', summary: 'خرما' }] });
  });

  it('goes on to the next missing language, round to the first', () => {
    mount(detail({ texts: [text('ar', 'صانع التمور')] }));
    press('Add Turkish');
    type(field('Turkish'), 'Hurma');
    press('Done and next missing');
    expect(field('Persian').getAttribute('dir')).toBe('rtl');
    expect(field('Persian').getAttribute('lang')).toBe('fa');
    // Turkish has its text now, so Persian is the last one.
    expect(screen.queryByRole('button', { name: 'Done and next missing' })).toBeNull();
  });

  it('keeps a translation with Still correct, and removes one that is emptied', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail());
    press('Edit Arabic');
    expect(
      screen.getByText('The English text changed after this translation was made.'),
    ).toBeTruthy();
    press('Still correct');
    expect(screen.getByText('Marked as correct. Save the page to keep it.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Arabic'));
    expect(screen.queryByRole('button', { name: 'Still correct' })).toBeNull();
    press('Done');
    press('Edit Persian');
    type(field('Persian'), ' ');
    press('Done');
    press('Save changes');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect((sent()[0] as { texts: unknown[] }).texts).toHaveLength(2);
    expect(sent()[0]).toMatchObject({
      texts: expect.arrayContaining([
        { locale: 'ar', summary: 'صانع التمور', sourceFingerprint: SAVED },
        { locale: 'fa', summary: null },
      ]) as unknown,
    });
  });

  it('says how many translations a change of the source text makes old', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail());
    press('Edit English');
    type(field('English'), 'Maker of dates and sweets');
    expect(screen.getAllByText('2 translations will need an update.').length).toBeGreaterThan(0);
    press('Done');
    // An old translation cannot be confirmed against a text that is not saved yet.
    press('Edit Arabic');
    expect(screen.queryByRole('button', { name: 'Still correct' })).toBeNull();
    expect(screen.getByText(/has unsaved changes\. Save the page first/)).toBeTruthy();
    press('Done');
    // A text written now is made from the new source text: the server names it.
    press('Edit Persian');
    type(field('Persian'), 'سازنده خرما و شیرینی');
    press('Done');
    press('Save changes');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toMatchObject({
      version: 3,
      content: { summary: 'Maker of dates and sweets' },
      texts: [{ locale: 'fa', summary: 'سازنده خرما و شیرینی' }],
    });
    expect(JSON.stringify(sent()[0])).not.toContain('sourceFingerprint');
  });

  it('opens the editor of the text the server refused', async () => {
    serve({
      [`PUT ${PAGE}`]: refuse(422, 'validation.failed', {
        fields: [{ path: 'texts.tr.summary', code: 'blocked-term' }],
      }),
    });
    mount(detail(), { tab: 'translations' });
    press('Add Turkish');
    type(field('Turkish'), 'Kötü');
    press('Done');
    fireEvent.click(screen.getByRole('tab', { name: 'Details' }));
    press('Save changes');
    const refused = await screen.findByRole('textbox', { name: /Short description in Turkish/ });
    expect(screen.getByText(/word that is not allowed/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(refused));
    expect(refused.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('tab', { name: /Translations.*1 mistake/ })).toBeTruthy();
    type(refused, 'İyi');
    expect(screen.queryByText(/word that is not allowed/)).toBeNull();
  });

  it('takes out the text of a language turned off meanwhile, and says so', async () => {
    const off = BRAND_LANGUAGES.map((each) =>
      each.code === 'tr' ? { ...each, state: 'turned-off' as const, writable: false } : each,
    );
    serve({
      [`PUT ${PAGE}`]: refuse(422, 'validation.failed', {
        fields: [{ path: 'texts.0.locale', code: 'not-writable' }],
      }),
      'GET catalog/admin/brands/languages': ok({ languages: off }),
    });
    mount(detail());
    press('Add Turkish');
    type(field('Turkish'), 'Hurma');
    press('Done');
    press('Save changes');
    expect(await screen.findByText(/A language was turned off/)).toBeTruthy();
    expect(await screen.findByRole('button', { name: 'Turned off (2)' })).toBeTruthy();
    // Nothing is left to save.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('shows the stored texts to read when the languages cannot be read, and tries again', async () => {
    serve({ 'GET catalog/admin/brands/languages': ok({ languages: BRAND_LANGUAGES }) });
    mount(detail(), { languages: null });
    expect(screen.getByText('Languages could not be loaded')).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Translations' })).toBeTruthy();
    press('View fa');
    expect(field('fa').readOnly).toBe(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
    // The source text is the brand's own: it can be changed.
    expect(button('Edit en')).toBeTruthy();
    press('Try again');
    expect(await screen.findByRole('tab', { name: 'Translations 1 of 3' })).toBeTruthy();
    expect(screen.queryByText('Languages could not be loaded')).toBeNull();
  });

  it('is read only without the edit key', () => {
    mount(detail(), { canEdit: false });
    expect(screen.queryByRole('button', { name: /^(Edit|Add) / })).toBeNull();
    press('View Arabic');
    expect(field('Arabic').readOnly).toBe(true);
    expect(screen.queryByRole('button', { name: 'Still correct' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Done' })).toBeNull();
  });

  it('creates a brand first and then saves its texts, made from the text it was created with', async () => {
    const created = detail({ summary: 'Dates', version: 1, sourceFingerprint: 'c'.repeat(64) });
    serve({
      'POST catalog/admin/brands': ok({ brand: created }),
      [`PUT ${PAGE}`]: savedPage(),
    });
    mount(null, { tab: 'details' });
    type(screen.getByLabelText('Name'), 'Al Noor');
    fireEvent.click(screen.getByRole('tab', { name: 'Translations 0 of 3' }));
    // The translation first, then the source text: it is still a text of this first save.
    press('Add Persian');
    type(field('Persian'), 'خرما');
    press('Done');
    press('Add English');
    type(field('English'), 'Dates');
    press('Done');
    press('Create brand');
    await expectToast('Al Noor was created.');
    expect(sent()).toEqual([
      {
        version: 1,
        texts: [{ locale: 'fa', summary: 'خرما', sourceFingerprint: 'c'.repeat(64) }],
      },
    ]);
    expect(replace).toHaveBeenCalledWith(`/catalog/brands/${ID}?tab=translations`);
  });
});

describe('the Search (SEO) tab', () => {
  it('previews the automatic text, then the typed one, and saves the three parts together', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail(), { tab: 'seo' });
    const preview = screen.getByRole('region', { name: 'Preview in Google' });
    expect(within(preview).getByText('Al Noor')).toBeTruthy();
    expect(within(preview).getByText('Maker of dates')).toBeTruthy();
    expect(within(preview).getByText(/shop\.example\/brands\/al-noor/)).toBeTruthy();
    type(screen.getByLabelText(/Search title/), 'Al Noor dates');
    expect(within(preview).getByText('Al Noor dates')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: /Hide from search engines/ }));
    expect(screen.getByText(/will not show in search results/)).toBeTruthy();
    press('Save changes');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({
      version: 3,
      seo: { title: 'Al Noor dates', description: null, noindex: true },
    });
  });

  it('takes English letters only', () => {
    mount(detail(), { tab: 'seo' });
    type(screen.getByLabelText(/Search title/), 'خرما');
    press('Save changes');
    expect(screen.getByText('Write this in English letters only.')).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });
});

describe('the point of the header picture', () => {
  const frame = (shape: string) => document.querySelector<HTMLElement>(`[data-frame="${shape}"]`);

  it('moves with the arrow keys and the numbers, with a frame for each screen', async () => {
    serve({ [`PUT ${PAGE}`]: savedPage() });
    mount(detail(), { tab: 'logo' });
    expect(frame('phone')?.style.left).toBe('23.214285714285715%');
    fireEvent.keyDown(button(/Important point/), { key: 'ArrowRight' });
    expect(screen.getByLabelText<HTMLInputElement>('From the left (%)').value).toBe('52');
    type(screen.getByLabelText('From the left (%)'), '100');
    type(screen.getByLabelText('From the top (%)'), '0');
    // The phone frame is at the right edge, the computer frame at the top.
    expect(Number.parseFloat(frame('phone')?.style.left ?? '')).toBeCloseTo(46.43, 1);
    expect(frame('computer')?.style.top).toBe('0%');
    press('Save changes');
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]).toEqual({ version: 3, headerFocus: { x: 100, y: 0 } });
  });

  it('starts from the centre again when the picture goes', async () => {
    mount(detail({ headerFocus: { x: 10, y: 20 } }), { tab: 'logo' });
    press('Remove');
    await agree();
    expect(frame('phone')).toBeNull();
    press('Discard');
    expect(screen.getByLabelText<HTMLInputElement>('From the left (%)').value).toBe('10');
  });
});
