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

// A food product (diet and allergen plan, DA3): the locked Food facts group has its own card.
const words = (en: string) => ({ en });
const opt = (code: string, en: string) => ({ code, labels: words(en) });
const ALLERGENS = [
  ['peanut', 'Peanut'],
  ['almond', 'Almond'],
  ['cashew', 'Cashew'],
  ['milk', 'Milk'],
  ['egg', 'Egg'],
  ['sesame', 'Sesame'],
  ['soy', 'Soy'],
  ['fish', 'Fish'],
  ['crustacean', 'Crustacean'],
  ['wheat', 'Wheat'],
  ['gluten', 'Gluten'],
  ['lupin', 'Lupin'],
].map(([code, en]) => opt(code!, en!));
const foodField = (
  code: string,
  dataType: string,
  en: string,
  options = [] as ReturnType<typeof opt>[],
) => ({
  code,
  dataType,
  localizable: false,
  required: false,
  isVariantOption: false,
  bounds: dataType === 'decimal' ? { min: 0, max: 4000 } : {},
  names: words(en),
  options,
});
const per = 'per 100 g or 100 mL';
const foodFields = [
  foodField('food-diet', 'multi-select', 'Diet (declared by the seller)', [
    opt('vegetarian', 'Vegetarian'),
    opt('no-animal-ingredients', 'No animal ingredients'),
    opt('gluten-free', 'Gluten-free'),
    opt('lactose-free', 'Lactose-free'),
  ]),
  foodField('food-contains', 'multi-select', 'Contains', ALLERGENS),
  foodField('food-may-contain', 'multi-select', 'May contain', ALLERGENS),
  foodField('food-allergen-statement-complete', 'boolean', 'Allergen statement complete'),
  foodField('food-ingredients', 'long-text', 'Ingredients (as printed on the pack)'),
  foodField('food-nutrition-basis', 'select', 'Nutrition basis', [
    opt('per-100g', 'Per 100 g'),
    opt('per-100ml', 'Per 100 mL'),
  ]),
  foodField('food-energy', 'decimal', `Energy (kJ ${per})`),
  foodField('food-protein', 'decimal', `Protein (g ${per})`),
  foodField('food-fat-total', 'decimal', `Fat, total (g ${per})`),
  foodField('food-fat-saturated', 'decimal', `Fat, saturated (g ${per})`),
  foodField('food-carbohydrate', 'decimal', `Carbohydrate (g ${per})`),
  foodField('food-sugars', 'decimal', `Sugars (g ${per})`),
  foodField('food-sodium', 'decimal', `Sodium (mg ${per})`),
  foodField('food-serving-size', 'decimal', 'Serving size (g or mL, as the basis)'),
  foodField(
    'food-shelf-life-days',
    'integer',
    'Shelf life (days, as stored at the temperature on the pack)',
  ),
];
const food: ProductView = {
  ...simple,
  form: { ...simple.form, fields: [...simple.form.fields, ...foodFields] },
  workingCopy: {
    ...simple.workingCopy!,
    content: {
      ...simple.workingCopy!.content,
      attributeValues: {
        ...((simple.workingCopy!.content as { attributeValues?: object }).attributeValues ?? {}),
        'food-diet': ['vegetarian'],
        'food-contains': ['milk', 'wheat', 'gluten'],
        'food-may-contain': ['peanut', 'sesame'],
        'food-ingredients': 'Wheat flour, butter (milk), sugar, eggs, salt.',
        'food-nutrition-basis': 'per-100g',
        'food-energy': '1950',
        'food-sugars': '22.5',
        'food-serving-size': '30',
      },
    },
  },
};
// The tax category follows the main category (tax PR 1.4): what the category gives, and the draft.
const taxed = (categoryTax: string | null, content: object, read = base): ProductView => ({
  ...read,
  form: {
    ...read.form,
    categories: categories.map((category) => ({ ...category, taxCategoryCode: categoryTax })),
  },
  workingCopy: {
    content: { ...filled, ...content },
    lastSavedAt: '2026-11-06T01:00:00.000Z',
    baseRevisionId: null,
  },
});
const scenarios: Record<string, ProductView> = {
  'tax-category': taxed('gst-free-food', {}),
  'tax-differs': taxed('gst-free-food', { taxCategoryCode: 'gst' }),
  'tax-error': taxed('gst-free-food', { taxCategoryCode: 'gst' }),
  'tax-long': taxed('reduced-rate-for-prepared-food-sold-cold-for-later', {
    taxCategoryCode: 'gst',
    taxReason: 'Sold ready to eat, not as basic food for cooking at home. '.repeat(9).slice(0, 499),
  }),
  'tax-choose': taxed(null, { taxCategoryCode: undefined }),
  'tax-published': taxed('gst', {}, live),
  food,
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
