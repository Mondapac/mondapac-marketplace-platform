// The "pilot" profile of the AU scenario: the database the first launch starts from (owner request
// of 22 Dec 2026). One admin, one active seller (AFG hypermarket, activity Grocery) with 50 products,
// the approved category tree with its attributes, feature sets and filters, the company details and a
// plain home page. No buyers, orders, reviews, promotions, blog posts, languages or sample sellers.
//
// The tree, the attributes and the feature sets are NOT listed here: the worker's catalog seed jobs
// create them from config/catalog-seed/AU.json, as they would on a hosted database, and the loader
// only waits for them. This file adds what no seed creates: which department uses which feature
// set and filters, and the business activities.
//
// The admin's email is personal data and this repository is public, so it is never written here:
// the loader reads it from PILOT_ADMIN_EMAIL, which scripts\pilot-local.bat asks for.
//
// STARTER VALUES: the seller's owner, phone, ABN and street address, and every price, stock level,
// brand, origin and milk source below, are placeholders in a valid form. The seller replaces them
// with the real ones before the first real sale (scripts/ops-data/PILOT.md).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ROOT } from '../../guard.mjs';
import { pilotAdminEmail } from '../../pilot-email.mjs';
import { abn } from './sellers.mjs';

const SEED = JSON.parse(readFileSync(resolve(ROOT, 'config/catalog-seed/AU.json'), 'utf8'));

/** The seeded tree in the loader's shape: slug, parent and English name, parents first. */
const CATEGORIES = SEED.categories.map((row) => ({
  slug: row.slug,
  parent: row.parentSlug,
  name: row.names.find((name) => name.locale === 'en').name,
}));

/**
 * The feature set and buyer filters of each department or group. A category takes its nearest
 * linked ancestor's set and filters, so a department link covers its groups unless one has its own.
 */
const FOOD_FILTERS = ['storage', 'pack-size'];
const LINKS = [
  ['meat', 'meat', ['species', 'cut', 'preparation', 'bone', 'storage', 'pack-size']],
  [
    'seafood',
    'seafood',
    ['wild-or-farmed', 'seafood-preparation', 'previously-frozen', 'storage', 'pack-size'],
  ],
  ['dairy', 'dairy', ['milk-source', 'fat-content', 'rennet-type', 'pack-size', 'volume']],
  ['eggs', 'eggs', ['farming-system', 'egg-size', 'eggs-per-pack']],
  ['deli-and-chilled', 'food-general', FOOD_FILTERS],
  ['produce', 'produce', ['sold-unit', 'grade', 'pack-size']],
  ['prepared-produce', 'food-general', FOOD_FILTERS],
  ['bakery', 'bakery', ['baked-daily', 'pack-size', 'storage']],
  ['pantry', 'food-general', ['pack-size', 'volume']],
  ['drinks', 'food-general', ['volume', 'pack-size', 'storage']],
  ['freezer', 'food-general', ['pack-size', 'volume']],
  ['sweets-and-snacks', 'food-general', ['pack-size']],
  ['household', 'household', ['pack-size', 'volume']],
].map(([category, featureSet, filters]) => ({ category, featureSet, filters }));

/** The starter business activities, by department slug; null reaches every department. */
const ACTIVITIES = [
  { code: 'butcher', name: 'Butcher', departments: ['meat'] },
  { code: 'fishmonger', name: 'Fishmonger', departments: ['seafood'] },
  { code: 'bakery', name: 'Bakery', departments: ['bakery', 'sweets-and-snacks'] },
  {
    code: 'grocery',
    name: 'Grocery',
    departments: [
      'dairy',
      'produce',
      'bakery',
      'pantry',
      'drinks',
      'freezer',
      'sweets-and-snacks',
      'household',
    ],
  },
  { code: 'general-store', name: 'General store', departments: null },
];

const SELLER = {
  key: 'afg',
  state: 'approved',
  activity: 'grocery',
  storeName: 'AFG hypermarket',
  businessName: 'AFG hypermarket',
  slug: 'afg-hypermarket',
  // Placeholders (see the note at the top): a reserved mail domain, a number kept for fiction and a
  // number that only has a valid ABN's form.
  owner: 'AFG hypermarket owner',
  email: 'owner@afg-hypermarket.example',
  phone: '0755500100',
  abn: abn('000000200'),
  address: { line1: '1 Queen Street', suburb: 'Brisbane City', state: 'QLD', postcode: '4000' },
  stockName: 'AFG hypermarket store',
  about:
    'Everyday groceries in Brisbane: rice, pulses, oils, spices, dairy, fresh fruit and vegetables, bread, drinks, frozen food and household basics.',
  colour: '#166534',
  minimum: null,
  certificate: null,
};

const STORAGE_TEXT = {
  pantry: 'Store in a cool, dry place.',
  chilled: 'Keep refrigerated at 0 to 4 degrees.',
  frozen: 'Keep frozen at minus 18 degrees or colder.',
};

/** More fields of a product: `tax` (else GST free), `sizes`, `axis`, `attributes`. */
const p = (key, name, category, origin, storage, short, price, stock, more = {}) => ({
  key,
  price,
  stock,
  product: {
    key,
    name,
    category,
    brand: 'AFG hypermarket',
    origin,
    storage,
    short,
    text: storage === null ? `${short}.` : `${short}. ${STORAGE_TEXT[storage]}`,
    tax: more.tax ?? 'gst_free',
    variants: more.sizes ?? null,
    variantAttribute: more.axis ?? 'pack-size',
    // No sample pictures: until the seller adds a photo, the site shows the department's drawing.
    image: null,
    attributes: more.attributes ?? {},
  },
});
const gst = { tax: 'taxable' };
const from = (source) => ({ attributes: { 'milk-source': source } });
const HALF_AND_ONE = [
  ['g500', '500 g'],
  ['kg1', '1 kg'],
];

const ROWS = [
  // Pantry
  p(
    'basmati-rice',
    'Basmati rice',
    'basmati-rice',
    'India',
    'pantry',
    'Long-grain aged basmati rice',
    [690, 2890],
    [60, 30],
    {
      sizes: [
        ['kg1', '1 kg'],
        ['kg5', '5 kg'],
      ],
    },
  ),
  p(
    'sella-rice',
    'Sella basmati rice, 5 kg',
    'sella-rice',
    'India',
    'pantry',
    'Parboiled long-grain rice that stays separate when cooked',
    2990,
    30,
  ),
  p(
    'jasmine-rice',
    'Jasmine rice, 5 kg',
    'jasmine-rice',
    'Thailand',
    'pantry',
    'Fragrant long-grain jasmine rice',
    1890,
    30,
  ),
  p(
    'couscous',
    'Couscous, 500 g',
    'couscous-and-grains',
    'Morocco',
    'pantry',
    'Medium couscous, ready in five minutes',
    490,
    40,
  ),
  p(
    'red-lentils',
    'Red split lentils',
    'lentils',
    'Australia',
    'pantry',
    'Quick-cooking red lentils for soup and dal',
    [390, 690],
    [60, 40],
    { sizes: HALF_AND_ONE },
  ),
  p(
    'dried-chickpeas',
    'Dried chickpeas',
    'chickpeas',
    'Australia',
    'pantry',
    'Large dried chickpeas, soak overnight',
    [390, 690],
    [60, 40],
    { sizes: HALF_AND_ONE },
  ),
  p(
    'kidney-beans',
    'Dried red kidney beans, 1 kg',
    'dried-beans',
    'Australia',
    'pantry',
    'Red kidney beans for stews and salads',
    690,
    40,
  ),
  p(
    'split-peas',
    'Yellow split peas, 1 kg',
    'split-peas',
    'Australia',
    'pantry',
    'Yellow split peas for stews and soups',
    590,
    40,
  ),
  p('spaghetti', 'Spaghetti, 500 g', 'pasta', 'Italy', 'pantry', 'Durum wheat spaghetti', 290, 80),
  p(
    'plain-flour',
    'Plain flour, 2 kg',
    'flour-and-semolina',
    'Australia',
    'pantry',
    'All-purpose wheat flour',
    450,
    50,
  ),
  p(
    'white-sugar',
    'White sugar, 1 kg',
    'sugar-and-sweeteners',
    'Australia',
    'pantry',
    'Fine white cane sugar',
    250,
    60,
  ),
  p(
    'sunflower-oil',
    'Sunflower oil, 4 L',
    'oils',
    'Turkey',
    'pantry',
    'Light sunflower oil for frying and baking',
    1990,
    25,
  ),
  p(
    'olive-oil',
    'Extra virgin olive oil',
    'olive-oil',
    'Australia',
    'pantry',
    'Cold-pressed extra virgin olive oil',
    [1290, 2290],
    [30, 20],
    {
      axis: 'volume',
      sizes: [
        ['ml500', '500 mL'],
        ['l1', '1 L'],
      ],
    },
  ),
  p(
    'ground-cumin',
    'Ground cumin, 100 g',
    'single-spices',
    'India',
    'pantry',
    'Freshly milled cumin seed',
    390,
    50,
  ),
  p(
    'ground-turmeric',
    'Ground turmeric, 100 g',
    'single-spices',
    'India',
    'pantry',
    'Bright yellow ground turmeric',
    350,
    50,
  ),
  p(
    'saffron',
    'Saffron threads, 1 g',
    'saffron-threads-and-powder',
    'Iran',
    'pantry',
    'Whole red saffron threads',
    990,
    20,
  ),
  p(
    'tomato-paste',
    'Tomato paste, 700 g',
    'tomato-paste',
    'Turkey',
    'pantry',
    'Thick tomato paste in a glass jar',
    550,
    40,
  ),
  p(
    'pomegranate-molasses',
    'Pomegranate molasses, 500 mL',
    'sauces-and-condiments',
    'Lebanon',
    'pantry',
    'Tangy pomegranate syrup for stews and salads',
    690,
    25,
  ),
  p(
    'green-olives',
    'Green olives, 700 g',
    'pickles-and-olives',
    'Greece',
    'pantry',
    'Whole green olives in brine',
    790,
    30,
  ),
  p(
    'canned-tomatoes',
    'Chopped tomatoes, 400 g can',
    'canned-tomatoes',
    'Italy',
    'pantry',
    'Chopped tomatoes in tomato juice',
    160,
    120,
  ),
  p(
    'coconut-milk',
    'Coconut milk, 400 mL can',
    'coconut-milk',
    'Thailand',
    'pantry',
    'Creamy coconut milk for curries',
    220,
    80,
  ),
  p(
    'honey',
    'Honey, 500 g',
    'honey',
    'Australia',
    'pantry',
    'Mild Australian honey in a squeeze jar',
    990,
    30,
  ),
  p(
    'tahini',
    'Tahini, 500 g',
    'tahini-and-halva',
    'Lebanon',
    'pantry',
    'Smooth sesame paste',
    890,
    30,
  ),
  p('almonds', 'Raw almonds, 500 g', 'nuts', 'Australia', 'pantry', 'Whole raw almonds', 1090, 30),
  p(
    'medjool-dates',
    'Medjool dates, 1 kg',
    'dates',
    'Jordan',
    'pantry',
    'Large soft Medjool dates',
    1690,
    25,
  ),
  // Dairy, eggs and fridge
  p(
    'full-cream-milk',
    'Full cream milk, 2 L',
    'fresh-milk',
    'Australia',
    'chilled',
    'Fresh full cream cow milk',
    390,
    40,
    from('cow'),
  ),
  p(
    'plain-yoghurt',
    'Plain yoghurt, 1 kg',
    'plain-yoghurt',
    'Australia',
    'chilled',
    'Thick plain yoghurt from cow milk',
    650,
    30,
    from('cow'),
  ),
  p(
    'labneh',
    'Labneh, 500 g',
    'labneh',
    'Australia',
    'chilled',
    'Strained yoghurt to spread or dip',
    790,
    20,
    from('cow'),
  ),
  p(
    'fetta',
    'Fetta in brine, 500 g',
    'white-cheese',
    'Greece',
    'chilled',
    'Firm white cheese in brine',
    990,
    20,
    from('sheep'),
  ),
  p(
    'butter',
    'Unsalted butter, 250 g',
    'butter',
    'Australia',
    'chilled',
    'Unsalted butter for cooking and baking',
    550,
    40,
    from('cow'),
  ),
  p(
    'eggs',
    'Large eggs',
    'chicken-eggs',
    'Australia',
    'chilled',
    'Large barn laid eggs',
    [690, 1590],
    [40, 20],
    {
      axis: 'eggs-per-pack',
      sizes: [
        ['eggs12', '12 eggs'],
        ['eggs30', '30 eggs'],
      ],
      attributes: { 'farming-system': 'barn' },
    },
  ),
  p(
    'hummus',
    'Hummus, 400 g',
    'dips-and-spreads',
    'Australia',
    'chilled',
    'Chickpea and tahini dip',
    590,
    25,
  ),
  // Fruit and vegetables
  p(
    'bananas',
    'Bananas, 1 kg',
    'tropical-fruit',
    'Australia',
    'pantry',
    'Sweet Cavendish bananas',
    390,
    60,
  ),
  p(
    'red-apples',
    'Red apples, 1 kg',
    'apples-and-pears',
    'Australia',
    'pantry',
    'Crisp red eating apples',
    490,
    50,
  ),
  p(
    'oranges',
    'Navel oranges, 1 kg',
    'citrus',
    'Australia',
    'pantry',
    'Juicy seedless navel oranges',
    390,
    50,
  ),
  p(
    'brown-onions',
    'Brown onions, 1 kg',
    'onions-and-garlic',
    'Australia',
    'pantry',
    'All-purpose brown onions',
    290,
    60,
  ),
  p(
    'potatoes',
    'Washed potatoes, 2 kg',
    'root-vegetables',
    'Australia',
    'pantry',
    'Washed potatoes for boiling, baking and mash',
    590,
    40,
  ),
  p(
    'parsley',
    'Flat-leaf parsley, 1 bunch',
    'fresh-herbs',
    'Australia',
    'chilled',
    'A fresh bunch of flat-leaf parsley',
    290,
    30,
  ),
  // Bakery
  p(
    'lavash',
    'Lavash flatbread, 5 pack',
    'flatbread',
    'Australia',
    'pantry',
    'Thin soft flatbread for wraps',
    450,
    30,
  ),
  p(
    'turkish-bread',
    'Turkish bread loaf',
    'turkish-and-pide',
    'Australia',
    'pantry',
    'Soft Turkish loaf with sesame seeds',
    490,
    20,
  ),
  // Drinks
  p(
    'black-tea',
    'Loose black tea, 500 g',
    'tea',
    'Sri Lanka',
    'pantry',
    'Full-bodied loose-leaf Ceylon tea',
    1190,
    30,
  ),
  p(
    'sparkling-water',
    'Sparkling water, 1.25 L',
    'sparkling-water',
    'Australia',
    'pantry',
    'Carbonated water',
    190,
    80,
    gst,
  ),
  p(
    'mango-nectar',
    'Mango nectar, 1 L',
    'nectars',
    'Egypt',
    'pantry',
    'Mango fruit drink',
    390,
    40,
    gst,
  ),
  // Freezer
  p(
    'frozen-peas',
    'Frozen peas, 1 kg',
    'frozen-vegetables',
    'Australia',
    'frozen',
    'Garden peas frozen after picking',
    450,
    40,
  ),
  p(
    'filo-pastry',
    'Filo pastry, 375 g',
    'frozen-pastry-and-bread',
    'Australia',
    'frozen',
    'Paper-thin pastry sheets for baking',
    490,
    30,
  ),
  // Snacks and sweets
  p(
    'turkish-delight',
    'Rose Turkish delight, 500 g',
    'nougat-and-turkish-delight',
    'Turkey',
    'pantry',
    'Soft rose-flavoured sweets dusted with sugar',
    990,
    25,
    gst,
  ),
  p(
    'potato-chips',
    'Salted potato chips, 170 g',
    'chips',
    'Australia',
    'pantry',
    'Thin salted potato chips',
    390,
    50,
    gst,
  ),
  // Household
  p(
    'dish-liquid',
    'Dishwashing liquid, 1 L',
    'dishwashing',
    'Australia',
    null,
    'Lemon-scented dishwashing liquid',
    490,
    40,
    gst,
  ),
  p(
    'laundry-powder',
    'Laundry powder, 2 kg',
    'laundry',
    'Australia',
    null,
    'Laundry powder for front and top loaders',
    1290,
    30,
    gst,
  ),
  p(
    'paper-towels',
    'Paper towels, 6 pack',
    'paper-towels-and-tissues',
    'Australia',
    null,
    'Absorbent two-ply paper towels',
    790,
    40,
    gst,
  ),
];

const DEPARTMENTS = CATEGORIES.filter((row) => row.parent === null).map((row) => row.slug);

/** A plain home page, the menu of every department and nothing dated or promotional. */
const CONTENT = {
  // The slider the home page opens with (CMS › Sliders, Home top): one slide, never ending.
  slider: {
    name: 'Home top',
    slides: [
      {
        title: 'Everyday groceries from a Brisbane store',
        body: 'Pantry, fridge, fruit and vegetables in one cart. Every price includes any GST.',
        ctaLabel: 'Shop the pantry',
        link: 'pantry',
        textTone: 'dark',
      },
    ],
  },
  home: {
    categories: [{ module: 'category-circles', config: { title: 'Shop by category' } }],
    main: [
      { module: 'sellers-near-you', config: { title: 'Sellers near you', limit: 8 } },
      {
        module: 'product-shelf',
        config: { title: 'From our shelves', source: { kind: 'bestsellers' }, limit: 12 },
      },
    ],
    end: [
      {
        module: 'info-strip',
        config: {
          items: [
            { icon: 'tax', text: 'Every price includes any GST' },
            { icon: 'local', text: 'From local sellers' },
          ],
        },
      },
    ],
  },
  navigation: {
    // The site's usual links (apps/web DEFAULT_LEFT_MENU), so the admin starts from what buyers see.
    rail: [
      { label: 'Home', icon: 'home', target: { kind: 'system-page', key: 'home' } },
      { label: 'Offers', icon: 'tag', target: { kind: 'system-page', key: 'offers' } },
      { label: 'Sellers', icon: 'store', target: { kind: 'system-page', key: 'sellers' } },
      { label: 'Sell with us', icon: 'store', target: { kind: 'path', path: '/sell' } },
    ],
    departments: DEPARTMENTS,
  },
  search: {
    popular: [
      { category: 'pantry' },
      { category: 'dairy' },
      { category: 'produce' },
      { category: 'bakery' },
    ],
  },
  pages: [],
  blog: null,
};

/** The packs the profile runs, in order; `handover` runs last and once. */
export const PILOT_PACKS = ['admin', 'catalog', 'sellers', 'products', 'content', 'handover'];

/** The pilot scenario: `scenario` gives the Market's facts and the company details. */
export function pilotProfile(scenario, { adminEmail }) {
  const email = pilotAdminEmail(adminEmail);
  return {
    market: scenario.market,
    locale: scenario.locale,
    currency: scenario.currency,
    timeZone: scenario.timeZone,
    business: scenario.business,
    buyerRegion: scenario.buyerRegion,
    languages: [],
    admin: { email, displayName: 'Mondapac Admin' },
    // Approves the set-up as the second person, then is disabled by `handover`.
    reviewer: {
      email: 'setup-reviewer@mondapac.example',
      displayName: 'Set-up reviewer (disabled)',
    },
    note: 'First launch set-up (scripts/ops-data, pilot profile)',
    catalog: {
      fromSeed: true,
      categories: CATEGORIES,
      attributes: [],
      featureSets: [],
      links: LINKS,
      cultures: [],
    },
    activities: ACTIVITIES,
    sellers: [SELLER],
    products: ROWS.map((row) => row.product),
    offers: { afg: ROWS.map(({ key, price, stock }) => ({ product: key, price, stock })) },
    taggedDepartments: new Set(),
    held: null,
    content: CONTENT,
    // One admin cannot approve their own change, so with review on every catalogue, money, delivery
    // and people change would wait for ever. Turned back on when a second admin joins.
    reviewsOff: ['people', 'money', 'delivery', 'catalogue', 'certification'],
  };
}
