// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import type { callApi } from '../../api/client.ts';

const mocks = vi.hoisted(() => ({ call: vi.fn<typeof callApi>() }));
// The Related products card reads on its own (tested in related-products-card.spec.tsx).
vi.mock('./related-products-card.tsx', () => ({ RelatedProductsCard: () => null }));
vi.mock('../../api/client.ts', () => ({ callApi: mocks.call }));

import { ProductEdit } from './edit-form.tsx';
import type { FormField, ProductView } from './types.ts';

const ID = '0190a000-0000-7000-8000-0000000000c1';
const words = (en: string) => ({ en });
const option = (code: string, en: string) => ({
  code,
  labels: en === 'Milk' ? { en, fa: 'شیر' } : words(en),
});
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

const product: ProductView = {
  productId: ID,
  productCode: 'P00000001',
  typeCode: 'simple',
  familyCode: 'default',
  variantModel: 'single',
  status: 'draft',
  pausedAt: null,
  offers: { sellerCount: 0, offerCount: 0 },
  variants: [],
  maxVariants: 100,
  lastChangedAt: '2026-11-05T01:00:00.000Z',
  createdAt: '2026-11-05T01:00:00.000Z',
  form: {
    taxCategories: [{ code: 'gst', labelKey: 'catalog.tax.gst' }],
    fields: [
      field('origin', 'select', 'Country of origin', { options: [option('in', 'India')] }),
      field('food-contains', 'multi-select', 'Contains', { options: ALLERGENS }),
      field('food-may-contain', 'multi-select', 'May contain', { options: ALLERGENS }),
      field('food-allergen-statement-complete', 'boolean', 'Allergen statement complete'),
    ],
    categories: [],
  },
  locales: { default: 'en', supported: ['en'] },
  workingCopy: {
    content: { texts: { en: { name: 'Peanut butter' } }, attributeValues: { origin: 'in' } },
    lastSavedAt: '2026-11-05T01:00:00.000Z',
    baseRevisionId: null,
  },
  published: null,
};

const DRAFT = `catalog/admin/platform-products/${ID}/draft`;

beforeEach(() => {
  mocks.call.mockReset();
  mocks.call.mockImplementation((method: string, path: string) => {
    if (path === `catalog/admin/platform-products/${ID}`) {
      return Promise.resolve({ ok: true, status: 200, body: product });
    }
    if (path.endsWith('/images')) {
      return Promise.resolve({ ok: true, status: 200, body: { images: [] } });
    }
    if (method === 'PUT' && path === DRAFT) {
      return Promise.resolve({
        ok: true,
        status: 200,
        body: { variantIds: [], refusedFields: [] },
      });
    }
    return Promise.resolve({ ok: false, failure: { status: 404, code: 'unknown' } });
  });
});
afterEach(cleanup);

const mount = (panelLocale = 'en-AU') =>
  render(
    <NextIntlClientProvider locale={panelLocale} messages={messages}>
      <ProductEdit
        productId={ID}
        csrfToken="csrf-1"
        marketName="Australia"
        timeZone="Australia/Brisbane"
        canPause={false}
        canReadTags={false}
      />
    </NextIntlClientProvider>,
  );

describe('the platform product form: Food facts card', () => {
  it('fills the allergens with "None of these" and saves them as attribute values', async () => {
    mount();
    const card = (await screen.findByRole('heading', { name: 'Food facts' })).closest('section');
    expect(card).not.toBeNull();
    expect(
      within(screen.getByRole('radiogroup', { name: 'Allergen: Milk' })).getAllByRole('radio'),
    ).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: 'None of these' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() =>
      expect(
        mocks.call.mock.calls.some(([method, path]) => method === 'PUT' && path === DRAFT),
      ).toBe(true),
    );
    const put = mocks.call.mock.calls.find(([method, path]) => method === 'PUT' && path === DRAFT)!;
    const body = put[2] as { content: { attributeValues: Record<string, unknown> } };
    expect(body.content.attributeValues).toEqual({
      origin: 'in',
      'food-allergen-statement-complete': true,
    });
  });

  it('shows the default-locale name behind a translated allergen', async () => {
    mount('fa');
    expect(await screen.findByRole('radiogroup', { name: 'Allergen: شیر / Milk' })).toBeTruthy();
    expect(screen.getByRole('radiogroup', { name: 'Allergen: Peanut' })).toBeTruthy();
  });

  it('keeps every field in the details card when the set has no allergen list', async () => {
    const plain = {
      ...product,
      form: {
        ...product.form,
        fields: product.form.fields.filter(
          (item) => item.code !== 'food-contains' && item.code !== 'food-may-contain',
        ),
      },
    };
    mocks.call.mockImplementation((method: string, path: string) =>
      Promise.resolve(
        path === `catalog/admin/platform-products/${ID}`
          ? { ok: true, status: 200, body: plain }
          : path.endsWith('/images')
            ? { ok: true, status: 200, body: { images: [] } }
            : { ok: false, failure: { status: 404, code: 'unknown' } },
      ),
    );
    mount();
    await screen.findByText('Allergen statement complete');
    expect(screen.queryByRole('heading', { name: 'Food facts' })).toBeNull();
  });
});
