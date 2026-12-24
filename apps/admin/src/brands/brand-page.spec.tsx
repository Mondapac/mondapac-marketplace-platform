// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
import {
  BRAND_LANGUAGES,
  BRAND_TEXT_PARTS,
  NO_SPELLING_COUNTS,
} from '../../test/brand-fixtures.ts';
import { expectToast } from '../../test/toast-spy.ts';
import { BrandPage } from './brand-page.tsx';
import type { BrandDetail } from './types.ts';

const replace = vi.fn();
const refresh = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace, refresh }),
}));

const call = vi.mocked(callApi);
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const detail = (over: Partial<BrandDetail> = {}): BrandDetail => ({
  ...BRAND_TEXT_PARTS,
  id: id(1),
  slug: 'nestle',
  name: 'Nestlé',
  summary: 'Swiss food',
  originCountry: 'CH',
  logoImageId: null,
  logoAlt: null,
  headerImageId: null,
  status: 'active',
  proposedBySellerId: null,
  approvedBy: id(900),
  mergedIntoId: null,
  createdAt: '2026-10-01T01:00:00.000Z',
  updatedAt: '2026-10-14T01:00:00.000Z',
  version: 3,
  texts: [],
  translations: { done: 0, total: 3 },
  aliases: ['Nestle'],
  ...NO_SPELLING_COUNTS,
  publishedProductCount: 148,
  sellerCount: 23,
  logo: null,
  header: null,
  proposedBySellerName: null,
  mergedIntoName: null,
  ...over,
});

const ok = (body: unknown): ApiResult<unknown> => ({ ok: true, status: 200, body });
const refuse = (status: number, code: string, details?: object): ApiResult<unknown> => ({
  ok: false,
  failure: { status, code, ...(details === undefined ? {} : { details }) },
});

/** The History card's read (brands v2 phase 5): an empty history unless a test serves one. */
const isHistory = (method: string, path: string) => method === 'GET' && path.includes('/history?');
/** The merges read (brands upgrade 2.5): none unless a test serves some. */
const isMerges = (method: string, path: string) => method === 'GET' && path.endsWith('/merges');

function serve(routes: Record<string, ApiResult<unknown>>) {
  call.mockImplementation((method, path) => {
    const key = `${method} ${path}`;
    const served = Object.keys(routes).some((route) => key.startsWith(route));
    if ((isHistory(method, path) || isMerges(method, path)) && !served) {
      return Promise.resolve(ok({ items: [], next: null }) as never);
    }
    if (isSimilar(method, path) && !served) {
      return Promise.resolve(ok({ items: [], total: 0 }) as never);
    }
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    if (hit === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve(routes[hit] as never);
  });
}

function mount(brand: BrandDetail | null, canEdit = true, initialTab: string | null = null) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrandPage
        brand={brand}
        canEdit={canEdit}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        storefrontOrigin="https://shop.example"
        languages={BRAND_LANGUAGES}
        initialTab={initialTab}
      />
    </NextIntlClientProvider>,
  );
}

/** The Similar brands card's read (brands upgrade 4.2): none unless a test serves some. */
const isSimilar = (method: string, path: string) => method === 'GET' && path.endsWith('/similar');

/** The calls other than the History card's and the merges read. */
const pageCalls = () =>
  call.mock.calls.filter(([method, path]) => !isHistory(method, path) && !isMerges(method, path));

const calls = (method: string, prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(prefix));

/** Opens a tab of the page (brands upgrade 1.1): the other tabs' fields are hidden. */
const openTab = (name: string | RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

/** A picked file: FileReader reads it as a data URL, the page sends the base64 part. */
function pickFile(button: string, file: File) {
  const input = screen.getByLabelText<HTMLInputElement>(button);
  fireEvent.change(input, { target: { files: [file] } });
}

describe('the brand page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    serve({});
    HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });
  afterEach(cleanup);

  it('creates a brand with its content, then the rest of the page, and opens its page', async () => {
    serve({
      'POST catalog/admin/brands': ok({
        brand: detail({ id: id(7), name: 'Cedar Kitchen', version: 1, aliases: [] }),
      }),
      [`PUT catalog/admin/brands/${id(7)}/page`]: ok({
        brand: detail({ id: id(7), version: 2 }),
        aliases: ['Cedar Co'],
        added: 1,
        removed: 0,
        productsLinked: 2,
        moreToLink: false,
      }),
    });
    mount(null);
    expect(screen.getByRole('heading', { level: 1, name: 'New brand' })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Cedar Kitchen ' } });
    fireEvent.change(screen.getByLabelText('Country of origin'), { target: { value: 'JP' } });
    openTab('Spellings');
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Cedar Co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('button', { name: 'Remove Cedar Co' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
    await expectToast('Cedar Kitchen was created.');
    expect(call).toHaveBeenNthCalledWith(
      1,
      'POST',
      'catalog/admin/brands',
      {
        name: 'Cedar Kitchen',
        summary: null,
        originCountry: 'JP',
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      'csrf-1',
    );
    expect(call).toHaveBeenNthCalledWith(
      2,
      'PUT',
      `catalog/admin/brands/${id(7)}/page`,
      { version: 1, aliases: ['Cedar Co'] },
      'csrf-1',
    );
    await expectToast('2 published products now link to this brand.');
    // The new page opens on the tab that was on show.
    expect(replace).toHaveBeenCalledWith(`/catalog/brands/${id(7)}?tab=spellings`);
  });

  it('keeps a new brand on its page when its spellings are refused, and never creates it twice', async () => {
    serve({
      'POST catalog/admin/brands': ok({
        brand: detail({ id: id(7), name: 'Cedar Kitchen', version: 1, aliases: [] }),
      }),
      [`PUT catalog/admin/brands/${id(7)}/page`]: refuse(409, 'brand.alias-taken', {
        alias: 'Cedar',
        brands: [{ id: id(2), slug: 'cedar', name: 'Cedar', status: 'active' }],
      }),
    });
    mount(null);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cedar Kitchen' } });
    openTab('Spellings');
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Cedar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
    expect(await screen.findByText(/already belongs to another brand/)).toBeTruthy();
    expect(screen.getByText(/The brand was created/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Cedar Kitchen' })).toBeTruthy();
    // Remove the taken spelling and save again: only the spellings go, to the created brand.
    serve({
      [`PUT catalog/admin/brands/${id(7)}/page`]: ok({
        brand: detail({ id: id(7), version: 2 }),
        aliases: ['Cedar Co'],
        added: 1,
        removed: 0,
        productsLinked: 0,
        moreToLink: false,
      }),
    });
    fireEvent.click(screen.getByRole('button', { name: 'Remove Cedar' }));
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Cedar Co' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(`/catalog/brands/${id(7)}?tab=spellings`),
    );
    expect(calls('POST', 'catalog/admin/brands')).toHaveLength(1);
    expect(calls('PUT', `catalog/admin/brands/${id(7)}/page`).at(-1)?.[2]).toEqual({
      version: 1,
      aliases: ['Cedar Co'],
    });
  });

  it('sends nothing while the form has a mistake, and checks a spelling before adding it', async () => {
    serve({});
    mount(null);
    // Saved from another tab: the page opens the tab with the mistake and focuses the field.
    openTab('Spellings');
    fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
    expect(await screen.findByText('Enter the brand name.')).toBeTruthy();
    const details = screen.getByRole('tab', { name: /Details/ });
    expect(details.getAttribute('aria-selected')).toBe('true');
    expect(details.textContent).toContain('1 mistake');
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Name')));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme' } });
    expect(screen.getByRole('tab', { name: /Details/ }).textContent).not.toContain('mistake');
    openTab('Spellings');
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'ACME' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText("This is the brand's own name.")).toBeTruthy();
    expect(pageCalls()).toHaveLength(0);
  });

  it('edits only the content, with the version seen; the address of a live brand is locked', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/page`]: ok({
        brand: detail({ name: 'Nestlé SA', version: 4 }),
        aliases: ['Nestle'],
        productsLinked: 0,
        moreToLink: false,
      }),
    });
    mount(detail());
    expect(screen.getByLabelText('Page address').hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nestlé SA' } });
    expect(screen.getByText(/page address stays the same/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Nestlé SA was saved.');
    expect(calls('PUT', 'catalog/admin/brands/')).toHaveLength(1);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `catalog/admin/brands/${id(1)}/page`,
      {
        version: 3,
        content: {
          name: 'Nestlé SA',
          summary: 'Swiss food',
          originCountry: 'CH',
          logoImageId: null,
          logoAlt: null,
          headerImageId: null,
        },
      },
      'csrf-1',
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('saves only the other spellings when nothing else changed', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/page`]: ok({
        brand: detail({ version: 4 }),
        aliases: [],
        added: 0,
        removed: 1,
        productsLinked: 0,
        moreToLink: false,
      }),
    });
    mount(detail());
    openTab(/Spellings/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove Nestle' }));
    expect(screen.getByText('No other spellings yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Nestlé was saved.');
    expect(pageCalls()).toHaveLength(1);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `catalog/admin/brands/${id(1)}/page`,
      { version: 3, aliases: [] },
      'csrf-1',
    );
  });

  it('counts the products of each saved spelling and names the similar unlinked names', () => {
    const name = (text: string) => ({ name: text, productCount: 2 });
    mount(
      detail({
        aliases: ['Nestle', 'Nestle Oz'],
        aliasProducts: [
          { alias: 'Nestle', productCount: 12 },
          { alias: 'Nestle Oz', productCount: 1 },
        ],
        unlinkedNames: ['Nest-le', 'N.estle', 'Nestle-Oz', 'Nes tle'].map(name),
      }),
    );
    openTab(/Spellings/);
    expect(screen.getByText('Nestle · 12 products')).toBeTruthy();
    expect(screen.getByText('Nestle Oz · 1 product')).toBeTruthy();
    expect(
      screen.getByText(/not linked to a brand yet: “Nest-le”, “N.estle”, “Nestle-Oz” and 1 more\./),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open in Unlinked names' }).getAttribute('href')).toBe(
      '/catalog/brands/unlinked',
    );
    // A spelling that is not saved yet has no count.
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Nstl' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText('Nstl')).toBeTruthy();
    cleanup();
    mount(detail());
    expect(screen.queryByRole('link', { name: 'Open in Unlinked names' })).toBeNull();
  });

  it('says how many products use the name of a proposal, beside its seller', () => {
    mount(
      detail({
        status: 'draft',
        approvedBy: null,
        proposedBySellerId: id(40),
        proposedBySellerName: 'Tokyo Corner',
        unbrandedProductCount: 4,
      }),
    );
    const seller = screen.getByRole('link', { name: 'Tokyo Corner' });
    expect(seller.parentElement?.textContent).toBe('Tokyo Corner4 products use this name');
    expect(screen.queryByText(/published product/)).toBeNull();
  });

  it('links the brand that holds a spelling already', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/page`]: refuse(409, 'brand.alias-taken', {
        alias: 'Arnotts',
        brands: [{ id: id(2), slug: 'arnotts', name: 'Arnott’s', status: 'active' }],
      }),
    });
    mount(detail());
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Arnotts' } });
    fireEvent.keyDown(screen.getByLabelText('Add a spelling'), { key: 'Enter' });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/already belongs to another brand/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Arnott’s' }).getAttribute('href')).toBe(
      `/catalog/brands/${id(2)}`,
    );
    // The spelling stays in the draft, to remove or keep, and the Spellings tab is marked.
    expect(screen.getByRole('button', { name: 'Remove Arnotts' })).toBeTruthy();
    const spellings = screen.getByRole('tab', { name: /Spellings/ });
    expect(spellings.getAttribute('aria-selected')).toBe('true');
    expect(spellings.textContent).toContain('1 mistake');
    // Changing the spellings takes the mark away.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Arnotts' }));
    expect(screen.getByRole('tab', { name: /Spellings/ }).textContent).not.toContain('mistake');
  });

  it('adds a spelling that was typed and not added when the page is saved', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/page`]: ok({
        brand: detail({ version: 4, aliases: ['Nestle', 'Nestlé SA'] }),
        aliases: ['Nestle', 'Nestlé SA'],
        productsLinked: 0,
        moreToLink: false,
      }),
    });
    mount(detail(), true, 'spellings');
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Nestlé SA' } });
    // Typed only: the page has an unsaved change.
    expect(screen.getByRole('tab', { name: /Spellings/ }).textContent).toContain('unsaved');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith(
        'PUT',
        `catalog/admin/brands/${id(1)}/page`,
        { version: 3, aliases: ['Nestle', 'Nestlé SA'] },
        'csrf-1',
      ),
    );
  });

  it('stops the save when the typed spelling cannot be added, and says why', () => {
    serve({});
    mount(detail(), true, 'details');
    openTab(/Spellings/);
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Nestle' } });
    openTab('Details');
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    const spellings = screen.getByRole('tab', { name: /Spellings/ });
    expect(spellings.getAttribute('aria-selected')).toBe('true');
    expect(spellings.textContent).toContain('1 mistake');
    expect(screen.getByText('This spelling is in the list already.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Add a spelling'));
    expect(pageCalls()).toHaveLength(0);
  });

  it('uploads a logo, shows it and names it on save with its alt text', async () => {
    const picture = { imageId: id(50), width: 256, height: 128 };
    serve({
      'POST catalog/admin/brands/images': ok({ slot: 'logo', picture }),
      [`PUT catalog/admin/brands/${id(1)}/page`]: ok({ brand: detail({ version: 4 }) }),
    });
    mount(detail());
    openTab('Logo & header');
    pickFile(
      'Upload logo…',
      new File([new Uint8Array([1, 2, 3])], 'logo.png', { type: 'image/png' }),
    );
    const preview = await screen.findByRole('img', { name: 'Current logo' });
    expect(preview.getAttribute('src')).toBe(`/api/catalog/admin/brands/images/${id(50)}/l256`);
    expect(calls('POST', 'catalog/admin/brands/images')[0]?.[2]).toEqual({
      slot: 'logo',
      image: 'AQID',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Describe the logo.')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Logo & header/ }).textContent).toContain('1 mistake');
    fireEvent.change(screen.getByLabelText('Logo description'), {
      target: { value: 'Nestlé logo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Nestlé was saved.');
    expect(calls('PUT', `catalog/admin/brands/${id(1)}/page`)[0]?.[2]).toMatchObject({
      content: { logoImageId: id(50), logoAlt: 'Nestlé logo', headerImageId: null },
    });
  });

  it('refuses a picture that is not a PNG, JPG or WebP, and says why the server refused one', async () => {
    serve({ 'POST catalog/admin/brands/images': refuse(422, 'file.bad-shape') });
    mount(detail());
    pickFile('Upload logo…', new File(['<svg/>'], 'logo.svg', { type: 'image/svg+xml' }));
    expect(await screen.findByText('Use a PNG, JPG or WebP picture.')).toBeTruthy();
    expect(pageCalls()).toHaveLength(0);
    pickFile('Upload logo…', new File([new Uint8Array([1])], 'wide.png', { type: 'image/png' }));
    expect(await screen.findByText(/too wide or too tall/)).toBeTruthy();
  });

  it('approves a proposal from the header, and lets its address change', async () => {
    serve({
      [`POST catalog/admin/brands/${id(1)}/approve`]: ok({ brand: detail({ version: 4 }) }),
    });
    mount(
      detail({
        status: 'draft',
        approvedBy: null,
        proposedBySellerId: id(40),
        proposedBySellerName: 'Cedar Store',
      }),
    );
    expect(screen.getByLabelText('Page address').hasAttribute('disabled')).toBe(false);
    expect(screen.getByRole('link', { name: 'Cedar Store' }).getAttribute('href')).toBe(
      `/sellers/${id(40)}`,
    );
    expect(screen.getByRole('button', { name: 'Turn down…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Approve…' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /Approve/ }));
    await expectToast('Nestlé is approved and live.');
    expect(call).toHaveBeenCalledWith(
      'POST',
      `catalog/admin/brands/${id(1)}/approve`,
      { version: 3 },
      'csrf-1',
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('shows the counts, the products link and the header buttons of a live brand', () => {
    serve({});
    mount(detail());
    // In the side column, and in the phone line over the tabs.
    expect(screen.getAllByText('148 published products · 23 sellers')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'View products' }).getAttribute('href')).toBe(
      `/catalog/products?brandId=${id(1)}&brandName=Nestl%C3%A9`,
    );
    expect(screen.getByRole('link', { name: 'View on site' }).getAttribute('href')).toBe(
      'https://shop.example/brands/nestle',
    );
    expect(screen.getByRole('button', { name: 'Merge into…' })).toBeTruthy();
    // Unsaved changes first: the header decisions wait, and say why.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } });
    const merge = screen.getByRole('button', { name: 'Merge into…' });
    expect(merge.getAttribute('aria-disabled')).toBe('true');
    const reason = document.getElementById(merge.getAttribute('aria-describedby') ?? '');
    expect(reason?.textContent).toBe('Save or discard your changes first.');
    fireEvent.click(merge);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Nestlé' }));
    const archive = screen.getByRole('menuitem', { name: /Archive…/ });
    expect(archive.getAttribute('aria-disabled')).toBe('true');
    expect(archive.textContent).toContain('Save or discard your changes first.');
    expect(screen.getByRole('menuitem', { name: 'Copy link to brand page' })).toBeTruthy();
  });

  it('opens Merge into… for this brand alone, with the shared brand picker', async () => {
    serve({ 'GET catalog/admin/brands?': ok({ items: [], total: 0 }) });
    mount(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Merge into…' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Nestlé is archived and its products move/)).toBeTruthy();
    // Nothing was ticked: the dialog does not count rows.
    expect(within(dialog).queryByText(/ticked on this page/)).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: 'Brand to keep' })).toBeTruthy();
  });

  it('keeps the tab in the address, marks unsaved tabs and takes every tab back on Discard', () => {
    serve({});
    const push = vi.spyOn(window.history, 'pushState');
    mount(detail({ summary: 'Swiss food' }), true, 'translations');
    expect(
      screen.getByRole('tab', { name: 'Translations 0 of 3' }).getAttribute('aria-selected'),
    ).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Edit English' }));
    fireEvent.change(screen.getByLabelText(/Short description in English/), {
      target: { value: 'Swiss food and drink' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('tab', { name: /Translations/ }).textContent).toContain(
      'unsaved changes',
    );
    openTab('Search (SEO)');
    expect(push.mock.calls.at(-1)?.[2]).toBe('/?tab=seo');
    // The search preview follows the text on the page.
    expect(
      within(screen.getByRole('region', { name: 'Preview in Google' })).getByText(
        'Swiss food and drink',
      ),
    ).toBeTruthy();
    openTab('Details');
    expect(push.mock.calls.at(-1)?.[2]).toBe('/');
    // The typed text is still there after moving between tabs.
    openTab(/Translations/);
    const english = () => screen.getByRole('row', { name: /English/ });
    expect(within(english()).getByText('Swiss food and drink')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(within(english()).getByText('Swiss food')).toBeTruthy();
    expect(screen.getByRole('tab', { name: /Translations/ }).textContent).not.toContain('unsaved');
    push.mockRestore();
  });

  it('lists what the site page has, and opens the tab that completes a missing one', () => {
    serve({});
    mount(detail({ summary: null }));
    expect(screen.getByText('0 of 5 done')).toBeTruthy();
    expect(screen.getAllByText('Ready: 0 of 5')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Translations: 0 of 3' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'No English description yet' }));
    expect(screen.getByRole('tab', { name: /Translations/ }).getAttribute('aria-selected')).toBe(
      'true',
    );
    // The source text is in its editor, which opens with the focus in the field.
    expect(document.activeElement).toBe(screen.getByLabelText(/Short description in English/));
    fireEvent.click(screen.getByRole('button', { name: /search title not set/i }));
    expect(document.activeElement).toBe(screen.getByLabelText(/Search title/));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'No header image yet' }));
    expect(screen.getByRole('tab', { name: 'Logo & header' }).getAttribute('aria-selected')).toBe(
      'true',
    );
    expect((document.activeElement as HTMLElement | null)?.dataset.ready).toBe('header');
  });

  it('keeps the phone header on one row: View on site and ⋯, or Approve… for a proposal', () => {
    const wide = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia;
    try {
      serve({});
      mount(detail());
      expect(screen.getByRole('link', { name: 'View on site' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Merge into…' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'More actions for Nestlé' }));
      expect(screen.getByRole('menuitem', { name: 'Merge into…' })).toBeTruthy();
      expect(screen.getByRole('menuitem', { name: 'Archive…' })).toBeTruthy();
      cleanup();
      mount(detail({ status: 'draft', approvedBy: null, proposedBySellerId: id(40) }));
      expect(screen.getByRole('button', { name: 'Approve…' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Turn down…' })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'More actions for Nestlé' }));
      expect(screen.getByRole('menuitem', { name: 'Turn down…' })).toBeTruthy();
    } finally {
      if (wide === undefined) Reflect.deleteProperty(window, 'matchMedia');
      else Object.defineProperty(window, 'matchMedia', wide);
    }
  });

  describe('the Similar brands card of a proposal (brands upgrade 4.2)', () => {
    const proposal = detail({
      name: 'Fuji Food',
      status: 'draft',
      approvedBy: null,
      proposedBySellerId: id(40),
      aliases: [],
    });
    const SIMILAR = `GET catalog/admin/brands/${id(1)}/similar`;
    const like = (n: number, name: string, over: object = {}) => ({
      id: id(n),
      slug: `b-${n}`,
      name,
      logoImageId: null,
      logoAlt: null,
      productCount: 36,
      similarity: 'close-spelling',
      lettersApart: 1,
      matchedAlias: null,
      ...over,
    });
    const card = () => screen.findByRole('region', { name: /^Similar brands/ });

    it('lists the live brands with their products and why each is similar', async () => {
      serve({
        [SIMILAR]: ok({
          items: [
            like(2, 'Fuji Foods'),
            like(3, 'Fuji Mart', {
              productCount: 0,
              similarity: 'same-start',
              lettersApart: null,
              matchedAlias: 'Fuji F.',
              logoImageId: id(50),
            }),
          ],
          total: 7,
        }),
      });
      mount(proposal);
      const region = await screen.findByRole('region', { name: 'Similar brands (7)' });
      expect(
        within(region)
          .getAllByRole('listitem')
          .map((row) => row.querySelector('p')?.textContent),
      ).toEqual([
        '36 published products · one letter apart',
        'No published products · similar start · other spelling “Fuji F.”',
      ]);
      expect(within(region).getByRole('link', { name: 'Fuji Foods' }).getAttribute('href')).toBe(
        `/catalog/brands/${id(2)}`,
      );
      expect(region.querySelector('img')?.getAttribute('src')).toContain(`${id(50)}/l128`);
      expect(within(region).getByText('5 more live brands are similar.')).toBeTruthy();
    });

    it('opens the merge dialog with that brand picked, and merges nothing by itself', async () => {
      serve({
        [SIMILAR]: ok({ items: [like(2, 'Fuji Foods')], total: 1 }),
        'GET catalog/admin/brands?': ok({
          items: [detail({ id: id(2), name: 'Fuji Foods' })],
          total: 1,
        }),
        [`GET catalog/admin/brands/${id(2)}/merge-impact`]: refuse(503, 'access.unavailable'),
      });
      mount(proposal);
      fireEvent.click(await screen.findByRole('button', { name: 'Use this brand… Fuji Foods' }));
      const dialog = screen.getByRole('dialog');
      expect(within(dialog).getByText('Merge Fuji Food into another brand?')).toBeTruthy();
      await waitFor(() =>
        expect(
          calls('GET', `catalog/admin/brands/${id(2)}/merge-impact?sourceBrandIds=${id(1)}`),
        ).toHaveLength(1),
      );
      expect(calls('POST', '')).toHaveLength(0);
    });

    it('waits while the page has unsaved changes, and says why', async () => {
      serve({ [SIMILAR]: ok({ items: [like(2, 'Fuji Foods')], total: 1 }) });
      mount(proposal);
      const use = await screen.findByRole('button', { name: 'Use this brand… Fuji Foods' });
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Fuji Fods' } });
      fireEvent.click(use);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.getElementById(use.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
        'Save or discard your changes first.',
      );
    });

    it('says when there is none, and reads again after a failure', async () => {
      serve({ [SIMILAR]: refuse(503, 'access.unavailable') });
      mount(proposal);
      expect(await screen.findByText('The similar brands could not be read.')).toBeTruthy();
      serve({});
      fireEvent.click(within(await card()).getByRole('button', { name: 'Try again' }));
      expect(await screen.findByText('No live brand has a name like this one.')).toBeTruthy();
    });

    it('gives a reader the brands without the button, and a live brand no card', async () => {
      serve({ [SIMILAR]: ok({ items: [like(2, 'Fuji Foods')], total: 1 }) });
      mount(proposal, false);
      expect(await screen.findByRole('link', { name: 'Fuji Foods' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Use this brand/ })).toBeNull();
      cleanup();
      vi.clearAllMocks();
      mount(detail());
      expect(screen.queryByText(/^Similar brands/)).toBeNull();
      expect(call.mock.calls.some(([method, path]) => isSimilar(method, path))).toBe(false);
    });
  });

  it('is read-only without the edit key, and for an archived brand', async () => {
    serve({});
    mount(detail(), false);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archive…' })).toBeNull();
    expect(screen.queryByLabelText('Add a spelling')).toBeNull();
    expect(screen.getByText('Nestle')).toBeTruthy();
    cleanup();
    mount(detail({ status: 'archived', mergedIntoId: id(2), mergedIntoName: 'Nestlé Global' }));
    expect(screen.getByText(/This brand was merged into/).textContent).toContain('Nestlé Global');
    expect(screen.queryByText('Upload logo…')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('offers the latest version when the brand changed meanwhile', async () => {
    serve({ [`PUT catalog/admin/brands/${id(1)}/page`]: refuse(409, 'conflict.stale') });
    mount(detail());
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nestlé SA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/changed since you opened it/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the latest version' }));
    expect(refresh).toHaveBeenCalled();
  });
});
