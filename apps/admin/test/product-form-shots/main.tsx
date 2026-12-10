import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { ProductAdd } from '../../src/catalog/product-form/add-form.tsx';
import { ProductEdit } from '../../src/catalog/product-form/edit-form.tsx';
import type { ProductView } from '../../src/catalog/product-form/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const PRODUCT = id(1);
const names = (en: string) => ({ en });
const field = (
  code: string,
  name: string,
  dataType: string,
  required: boolean,
  options: [string, string][] = [],
  isVariantOption = false,
) => ({
  code,
  dataType,
  localizable: false,
  required,
  isVariantOption,
  bounds: {},
  names: names(name),
  options: options.map(([c, label]) => ({ code: c, labels: names(label) })),
});
const fields = [
  field('brand', 'Brand', 'select', false, [
    ['tilda', 'Tilda'],
    ['laila', 'Laila'],
  ]),
  field('origin', 'Country of origin', 'select', false, [
    ['in', 'India'],
    ['pk', 'Pakistan'],
  ]),
  field('grain', 'Grain length', 'select', true, [
    ['long', 'Long'],
    ['xl', 'Extra long'],
  ]),
  field('variety', 'Variety', 'text', false),
  field(
    'size',
    'Size',
    'select',
    true,
    [
      ['1kg', '1 kg'],
      ['5kg', '5 kg'],
    ],
    true,
  ),
];
const categories = [
  { categoryId: id(10), parentId: null, names: names('Pantry') },
  { categoryId: id(11), parentId: id(10), names: names('Rice and grains') },
  { categoryId: id(12), parentId: id(11), names: names('Rice') },
  { categoryId: id(13), parentId: id(12), names: names('Basmati rice') },
];
const base: ProductView = {
  productId: PRODUCT,
  productCode: 'MP-004127',
  typeCode: 'grocery',
  familyCode: 'pantry',
  variantModel: 'options',
  status: 'draft',
  pausedAt: null,
  offers: { sellerCount: 0, offerCount: 0 },
  variants: [],
  maxVariants: 100,
  lastChangedAt: '2026-11-05T01:00:00.000Z',
  createdAt: '2026-11-05T01:00:00.000Z',
  form: {
    taxCategories: [
      { code: 'gst-free-food', labelKey: 'catalog.tax.gst-free-food' },
      { code: 'gst', labelKey: 'catalog.tax.gst' },
    ],
    fields,
    categories,
  },
  locales: { default: 'en', supported: ['en'] },
  workingCopy: null,
  published: null,
};
const description =
  'Tilda Sella basmati is an extra-long grain rice, parboiled and aged for two years.\nThe grains stay firm and separate after cooking. Good for biryani and pilaf.';
const filled = {
  texts: { en: { name: 'Sella basmati rice', description } },
  categoryIds: [id(13)],
  taxCategoryCode: 'gst-free-food',
  attributeValues: { brand: 'tilda', origin: 'in', grain: 'xl', variety: 'Sella (parboiled)' },
  variants: [
    { variantId: id(21), optionValues: { size: '1kg' } },
    { variantId: id(22), optionValues: { size: '5kg' } },
  ],
};
const live: ProductView = {
  ...base,
  status: 'published',
  offers: { sellerCount: 3, offerCount: 7 },
  variants: [
    { variantId: id(21), state: 'published' },
    { variantId: id(22), state: 'published' },
  ],
  workingCopy: {
    content: filled,
    lastSavedAt: '2026-11-06T01:00:00.000Z',
    baseRevisionId: id(30),
  },
  published: {
    revisionId: id(30),
    revisionNo: 1,
    submittedAt: '2026-11-03T01:00:00.000Z',
    content: {},
  },
};
const gallery = [41, 42, 43].map((n) => ({
  imageId: id(n),
  width: 800,
  height: 800,
  createdAt: '2026-11-04T01:00:00.000Z',
}));
const withFields: ProductView = {
  ...live,
  workingCopy: {
    content: {
      ...filled,
      variantAxes: ['size'],
      imageIds: gallery.map((g) => g.imageId),
      variants: [
        {
          variantId: id(21),
          optionValues: { size: '1kg' },
          gtin: '4006381333931',
          shippingWeightGrams: 1050,
          shippingLengthMm: 200,
          shippingWidthMm: 120,
          shippingHeightMm: 60,
          netQuantity: { amount: 1, unit: 'kg' },
          imageIds: [id(41), id(42)],
        },
        {
          variantId: id(22),
          optionValues: { size: '5kg' },
          gtin: '12345',
          netQuantity: { amount: 5, unit: '' },
        },
      ],
    },
    lastSavedAt: '2026-11-06T01:00:00.000Z',
    baseRevisionId: id(30),
  },
};
// A product without variants: its one variant's net quantity has a card of its own (core group
// phase 2).
const simple: ProductView = {
  ...live,
  variantModel: 'single',
  variants: [{ variantId: id(21), state: 'published' }],
  form: { ...base.form, fields: fields.filter((f) => !f.isVariantOption) },
  workingCopy: {
    content: {
      ...filled,
      storageTemperature: 'ambient',
      dangerousGoods: 'none',
      variants: [{ variantId: id(21), netQuantity: { amount: 1.5, unit: 'kg' } }],
    },
    lastSavedAt: '2026-11-06T01:00:00.000Z',
    baseRevisionId: id(30),
  },
};
const scenarios: Record<string, ProductView> = {
  variants: withFields,
  simple,
  add: base,
  published: live,
  inactive: { ...live, pausedAt: '2026-10-31T01:00:00.000Z' },
  dialog: live,
  sellers: live,
};

window.fetch = ((input: string, init?: RequestInit) => {
  const path = input.replace(/^\/api\//, '').split('?')[0]!;
  let body: unknown;
  if (path === 'catalog/admin/platform-products/options') {
    body = {
      productTypes: ['grocery', 'configurable-grocery'],
      locales: { default: 'en', supported: ['en'] },
      taxCategories: [
        { code: 'gst-free-food', labelKey: 'catalog.tax.gst-free-food' },
        { code: 'gst', labelKey: 'catalog.tax.gst' },
      ],
      categories,
    };
  } else if (path === 'catalog/admin/platform-products/category-picker') {
    body = {
      locale: 'en',
      choices: [
        {
          id: id(13),
          level: 4,
          name: 'Basmati rice',
          path: ['Pantry', 'Rice and grains', 'Rice', 'Basmati rice'],
          general: false,
          status: 'active',
        },
      ],
    };
  } else if (path === `catalog/admin/platform-products/${PRODUCT}` && init?.method === 'GET') {
    body = scenarios[scenario];
  } else if (path.endsWith(`/${PRODUCT}/images`)) {
    body = { images: scenario === 'variants' ? gallery : [] };
  } else {
    body = {
      variantIds: [],
      refusedFields: [],
      items: [],
      images: [],
      certificates: [],
      topics: [],
      nextAfterId: null,
    };
  }
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
}) as typeof fetch;

const scenario = new URLSearchParams(location.search).get('s') ?? 'add';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      {scenario === 'new' ? (
        <ProductAdd
          csrfToken="tok"
          marketName="Australia"
          timeZone="Australia/Brisbane"
          canReadTags
          permissionKeys={['certification.product-certificate.view']}
        />
      ) : (
        <ProductEdit
          productId={PRODUCT}
          csrfToken="tok"
          marketName="Australia"
          timeZone="Australia/Brisbane"
          canPause
          canReadTags
        />
      )}
    </main>
  </NextIntlClientProvider>,
);
