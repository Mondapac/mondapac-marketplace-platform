// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Ui from '@mondapac/ui';
import messages from '../../messages/en.json';

vi.mock('@mondapac/ui', async (original) => ({
  ...(await original<typeof Ui>()),
  // These tests count the form's own calls; the writer's status read is tested in writer-in-form.
  DescriptionWriter: () => null,
}));
vi.mock('../api/client.ts', () => ({ callApi: vi.fn() }));
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));

import { callApi } from '../api/client.ts';
import { EditForm } from './edit-form.tsx';
import type { FormField, ProductView } from './types.ts';

const words = (en: string) => ({ 'en-AU': en });
const option = (code: string, en: string) => ({ code, labels: words(en) });
const ALLERGENS = [option('peanut', 'Peanut'), option('milk', 'Milk')];
const field = (
  code: string,
  dataType: string,
  en: string,
  over: Partial<FormField> = {},
): FormField => ({
  code,
  dataType,
  localizable: false,
  required: false,
  isVariantOption: false,
  bounds: {},
  names: words(en),
  options: [],
  ...over,
});
const FOOD_FIELDS: FormField[] = [
  field('size', 'text', 'Size'),
  field('food-diet', 'multi-select', 'Diet', { options: [option('vegetarian', 'Vegetarian')] }),
  field('food-contains', 'multi-select', 'Contains', { options: ALLERGENS }),
  field('food-may-contain', 'multi-select', 'May contain', { options: ALLERGENS }),
  field('food-allergen-statement-complete', 'boolean', 'Allergen statement complete'),
  field('food-sugars', 'decimal', 'Sugars (g per 100 g or 100 mL)', {
    bounds: { min: 0, max: 100 },
  }),
];

const call = vi.mocked(callApi);
/** The card's own reads (label-read status, last verified) are not saves. */
const writes = () => call.mock.calls.filter(([method]) => method !== 'GET');
const reload = vi.fn();
const product = (over: Partial<ProductView> = {}): ProductView => ({
  productId: 'p1',
  productCode: 'P00000001',
  typeCode: 'grocery',
  familyCode: 'food',
  variantModel: 'single',
  status: 'draft',
  pausedAt: null,
  variants: [
    { variantId: 'v1', state: 'active', variantCode: 'P-000001-0v1' },
    { variantId: 'v2', state: 'retired', variantCode: 'P-000001-0v2' },
  ],
  maxVariants: 5,
  sensitiveFields: [],
  lastChangedAt: '2026-10-01T00:00:00Z',
  createdAt: '2026-10-01T00:00:00Z',
  pendingSubmittedAt: null,
  form: { taxCategories: [], units: [], fields: FOOD_FIELDS, categories: [] },
  workingCopy: {
    content: {
      texts: { 'en-AU': { name: 'Olive oil' }, ar: { name: 'زيت' } },
      attributeValues: { 'food-contains': ['peanut'] },
      storageTemperature: 'ambient',
    },
    lastSavedAt: '2026-10-01T00:00:00Z',
    baseRevisionId: null,
  },
  published: null,
  pending: null,
  ...over,
});
const mount = (p: ProductView = product()) =>
  render(
    <NextIntlClientProvider locale="en-AU" messages={messages}>
      <EditForm
        product={p}
        photos={[]}
        locales={['en-AU', 'ar']}
        defaultLocale="en-AU"
        marketName="Australia"
        csrfToken="csrf"
      />
    </NextIntlClientProvider>,
  );
const saved = { ok: true, status: 200, body: { variantIds: ['v1'], refusedFields: [] } } as const;

beforeEach(() => {
  vi.clearAllMocks();
  // The card's own reads answer "not offered" unless a test says otherwise.
  call.mockResolvedValue({
    ok: false,
    failure: { status: 404, code: 'catalog.product-not-found' },
  });
  Object.defineProperty(window, 'location', {
    value: {
      assign: vi.fn(),
      reload,
      href: `${document.baseURI.replace(/\/$/, '')}/products/p1/edit`,
    },
    writable: true,
  });
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('EditForm Food facts card', () => {
  it('shows the Food facts group in its own card, not in the product details', () => {
    mount();
    expect(screen.getByRole('heading', { name: 'Food facts' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Allergen: Peanut' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: 'Contains' })).toBeNull();
    expect(screen.getByLabelText(/^Size/)).toBeTruthy();
  });

  it('saves the allergen marks and the complete statement as attribute values', async () => {
    call.mockResolvedValue(saved);
    mount();
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: 'Allergen: Milk' })).getByRole('radio', {
        name: 'May contain',
      }),
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Allergen statement complete' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    const body = writes()[0]![2] as {
      content: { attributeValues: Record<string, unknown> };
    };
    expect(body.content.attributeValues).toEqual({
      'food-contains': ['peanut'],
      'food-may-contain': ['milk'],
      'food-allergen-statement-complete': true,
    });
  });

  it('tells a food refusal of the submit in words', async () => {
    call.mockResolvedValue({
      ok: false,
      failure: {
        status: 422,
        code: 'revision.not-ready',
        details: { issues: [{ path: 'food-sugars', code: 'food-facts.sugars-over-carbohydrate' }] },
      },
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Submit for review' }));
    await waitFor(() =>
      expect(screen.getAllByText('Sugars cannot be more than carbohydrate.').length).toBe(2),
    );
    expect(screen.queryByText(/food-sugars: food-facts/)).toBeNull();
  });

  it('keeps every field in the details card when the set has no allergen list', () => {
    mount(
      product({
        form: {
          taxCategories: [],
          units: [],
          categories: [],
          fields: FOOD_FIELDS.filter(
            (item) => item.code !== 'food-contains' && item.code !== 'food-may-contain',
          ),
        },
      }),
    );
    expect(screen.queryByRole('heading', { name: 'Food facts' })).toBeNull();
    expect(screen.getByLabelText(/^Sugars/)).toBeTruthy();
  });

  it('copies the food facts of another own product after a confirmation, then saves them', async () => {
    const other = product({
      productId: 'p2',
      productCode: 'P00000002',
      workingCopy: null,
      published: {
        revisionId: 'r2',
        content: {
          attributeValues: {
            'food-diet': ['vegetarian'],
            'food-may-contain': ['milk'],
            'food-allergen-statement-complete': true,
            'food-sugars': 4.5,
          },
        },
      } as unknown as ProductView['published'],
    });
    call.mockImplementation((method: string, path: string) => {
      if (method === 'GET' && path.startsWith('catalog/seller/products?')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            items: [
              { productId: 'p1', productCode: 'P00000001', name: 'Olive oil', draftName: null },
              { productId: 'p2', productCode: 'P00000002', name: 'Rice crackers', draftName: null },
            ],
            total: 2,
            page: 1,
            pageSize: 25,
            counts: { all: 2, drafts: 0, live: 2, inactive: 0, inReview: 0 },
          },
        }) as never;
      }
      if (method === 'GET' && path === 'catalog/seller/products/p2') {
        return Promise.resolve({ ok: true, status: 200, body: other }) as never;
      }
      return Promise.resolve(saved);
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Copy from another product…' }));
    const dialog = (
      await screen.findByRole('heading', {
        name: 'Copy food facts from another product',
      })
    ).closest('dialog') as HTMLElement;
    // This product is never its own source.
    expect(await within(dialog).findByText('Rice crackers')).toBeTruthy();
    expect(within(dialog).queryByText('Olive oil')).toBeNull();
    fireEvent.click(within(dialog).getByText('Rice crackers'));
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Copy food facts' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(
        call.mock.calls.some(([m, path]) => m === 'PUT' && String(path).endsWith('/draft')),
      ).toBe(true),
    );
    const put = call.mock.calls.find(([m]) => m === 'PUT')!;
    const body = put[2] as { content: { attributeValues: Record<string, unknown> } };
    // The peanut of this product is gone: the copy replaces, it never mixes.
    expect(body.content.attributeValues).toEqual({
      'food-diet': ['vegetarian'],
      'food-may-contain': ['milk'],
      'food-allergen-statement-complete': true,
      // A decimal is sent as the form sends any decimal it holds.
      'food-sugars': '4.5',
    });
  });

  it('says when the picked product has no food facts, and copies nothing', async () => {
    call.mockImplementation((method: string, path: string) => {
      if (path.startsWith('catalog/seller/products?')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            items: [{ productId: 'p3', productCode: 'P3', name: 'Soap', draftName: null }],
            total: 1,
            page: 1,
            pageSize: 25,
            counts: { all: 1, drafts: 0, live: 1, inactive: 0, inReview: 0 },
          },
        }) as never;
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        body: product({
          productId: 'p3',
          workingCopy: {
            content: { attributeValues: { size: 'L' } },
            lastSavedAt: '',
            baseRevisionId: null,
          },
        }),
      }) as never;
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Copy from another product…' }));
    fireEvent.click(await screen.findByText('Soap'));
    expect(
      await screen.findByText('Soap has no food facts to copy. Pick another product.'),
    ).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Copy food facts' })).toBeNull();
  });

  it('drops a screen-only None mark when facts are copied, so it never outlives them', async () => {
    const other = product({
      productId: 'p2',
      workingCopy: {
        content: { attributeValues: { 'food-contains': ['peanut'] } },
        lastSavedAt: '',
        baseRevisionId: null,
      },
    });
    call.mockImplementation((method: string, path: string) => {
      if (path.startsWith('catalog/seller/products?')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            items: [{ productId: 'p2', productCode: 'P2', name: 'Peanut bar', draftName: null }],
            total: 1,
            page: 1,
            pageSize: 25,
            counts: { all: 1, drafts: 0, live: 1, inactive: 0, inReview: 0 },
          },
        }) as never;
      }
      return Promise.resolve({ ok: true, status: 200, body: other }) as never;
    });
    mount();
    const milk = () => screen.getByRole('radiogroup', { name: 'Allergen: Milk' });
    fireEvent.click(within(milk()).getByRole('radio', { name: 'None' }));
    expect(
      within(milk()).getByRole('radio', { name: 'None' }).getAttribute('aria-checked') === 'true',
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Copy from another product…' }));
    fireEvent.click(await screen.findByText('Peanut bar'));
    fireEvent.click(await screen.findByRole('button', { name: 'Copy food facts' }));
    await waitFor(() =>
      expect(
        within(milk()).getByRole('radio', { name: 'None' }).getAttribute('aria-checked') === 'true',
      ).toBe(false),
    );
    expect(screen.getByText(/Copied from Peanut bar\. Check every value/)).toBeTruthy();
  });

  it('tells a failed read of the picked product, applies nothing, and Back applies nothing', async () => {
    let fail = true;
    call.mockImplementation((method: string, path: string) => {
      if (path.startsWith('catalog/seller/products?')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          body: {
            items: [{ productId: 'p2', productCode: 'P2', name: 'Rice crackers', draftName: null }],
            total: 1,
            page: 1,
            pageSize: 25,
            counts: { all: 1, drafts: 0, live: 1, inactive: 0, inReview: 0 },
          },
        }) as never;
      }
      if (fail) return Promise.resolve({ ok: false, failure: { status: 503, code: 'x' } }) as never;
      return Promise.resolve({
        ok: true,
        status: 200,
        body: product({
          productId: 'p2',
          workingCopy: {
            content: { attributeValues: { 'food-may-contain': ['milk'] } },
            lastSavedAt: '',
            baseRevisionId: null,
          },
        }),
      }) as never;
    });
    mount();
    fireEvent.click(screen.getByRole('button', { name: 'Copy from another product…' }));
    fireEvent.click(await screen.findByText('Rice crackers'));
    expect(
      await screen.findByText('The food facts of Rice crackers could not be read. Pick it again.'),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByText('Rice crackers'));
    const back = await screen.findByRole('button', { name: 'Back' });
    await waitFor(() => expect(document.activeElement).toBe(back));
    fireEvent.click(back);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Unsaved changes')).toBeNull();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Allergen: Peanut' }))
        .getByRole('radio', { name: 'Contains' })
        .getAttribute('aria-checked') === 'true',
    ).toBe(true);
  });
});
