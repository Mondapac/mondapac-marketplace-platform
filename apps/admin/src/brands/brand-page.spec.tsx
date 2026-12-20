// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));

import { callApi, type ApiResult } from '../api/client.ts';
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
  aliases: ['Nestle'],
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

function serve(routes: Record<string, ApiResult<unknown>>) {
  call.mockImplementation((method, path) => {
    const key = `${method} ${path}`;
    if (isHistory(method, path) && !Object.keys(routes).some((route) => key.startsWith(route))) {
      return Promise.resolve(ok({ items: [], next: null }) as never);
    }
    const hit = Object.keys(routes)
      .filter((route) => key.startsWith(route))
      .sort((a, b) => b.length - a.length)[0];
    if (hit === undefined) throw new Error(`unexpected call ${key}`);
    return Promise.resolve(routes[hit] as never);
  });
}

function mount(brand: BrandDetail | null, canEdit = true) {
  return render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <BrandPage
        brand={brand}
        canEdit={canEdit}
        csrfToken="csrf-1"
        zone="Australia/Brisbane"
        storefrontOrigin="https://shop.example"
      />
    </NextIntlClientProvider>,
  );
}

/** The calls other than the History card's read. */
const pageCalls = () => call.mock.calls.filter(([method, path]) => !isHistory(method, path));

const calls = (method: string, prefix: string) =>
  call.mock.calls.filter(([m, path]) => m === method && path.startsWith(prefix));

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

  it('creates a brand with its content, then its other spellings, and opens its page', async () => {
    serve({
      'POST catalog/admin/brands': ok({
        brand: detail({ id: id(7), name: 'Cedar Kitchen', version: 1, aliases: [] }),
      }),
      [`PUT catalog/admin/brands/${id(7)}/aliases`]: ok({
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
      `catalog/admin/brands/${id(7)}/aliases`,
      { version: 1, aliases: ['Cedar Co'] },
      'csrf-1',
    );
    await expectToast('2 published products now link to this brand.');
    expect(replace).toHaveBeenCalledWith(`/catalog/brands/${id(7)}`);
  });

  it('keeps a new brand on its page when its spellings are refused, and never creates it twice', async () => {
    serve({
      'POST catalog/admin/brands': ok({
        brand: detail({ id: id(7), name: 'Cedar Kitchen', version: 1, aliases: [] }),
      }),
      [`PUT catalog/admin/brands/${id(7)}/aliases`]: refuse(409, 'brand.alias-taken', {
        alias: 'Cedar',
        brands: [{ id: id(2), slug: 'cedar', name: 'Cedar', status: 'active' }],
      }),
    });
    mount(null);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Cedar Kitchen' } });
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'Cedar' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
    expect(await screen.findByText(/already belongs to another brand/)).toBeTruthy();
    expect(screen.getByText(/The brand was created/)).toBeTruthy();
    expect(replace).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Cedar Kitchen' })).toBeTruthy();
    // Remove the taken spelling and save again: only the spellings go, to the created brand.
    serve({
      [`PUT catalog/admin/brands/${id(7)}/aliases`]: ok({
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
    await waitFor(() => expect(replace).toHaveBeenCalledWith(`/catalog/brands/${id(7)}`));
    expect(calls('POST', 'catalog/admin/brands')).toHaveLength(1);
    expect(calls('PUT', `catalog/admin/brands/${id(7)}/aliases`).at(-1)?.[2]).toEqual({
      version: 1,
      aliases: ['Cedar Co'],
    });
  });

  it('sends nothing while the form has a mistake, and checks a spelling before adding it', async () => {
    serve({});
    mount(null);
    fireEvent.click(screen.getByRole('button', { name: 'Create brand' }));
    expect(await screen.findByText('Enter the brand name.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Acme' } });
    fireEvent.change(screen.getByLabelText('Add a spelling'), { target: { value: 'ACME' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByText("This is the brand's own name.")).toBeTruthy();
    expect(pageCalls()).toHaveLength(0);
  });

  it('edits the content with the version seen; the address of a live brand is locked', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}`]: ok({
        brand: detail({ name: 'Nestlé SA', version: 4 }),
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
      `catalog/admin/brands/${id(1)}`,
      {
        name: 'Nestlé SA',
        summary: 'Swiss food',
        originCountry: 'CH',
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
        version: 3,
      },
      'csrf-1',
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('saves only the other spellings when nothing else changed', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/aliases`]: ok({
        brand: detail({ version: 4 }),
        aliases: [],
        added: 0,
        removed: 1,
        productsLinked: 0,
        moreToLink: false,
      }),
    });
    mount(detail());
    fireEvent.click(screen.getByRole('button', { name: 'Remove Nestle' }));
    expect(screen.getByText('No other spellings yet.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Nestlé was saved.');
    expect(pageCalls()).toHaveLength(1);
    expect(call).toHaveBeenCalledWith(
      'PUT',
      `catalog/admin/brands/${id(1)}/aliases`,
      { version: 3, aliases: [] },
      'csrf-1',
    );
  });

  it('links the brand that holds a spelling already', async () => {
    serve({
      [`PUT catalog/admin/brands/${id(1)}/aliases`]: refuse(409, 'brand.alias-taken', {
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
    // The spelling stays in the draft, to remove or keep.
    expect(screen.getByRole('button', { name: 'Remove Arnotts' })).toBeTruthy();
  });

  it('uploads a logo, shows it and names it on save with its alt text', async () => {
    const picture = { imageId: id(50), width: 256, height: 128 };
    serve({
      'POST catalog/admin/brands/images': ok({ slot: 'logo', picture }),
      [`PUT catalog/admin/brands/${id(1)}`]: ok({ brand: detail({ version: 4 }) }),
    });
    mount(detail());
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
    fireEvent.change(screen.getByLabelText('Logo description'), {
      target: { value: 'Nestlé logo' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await expectToast('Nestlé was saved.');
    expect(calls('PUT', `catalog/admin/brands/${id(1)}`)[0]?.[2]).toMatchObject({
      logoImageId: id(50),
      logoAlt: 'Nestlé logo',
      headerImageId: null,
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
    expect(screen.getByText('148 published products · 23 sellers')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View products' }).getAttribute('href')).toBe(
      `/catalog/products?brandId=${id(1)}&brandName=Nestl%C3%A9`,
    );
    expect(screen.getByRole('link', { name: 'View on site' }).getAttribute('href')).toBe(
      'https://shop.example/brands/nestle',
    );
    expect(screen.getByRole('button', { name: 'Merge into…' })).toBeTruthy();
    // Unsaved changes first: the header decisions wait.
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Other' } });
    expect(screen.getByRole('button', { name: 'Archive…' }).hasAttribute('disabled')).toBe(true);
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
    expect(screen.getByText(/merged into Nestlé Global/)).toBeTruthy();
    expect(screen.queryByText('Upload logo…')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull());
  });

  it('offers the latest version when the brand changed meanwhile', async () => {
    serve({ [`PUT catalog/admin/brands/${id(1)}`]: refuse(409, 'conflict.stale') });
    mount(detail());
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nestlé SA' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText(/changed since you opened it/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show the latest version' }));
    expect(refresh).toHaveBeenCalled();
  });
});
