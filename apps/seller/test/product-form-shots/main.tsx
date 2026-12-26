import { NextIntlClientProvider } from 'next-intl';
import { createRoot } from 'react-dom/client';
import messages from '../../messages/en.json';
import '../../app/globals.css';
import { blankProduct } from '../../src/catalog/blank-product.ts';
import { EditForm } from '../../src/catalog/edit-form.tsx';
import type { ProductOptions, ProductView } from '../../src/catalog/types.ts';

const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const names = (en: string) => ({ 'en-AU': en });
const field = (
  code: string,
  name: string,
  dataType: string,
  required: boolean,
  options: [string, string][] = [],
) => ({
  code,
  dataType,
  localizable: false,
  required,
  isVariantOption: false,
  bounds: {},
  names: names(name),
  options: options.map(([c, label]) => ({ code: c, labels: names(label) })),
});
const product: ProductView = {
  productId: id(1),
  productCode: 'MP-004127',
  typeCode: 'grocery',
  familyCode: 'pantry',
  variantModel: 'single',
  status: 'draft',
  pausedAt: null,
  variants: [{ variantId: id(21), state: 'proposed', variantCode: 'MP-004127-01' }],
  maxVariants: 100,
  sensitiveFields: [],
  lastChangedAt: '2026-11-05T01:00:00.000Z',
  createdAt: '2026-11-05T01:00:00.000Z',
  pendingSubmittedAt: null,
  form: {
    taxCategories: [
      { code: 'gst-free-food', labelKey: 'catalog.tax.gst-free-food' },
      { code: 'gst', labelKey: 'catalog.tax.gst' },
    ],
    units: [],
    fields: [
      field('origin', 'Country of origin', 'select', false, [
        ['in', 'India'],
        ['pk', 'Pakistan'],
      ]),
      field('grain', 'Grain length', 'select', true, [
        ['long', 'Long'],
        ['xl', 'Extra long'],
      ]),
    ],
    categories: [
      { categoryId: id(10), parentId: null, names: names('Pantry') },
      { categoryId: id(11), parentId: id(10), names: names('Rice') },
    ],
  },
  workingCopy: {
    content: {
      texts: {
        'en-AU': {
          name: 'Sella basmati rice',
          description: 'Extra-long grain rice, parboiled and aged for two years.',
        },
        ar: { name: 'أرز' },
      },
      categoryIds: [id(11)],
      taxCategoryCode: 'gst-free-food',
      storageTemperature: 'ambient',
      attributeValues: { origin: 'in' },
      // Net quantity of the one variant (core group phase 2).
      variants: [{ variantId: id(21), netQuantity: { amount: 1.5, unit: 'kg' } }],
    },
    lastSavedAt: '2026-11-05T01:00:00.000Z',
    baseRevisionId: null,
  },
  published: null,
  pending: null,
};
const pickerChoices = [
  {
    id: id(11),
    level: 4,
    name: 'Rice',
    path: ['Pantry', 'Rice'],
    general: false,
    status: 'active',
  },
];
const FOOD_ALLERGENS: [string, string][] = [
  ['peanut', 'Peanut'],
  ['milk', 'Milk'],
  ['sesame', 'Sesame'],
  ['soy', 'Soy'],
];
const foodFields = [
  field('food-diet', 'Diet', 'multi-select', false, [
    ['vegetarian', 'Vegetarian'],
    ['vegan', 'Vegan'],
    ['gluten-free', 'Gluten free'],
  ]),
  field('food-contains', 'Contains', 'multi-select', false, FOOD_ALLERGENS),
  field('food-may-contain', 'May contain', 'multi-select', false, FOOD_ALLERGENS),
  field('food-allergen-statement-complete', 'Allergen statement complete', 'boolean', false),
  field('food-ingredients', 'Ingredients', 'long-text', false),
];
// "Copy from another product…" (diet and allergen DA3): the seller's list and one product's read.
const ownProducts = {
  items: [
    { productId: id(1), productCode: 'MP-004127', name: 'Sella basmati rice', draftName: null },
    {
      productId: id(2),
      productCode: 'MP-004131',
      name: 'Sella basmati rice 5 kg',
      draftName: null,
    },
    {
      productId: id(3),
      productCode: 'MP-004140',
      name: 'Sella basmati rice 10 kg',
      draftName: null,
    },
  ],
  total: 3,
  page: 1,
  pageSize: 25,
  counts: { all: 3, drafts: 0, live: 3, inactive: 0, inReview: 0 },
};
const crackers = {
  workingCopy: null,
  pending: null,
  published: {
    content: {
      attributeValues: {
        'food-diet': ['vegetarian', 'vegan', 'gluten-free'],

        'food-may-contain': ['sesame'],
        'food-allergen-statement-complete': true,
        'food-ingredients':
          'Parboiled basmati rice (100%). Packed in a facility that also handles sesame.',
      },
    },
  },
};
const labelDraft = {
  contains: ['milk', 'sesame'],
  mayContain: ['peanut'],
  ingredients: 'Rice flour, whole milk powder, sesame seeds, salt.',
  basis: 'per-100g',
  nutrition: {
    energy: 1620,
    protein: 7.5,
    fatTotal: 9,
    fatSaturated: 3,
    carbohydrate: 62,
    sugars: 4,
    sodium: 310,
  },
  servingSize: 30,
  promptVersion: 'shots',
};
const foodAnswer = (url: string, method: string): unknown =>
  url.includes('food-facts/category-presets')
    ? {
        presets: (new URL(url, 'http://x').searchParams.get('categoryIds') ?? '')
          .split(',')
          .filter((value) => value !== '')
          .map((categoryId) => ({
            categoryId,
            sourceCategoryId: categoryId,
            contains: ['milk'],
            mayContain: ['soy'],
          })),
      }
    : url.includes('food-facts/label-read')
      ? method === 'POST'
        ? labelDraft
        : { available: true, reason: null, resetZone: 'Australia/Brisbane' }
      : url.includes('/food-verification')
        ? {
            factsHash: 'h1',
            verifiedAt: '2025-12-02T00:00:00Z',
            source: 'publish',
            dueAt: '2026-12-02T00:00:00Z',
            due: true,
          }
        : url.includes('catalog/seller/products?')
          ? ownProducts
          : url.includes(`catalog/seller/products/${id(2)}`)
            ? crackers
            : null;
window.fetch = (input, init) =>
  Promise.resolve(
    new Response(
      JSON.stringify(
        foodAnswer(
          String(input instanceof Request ? input.url : input),
          init?.method ?? (input instanceof Request ? input.method : 'GET'),
        ) ??
          (String(input instanceof Request ? input.url : input).includes('category-picker')
            ? { locale: 'en-AU', choices: pickerChoices }
            : { images: [] }),
      ),
      { status: 200 },
    ),
  );
const scenario = new URLSearchParams(location.search).get('s') ?? 'edit';
// The tax category follows the main category (tax PR 1.4): what the category gives, and the draft.
const taxed = (
  categoryTax: string | null,
  taxCategoryCode: string | undefined,
  live = false,
): ProductView => {
  const content = { ...product.workingCopy!.content, taxCategoryCode };
  return {
    ...product,
    form: {
      ...product.form,
      categories: product.form.categories.map((category) => ({
        ...category,
        taxCategoryCode: categoryTax,
      })),
    },
    workingCopy: { ...product.workingCopy!, content },
    ...(live
      ? {
          status: 'published',
          published: {
            revisionId: id(90),
            revisionNo: 1,
            submittedAt: '2026-11-04T01:00:00.000Z',
            authorKind: 'seller',
            sensitive: false,
            sensitiveReasons: [],
            content,
          },
        }
      : {}),
  };
};
const taxScenarios: Record<string, ProductView> = {
  'tax-category': taxed('gst-free-food', 'gst-free-food'),
  'tax-differs': taxed('gst-free-food', 'gst'),
  'tax-choose': taxed(null, undefined),
  'tax-published': taxed('gst', 'gst-free-food', true),
};
const shown: ProductView =
  taxScenarios[scenario] ??
  (scenario === 'paused'
    ? {
        ...product,
        status: 'published',
        pausedAt: '2026-11-01T01:00:00.000Z',
        published: {
          revisionId: id(90),
          revisionNo: 1,
          submittedAt: '2026-11-04T01:00:00.000Z',
          authorKind: 'seller',
          sensitive: false,
          sensitiveReasons: [],
          content: product.workingCopy?.content ?? {},
        },
      }
    : scenario === 'food'
      ? {
          ...product,
          familyCode: 'food',
          form: { ...product.form, fields: [...product.form.fields, ...foodFields] },
          workingCopy: {
            ...product.workingCopy!,
            content: {
              ...product.workingCopy!.content,
              attributeValues: { origin: 'in', 'food-contains': ['peanut'] },
            },
          },
        }
      : product);
const addOptions: ProductOptions = {
  productTypes: ['grocery', 'dry-goods', 'frozen'],
  conditions: ['new', 'used'],
  taxCategories: [
    { code: 'gst-free-food', labelKey: 'catalog.tax.gst-free-food' },
    { code: 'gst', labelKey: 'catalog.tax.gst' },
  ],
  categories: product.form.categories,
  locales: { default: 'en-AU', supported: ['en-AU', 'ar'] },
  sellerCanCreateProduct: true,
};
const adding = scenario === 'add';
createRoot(document.getElementById('root')!).render(
  <NextIntlClientProvider locale="en-AU" messages={messages}>
    <main className="mx-auto max-w-7xl p-4 md:p-6">
      <EditForm
        product={adding ? blankProduct(addOptions) : shown}
        photos={[]}
        locales={['en-AU', 'ar']}
        defaultLocale="en-AU"
        marketName="Australia"
        csrfToken="tok"
        {...(adding ? { add: { options: addOptions } } : {})}
      />
    </main>
  </NextIntlClientProvider>,
);
