// The "trial" profile of the AU scenario (owner request of 31 Dec 2026): version 1 with ten sample
// sellers in different parts of Brisbane, 266 products and 1004 offers, to show and try
// the platform. The products are in trial-products.mjs; their pictures come from TRIAL_PHOTO_DIR and
// are never in this repository.
//
// Every seller is a sample: a reserved mail domain, phone numbers kept for fiction and numbers that
// only have a valid ABN's form. The suburbs are real, the street is not. Nobody is certified, so no offer carries a certification tag.
import { pilotProfile } from './pilot.mjs';
import { abn } from './sellers.mjs';
import { TRIAL_ROWS } from './trial-products.mjs';

/** The packs the profile runs, in order; `handover` runs last and once. */
export const TRIAL_PACKS = [
  'admin',
  'catalog',
  'activities',
  'features',
  'sellers',
  'products',
  'category-pictures',
  'content',
  'handover',
];

/** The approved tree has no department for personal care; the trial's pictures need one. */
const OWN_CATEGORIES = [
  ['soups', 'pantry', 'Soups'],
  ['soup-mixes', 'soups', 'Soup mixes'],
  ['personal-care', null, 'Health and personal care'],
  ['skin-and-body', 'personal-care', 'Skin and body'],
  ['body-care', 'skin-and-body', 'Body and skin care'],
  ['deodorants', 'skin-and-body', 'Deodorants'],
  ['hand-care', 'skin-and-body', 'Hand hygiene'],
  ['hair-and-mouth', 'personal-care', 'Hair and mouth'],
  ['hair-care', 'hair-and-mouth', 'Hair care'],
  ['oral-care', 'hair-and-mouth', 'Oral care'],
].map(([slug, parent, name]) => ({ slug, parent, name, own: true }));

const EXTRA_ACTIVITIES = [
  { code: 'dairy-shop', name: 'Dairy and ice cream', departments: ['dairy', 'freezer'] },
  { code: 'greengrocer', name: 'Fruit and vegetables', departments: ['produce'] },
];

const GROCERY = [
  'pantry',
  'drinks',
  'dairy',
  'sweets-and-snacks',
  'produce',
  'personal-care',
  'bakery',
  'freezer',
];

/**
 * `lists`: the departments the store sells from. `skips`: the store leaves out every nth product, so
 * no two groceries carry the same range. `level`: its prices against the starter price, in percent.
 */
const seller = (n, key, storeName, activity, address, colour, about, range) => ({
  range,
  key,
  state: 'approved',
  activity,
  storeName,
  businessName: storeName,
  slug: key,
  owner: `${storeName} owner`,
  email: `owner@${key}.example`,
  phone: `07555002${String(n).padStart(2, '0')}`,
  abn: abn(`0000003${String(n).padStart(2, '0')}`),
  address: { state: 'QLD', ...address },
  stockName: `${address.suburb} store`,
  about,
  colour,
  minimum: null,
  certificate: null,
});

export const TRIAL_SELLERS = [
  seller(
    1,
    'moorooka-pantry',
    'Moorooka Pantry',
    'grocery',
    { line1: '10 Sample Street', suburb: 'Moorooka', postcode: '4105' },
    '#166534',
    'A neighbourhood grocery on the southside with rice, pulses, spices, tea and fresh food.',
    { lists: GROCERY, skips: 11, level: 100 },
  ),
  seller(
    2,
    'sunnybank-family-grocer',
    'Sunnybank Family Grocer',
    'grocery',
    { line1: '20 Sample Street', suburb: 'Sunnybank', postcode: '4109' },
    '#0f766e',
    'Weekly shopping for families: pantry, dairy, drinks, snacks and personal care.',
    { lists: GROCERY, skips: 9, level: 97 },
  ),
  seller(
    3,
    'northside-market-chermside',
    'Northside Market Chermside',
    'grocery',
    { line1: '30 Sample Street', suburb: 'Chermside', postcode: '4032' },
    '#1d4ed8',
    'Groceries for the northside, from tea and sweets to fruit and frozen desserts.',
    { lists: GROCERY, skips: 8, level: 104 },
  ),
  seller(
    4,
    'inala-value-foods',
    'Inala Value Foods',
    'grocery',
    { line1: '40 Sample Street', suburb: 'Inala', postcode: '4077' },
    '#b45309',
    'Everyday food and household shopping at low prices.',
    { lists: GROCERY, skips: 7, level: 93 },
  ),
  seller(
    5,
    'runcorn-quality-meats',
    'Runcorn Quality Meats',
    'butcher',
    { line1: '50 Sample Street', suburb: 'Runcorn', postcode: '4113' },
    '#991b1b',
    'A family butcher with beef, lamb, chicken and fresh fish every day.',
    { lists: ['meat', 'seafood'], skips: 0, level: 100 },
  ),
  seller(
    6,
    'zillmere-butchery',
    'Zillmere Butchery',
    'butcher',
    { line1: '60 Sample Street', suburb: 'Zillmere', postcode: '4034' },
    '#7f1d1d',
    'Northside butcher with meat cut to order and whole fish.',
    { lists: ['meat', 'seafood'], skips: 0, level: 105 },
  ),
  seller(
    7,
    'west-end-bakehouse',
    'West End Bakehouse',
    'bakery',
    { line1: '70 Sample Street', suburb: 'West End', postcode: '4101' },
    '#92400e',
    'Bread, pastries and cakes baked in West End each morning.',
    { lists: ['bakery'], skips: 0, level: 104 },
  ),
  seller(
    8,
    'paddington-cakes',
    'Paddington Cakes',
    'bakery',
    { line1: '80 Sample Street', suburb: 'Paddington', postcode: '4064' },
    '#be185d',
    'Cakes, cookies and sweet things for birthdays and afternoon tea.',
    { lists: ['bakery', 'sweets-and-snacks'], skips: 0, level: 108 },
  ),
  seller(
    9,
    'woolloongabba-dairy-ice-cream',
    'Woolloongabba Dairy and Ice Cream',
    'dairy-shop',
    { line1: '90 Sample Street', suburb: 'Woolloongabba', postcode: '4102' },
    '#0369a1',
    'Cheese, yoghurt, milk and house-made ice cream near the Gabba.',
    { lists: ['dairy', 'freezer'], skips: 0, level: 98 },
  ),
  seller(
    10,
    'rocklea-fresh-produce',
    'Rocklea Fresh Produce',
    'greengrocer',
    { line1: '100 Sample Street', suburb: 'Rocklea', postcode: '4106' },
    '#15803d',
    'Fruit and vegetables from the markets, picked for the season.',
    { lists: ['produce'], skips: 0, level: 92 },
  ),
];

const STORAGE = {
  pantry: 'pantry',
  drinks: 'pantry',
  dairy: 'chilled',
  'sweets-and-snacks': 'pantry',
  produce: 'chilled',
  'personal-care': null,
  meat: 'chilled',
  seafood: 'chilled',
  bakery: 'pantry',
  freezer: 'frozen',
};
const STORAGE_TEXT = {
  pantry: 'Store in a cool, dry place.',
  chilled: 'Keep refrigerated.',
  frozen: 'Keep frozen at minus 18 degrees or colder.',
};
/** GST-free: basic food. Snacks, sweet bakery goods, soft drinks, ice cream and care are taxable. */
const TAXABLE_DEPARTMENTS = new Set(['sweets-and-snacks', 'personal-care', 'freezer']);
const TAXABLE_CATEGORIES = new Set([
  'sodas',
  'dairy-drinks-and-doogh',
  'croissants',
  'savoury-pastries',
  'sweet-pastries',
  'cakes',
  'cookies-and-slices',
]);

const keyOf = (name) =>
  name
    .toLowerCase()
    .replaceAll("'", '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

function attributesOf(department, category, extra) {
  if (category === 'chicken-eggs') return { 'farming-system': 'barn', ...extra };
  if (department === 'dairy') return { 'milk-source': 'cow', ...extra };
  return extra;
}

const ROWS = Object.entries(TRIAL_ROWS).flatMap(([department, rows]) =>
  rows.map(([photo, name, category, brand, origin, price, short, extra = {}]) => {
    const storage = STORAGE[department];
    return {
      department,
      price,
      product: {
        key: keyOf(name),
        name,
        category,
        brand,
        origin,
        storage,
        short,
        text: storage === null ? `${short}.` : `${short}. ${STORAGE_TEXT[storage]}`,
        tax:
          TAXABLE_DEPARTMENTS.has(department) || TAXABLE_CATEGORIES.has(category)
            ? 'taxable'
            : 'gst_free',
        variants: null,
        variantAttribute: 'pack-size',
        image: null,
        photo,
        dangerousGoods: dangerOf(name),
        attributes: attributesOf(department, category, extra),
      },
    };
  }),
);

/** What a courier must know: a spray can, and the alcohol in hand sanitiser. */
function dangerOf(name) {
  if (name.includes('spray deodorant')) return 'aerosol';
  return name.startsWith('Hand sanitiser') ? 'flammable' : 'none';
}

/** A store's price: its level, a few cents up or down by product, rounded to ten cents. */
const priceOf = (price, level, index, sellerIndex) => {
  const wobble = ((index * 7 + sellerIndex * 5) % 9) - 4;
  return Math.max(50, Math.round((price * (level + wobble)) / 1000) * 10);
};

export function trialOffers(sellers = TRIAL_SELLERS) {
  return Object.fromEntries(
    sellers.map(({ key, range }, sellerIndex) => [
      key,
      ROWS.map((row, index) => ({ ...row, index }))
        .filter(
          ({ department, index }) =>
            range.lists.includes(department) &&
            (range.skips === 0 || (index + sellerIndex) % range.skips !== 0),
        )
        .map(({ product, price, index }) => ({
          product: product.key,
          price: priceOf(price, range.level, index, sellerIndex),
          stock: 10 + ((index * 13 + sellerIndex * 17) % 60),
        })),
    ]),
  );
}

const SLIDE = {
  title: 'Groceries from ten Brisbane stores',
  body: 'Butchers, bakers, greengrocers and grocery stores near you. Every price includes any GST.',
  ctaLabel: 'Shop the pantry',
  link: 'pantry',
  textTone: 'dark',
};

/** The picture of each department; a category below takes one of its own products. */
const DEPARTMENT_PHOTOS = {
  meat: '46cab3',
  seafood: '358f4f',
  dairy: '4788432',
  produce: 'IMG_3015',
  bakery: 'a4eba2',
  pantry: 'IMG_2994',
  drinks: 'IMG_3024',
  freezer: '0bda22',
  'sweets-and-snacks': 'IMG_2840',
  'personal-care': 'IMG_2894',
};

/**
 * Category -> picture for every category that has a product with one. The lowest categories choose
 * first, each the first picture no other category has, so that neighbours look different.
 */
export function categoryPhotos(categories) {
  const bySlug = new Map(categories.map((category) => [category.slug, category]));
  const found = new Map();
  for (const { product } of ROWS) {
    if (product.photo === null) continue;
    let level = bySlug.get(product.category);
    const path = [];
    for (; level !== undefined; level = bySlug.get(level.parent)) path.unshift(level.slug);
    path.forEach((slug, depth) => {
      if (!found.has(slug)) found.set(slug, { depth, photos: [] });
      found.get(slug).photos.push(product.photo);
    });
  }
  const chosen = { ...DEPARTMENT_PHOTOS };
  const taken = new Set(Object.values(chosen));
  for (const [slug, { photos }] of [...found].sort(([, a], [, b]) => b.depth - a.depth)) {
    if (slug in chosen) continue;
    chosen[slug] = photos.find((photo) => !taken.has(photo)) ?? photos[0];
    taken.add(chosen[slug]);
  }
  return chosen;
}

/** A department an activity of the pilot sells from as well: the two butchers also have fish. */
const MORE_DEPARTMENTS = { grocery: 'personal-care', butcher: 'seafood' };

/** The trial scenario: `scenario` gives the Market's facts and the company details. */
export function trialProfile(scenario, options) {
  const pilot = pilotProfile(scenario, options);
  const { catalog, content } = pilot;
  return {
    ...pilot,
    note: 'Trial set-up (scripts/ops-data, trial profile)',
    catalog: {
      ...catalog,
      categories: [...catalog.categories, ...OWN_CATEGORIES],
      links: [
        ...catalog.links,
        { category: 'personal-care', featureSet: 'household', filters: ['pack-size', 'volume'] },
      ],
    },
    activities: [
      ...pilot.activities.map((activity) =>
        activity.code in MORE_DEPARTMENTS
          ? {
              ...activity,
              departments: [...activity.departments, MORE_DEPARTMENTS[activity.code]],
            }
          : activity,
      ),
      ...EXTRA_ACTIVITIES,
    ],
    sellers: TRIAL_SELLERS,
    products: ROWS.map((row) => row.product),
    categoryPhotos: categoryPhotos([...catalog.categories, ...OWN_CATEGORIES]),
    offers: trialOffers(),
    content: {
      ...content,
      slider: { ...content.slider, slides: [SLIDE] },
      navigation: {
        ...content.navigation,
        departments: [...content.navigation.departments, 'personal-care'],
      },
    },
  };
}
