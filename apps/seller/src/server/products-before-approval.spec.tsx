import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../messages/en.json';

// The product pages of a seller waiting for its approval (ADR-0071 decision 2): who is sent where,
// and what the short list and the Add page show. The session and the API reads are doubles;
// redirect throws as Next's does.

const mocks = vi.hoisted(() => ({
  requireSession: vi.fn(),
  serverGet: vi.fn(),
  redirect: vi.fn((path: string) => {
    throw new Error(`REDIRECT:${path}`);
  }),
}));

vi.mock('./session.ts', () => ({ requireSession: mocks.requireSession }));
vi.mock('./server-fetch.ts', () => ({ serverGet: mocks.serverGet }));
vi.mock('./seller-zone.ts', () => ({
  readSellerZone: () => Promise.resolve('Australia/Brisbane'),
}));
vi.mock('./config.ts', () => ({ panelConfig: () => ({ marketName: 'Australia' }) }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next/headers', () => ({ headers: () => Promise.resolve(new Headers()) }));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getTranslations: () => Promise.resolve(createTranslator({ locale: 'en-AU', messages })),
    getLocale: () => Promise.resolve('en-AU'),
  };
});
vi.mock('./seller-shell.tsx', () => ({
  SellerShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('../catalog/products-list.tsx', () => ({ ProductsList: () => <p>full list</p> }));
vi.mock('../catalog/edit-form.tsx', () => ({
  EditForm: ({ beforeApproval }: { beforeApproval: boolean }) => (
    <p>form before={String(beforeApproval)}</p>
  ),
}));

import NewProductPage from '../../app/(shell)/products/new/page.tsx';
import ProductsPage from '../../app/(shell)/products/page.tsx';

const row = {
  productId: '0190a000-0000-7000-8000-0000000000a1',
  productCode: 'P00000001',
  name: null,
  draftName: 'Olive oil',
  lastChangedAt: '2026-12-25T00:00:00Z',
};
const signedIn = (over: Record<string, unknown> = {}) =>
  mocks.requireSession.mockResolvedValue({
    kind: 'ok',
    session: {
      sellerAccessState: 'pending',
      permissionKeys: ['catalog.own-product.view', 'catalog.own-product.edit'],
      csrfToken: 'csrf',
      timezone: null,
      ...over,
    },
  });
const answering = (beforeApproval: unknown, items: readonly unknown[] = [row]) =>
  mocks.serverGet.mockImplementation((path: string) =>
    Promise.resolve({
      kind: 'ok',
      body: path.endsWith('/options')
        ? {
            productTypes: ['simple'],
            conditions: ['new'],
            taxCategories: [],
            categories: [],
            locales: { default: 'en-AU', supported: ['en-AU'] },
            sellerCanCreateProduct: true,
            beforeApproval,
          }
        : { items },
    }),
  );
const show = async (page: () => Promise<React.ReactElement | null>) =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      {await page()}
    </NextIntlClientProvider>,
  );

beforeEach(() => vi.clearAllMocks());

describe('product pages before the approval', () => {
  it('lists the drafts with the count and Add product, and nothing of the full list', async () => {
    signedIn();
    answering({ products: 1, maxProducts: 20 });
    const html = await show(ProductsPage);
    expect(html).toContain('Olive oil');
    expect(html).toContain(`href="/products/${row.productId}"`);
    expect(html).toContain('1 of 20 products prepared.');
    expect(html).toContain('href="/products/new"');
    expect(html).not.toContain('full list');
  });

  it('offers no Add product at the limit, on the list and on the Add page', async () => {
    signedIn();
    answering({ products: 20, maxProducts: 20 });
    const html = await show(ProductsPage);
    expect(html).toContain('Delete one to add another.');
    expect(html).not.toContain('href="/products/new"');
    const add = await show(NewProductPage);
    expect(add).toContain('You can prepare up to 20 products');
    expect(add).not.toContain('form before');
  });

  it('invites to the first product, and opens the form as a draft', async () => {
    signedIn();
    answering({ products: 0, maxProducts: 20 }, []);
    expect(await show(ProductsPage)).toContain('No products yet');
    expect(await show(NewProductPage)).toContain('form before=true');
  });

  it.each([ProductsPage, NewProductPage])(
    'sends a waiting seller back to its setup when the API does not let it prepare',
    async (page) => {
      signedIn();
      answering(null);
      await expect(show(page)).rejects.toThrow('REDIRECT:/account-setup');
    },
  );

  it('sends a rejected seller, and a waiting member who may not edit, back without a read', async () => {
    for (const over of [
      { sellerAccessState: 'rejected' },
      { permissionKeys: ['catalog.own-product.view'] },
    ]) {
      signedIn(over);
      await expect(show(ProductsPage)).rejects.toThrow('REDIRECT:/account-setup');
      expect(mocks.serverGet).not.toHaveBeenCalled();
    }
  });

  it('keeps the full list and the ordinary form for an approved seller', async () => {
    signedIn({ sellerAccessState: 'approved' });
    answering(null);
    expect(await show(NewProductPage)).toContain('form before=false');
  });

  it('says so when the list cannot be read', async () => {
    signedIn();
    answering({ products: 1, maxProducts: 20 });
    const read = mocks.serverGet.getMockImplementation()!;
    mocks.serverGet.mockImplementation((path: string): unknown =>
      path.includes('limit=') ? Promise.resolve({ kind: 'unavailable' }) : read(path),
    );
    const html = await show(ProductsPage);
    expect(html).not.toContain('Olive oil');
    expect(html).toContain('try again');
  });
});
