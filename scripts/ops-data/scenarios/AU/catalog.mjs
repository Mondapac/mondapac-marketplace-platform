// The catalog structure of the AU scenario, built through the admin API (the catalog seed jobs are
// switched off in this environment with CATALOG_SEED_JOBS_OFF): departments and categories,
// attributes, feature sets, the feature set and buyer filters of each department, and cultures.
// Codes and slugs are fixed, so a rerun finds what an earlier run made.

/**
 * The category tree, parents before children, in menu order: departments (level 1), categories
 * (level 2) and the product categories products sit on (level 3; the catalog places products on
 * level 3 or 4 only). Levels 1 and 2 and their codes follow the storefront's sample tree
 * (apps/web/src/storefront/sample-home.ts), so the live site shows the same menu, with fish, sweets,
 * drinks and household added.
 */
const CATEGORIES = [
  ['meat', null, 'Meat'],
  ['lamb', 'meat', 'Lamb'],
  ['lamb-roasts', 'lamb', 'Lamb roasts'],
  ['lamb-chops-and-cutlets', 'lamb', 'Lamb chops and cutlets'],
  ['diced-lamb', 'lamb', 'Diced lamb'],
  ['beef', 'meat', 'Beef'],
  ['beef-steaks', 'beef', 'Beef steaks'],
  ['beef-roasts-and-ribs', 'beef', 'Beef roasts and ribs'],
  ['goat', 'meat', 'Goat'],
  ['goat-pieces', 'goat', 'Goat pieces'],
  ['goat-roasts', 'goat', 'Goat roasts'],
  ['mince', 'meat', 'Mince'],
  ['lamb-mince', 'mince', 'Lamb mince'],
  ['beef-mince', 'mince', 'Beef mince'],
  ['sausages-and-burgers', 'meat', 'Sausages and burgers'],
  ['sausages', 'sausages-and-burgers', 'Sausages'],
  ['burgers-and-kofta', 'sausages-and-burgers', 'Burgers and kofta'],
  ['bbq', 'meat', 'BBQ'],
  ['bbq-packs', 'bbq', 'BBQ packs'],
  ['skewers', 'bbq', 'Skewers'],
  ['poultry', null, 'Poultry'],
  ['whole-chicken', 'poultry', 'Whole chicken'],
  ['whole-birds', 'whole-chicken', 'Whole birds'],
  ['chicken-pieces', 'poultry', 'Chicken pieces'],
  ['chicken-breast', 'chicken-pieces', 'Chicken breast'],
  ['chicken-thigh', 'chicken-pieces', 'Chicken thigh'],
  ['wings-and-drumsticks', 'chicken-pieces', 'Wings and drumsticks'],
  ['duck-and-turkey', 'poultry', 'Duck and turkey'],
  ['duck', 'duck-and-turkey', 'Duck'],
  ['turkey', 'duck-and-turkey', 'Turkey'],
  ['seafood', null, 'Fish and seafood'],
  ['fish', 'seafood', 'Fish'],
  ['fish-fillets', 'fish', 'Fish fillets'],
  ['prawns-and-shellfish', 'seafood', 'Prawns and shellfish'],
  ['prawns', 'prawns-and-shellfish', 'Prawns'],
  ['bakery', null, 'Bakery'],
  ['bread', 'bakery', 'Bread'],
  ['loaves', 'bread', 'Loaves'],
  ['turkish-and-pide', 'bread', 'Turkish and pide'],
  ['wraps-and-flatbread', 'bakery', 'Wraps and flatbread'],
  ['flatbread', 'wraps-and-flatbread', 'Flatbread'],
  ['wraps', 'wraps-and-flatbread', 'Wraps'],
  ['pastries', 'bakery', 'Pastries'],
  ['croissants', 'pastries', 'Croissants'],
  ['savoury-pastries', 'pastries', 'Savoury pastries'],
  ['cakes-and-slices', 'bakery', 'Cakes and slices'],
  ['cakes', 'cakes-and-slices', 'Cakes'],
  ['pantry', null, 'Pantry'],
  ['rice-and-grains', 'pantry', 'Rice and grains'],
  ['rice', 'rice-and-grains', 'Rice'],
  ['lentils-and-pulses', 'rice-and-grains', 'Lentils and pulses'],
  ['couscous-and-grains', 'rice-and-grains', 'Couscous and grains'],
  ['oils-and-vinegars', 'pantry', 'Oils and vinegars'],
  ['oils', 'oils-and-vinegars', 'Oils'],
  ['molasses-and-flower-waters', 'oils-and-vinegars', 'Molasses and flower waters'],
  ['honey-and-spreads', 'pantry', 'Honey and spreads'],
  ['honey', 'honey-and-spreads', 'Honey'],
  ['spreads-and-syrups', 'honey-and-spreads', 'Spreads and syrups'],
  ['pasta-and-noodles', 'pantry', 'Pasta and noodles'],
  ['pasta', 'pasta-and-noodles', 'Pasta'],
  ['noodles', 'pasta-and-noodles', 'Noodles'],
  ['canned-goods', 'pantry', 'Canned goods'],
  ['canned-beans', 'canned-goods', 'Canned beans'],
  ['canned-tomatoes', 'canned-goods', 'Canned tomatoes'],
  ['coconut-milk', 'canned-goods', 'Coconut milk'],
  ['nuts-and-dried-fruit', 'pantry', 'Nuts and dried fruit'],
  ['dates', 'nuts-and-dried-fruit', 'Dates'],
  ['nuts', 'nuts-and-dried-fruit', 'Nuts'],
  ['dried-fruit', 'nuts-and-dried-fruit', 'Dried fruit'],
  ['flour-and-baking', 'pantry', 'Flour and baking'],
  ['flour-and-semolina', 'flour-and-baking', 'Flour and semolina'],
  ['dairy', null, 'Dairy and eggs'],
  ['milk', 'dairy', 'Milk'],
  ['fresh-milk', 'milk', 'Fresh milk'],
  ['yoghurt', 'dairy', 'Yoghurt'],
  ['plain-yoghurt', 'yoghurt', 'Plain yoghurt'],
  ['labneh', 'yoghurt', 'Labneh'],
  ['cheese', 'dairy', 'Cheese'],
  ['hard-cheese', 'cheese', 'Hard cheese'],
  ['white-cheese', 'cheese', 'White cheese'],
  ['eggs', 'dairy', 'Eggs'],
  ['free-range-eggs', 'eggs', 'Free range eggs'],
  ['dips-and-hummus', 'dairy', 'Dips and hummus'],
  ['hummus', 'dips-and-hummus', 'Hummus'],
  ['other-dips', 'dips-and-hummus', 'Other dips'],
  ['produce', null, 'Fresh produce'],
  ['fruit', 'produce', 'Fruit'],
  ['everyday-fruit', 'fruit', 'Everyday fruit'],
  ['tropical-fruit', 'fruit', 'Tropical fruit'],
  ['fruit-boxes', 'fruit', 'Fruit boxes'],
  ['vegetables', 'produce', 'Vegetables'],
  ['everyday-vegetables', 'vegetables', 'Everyday vegetables'],
  ['salad-vegetables', 'vegetables', 'Salad vegetables'],
  ['herbs', 'produce', 'Herbs'],
  ['fresh-herbs', 'herbs', 'Fresh herbs'],
  ['salads', 'produce', 'Salads'],
  ['salad-leaves', 'salads', 'Salad leaves'],
  ['prepared-salads', 'salads', 'Prepared salads'],
  ['spices', null, 'Spices'],
  ['whole-spices', 'spices', 'Whole spices'],
  ['seeds-and-pods', 'whole-spices', 'Seeds and pods'],
  ['ground-spices', 'spices', 'Ground spices'],
  ['single-ground-spices', 'ground-spices', 'Single ground spices'],
  ['spice-blends', 'spices', 'Spice blends'],
  ['blends', 'spice-blends', 'Blends'],
  ['saffron', 'spices', 'Saffron'],
  ['saffron-threads', 'saffron', 'Saffron threads'],
  ['meals', null, 'Ready meals'],
  ['heat-and-eat', 'meals', 'Heat and eat'],
  ['rice-dishes', 'heat-and-eat', 'Rice dishes'],
  ['stews-and-tagines', 'heat-and-eat', 'Stews and tagines'],
  ['frozen-meals', 'meals', 'Frozen meals'],
  ['frozen-bakes', 'frozen-meals', 'Frozen bakes'],
  ['soups', 'meals', 'Soups'],
  ['fresh-soups', 'soups', 'Fresh soups'],
  ['sides', 'meals', 'Sides'],
  ['falafel-and-sides', 'sides', 'Falafel and sides'],
  ['sweets-and-snacks', null, 'Sweets and snacks'],
  ['middle-eastern-sweets', 'sweets-and-snacks', 'Middle Eastern sweets'],
  ['baklava', 'middle-eastern-sweets', 'Baklava'],
  ['maamoul-and-cookies', 'middle-eastern-sweets', 'Maamoul and cookies'],
  ['turkish-delight', 'middle-eastern-sweets', 'Turkish delight'],
  ['chocolate', 'sweets-and-snacks', 'Chocolate'],
  ['chocolate-blocks', 'chocolate', 'Chocolate blocks'],
  ['biscuits', 'sweets-and-snacks', 'Biscuits'],
  ['sweet-biscuits', 'biscuits', 'Sweet biscuits'],
  ['chips-and-crackers', 'sweets-and-snacks', 'Chips and crackers'],
  ['chips', 'chips-and-crackers', 'Chips'],
  ['drinks', null, 'Drinks'],
  ['tea-and-coffee', 'drinks', 'Tea and coffee'],
  ['tea', 'tea-and-coffee', 'Tea'],
  ['coffee', 'tea-and-coffee', 'Coffee'],
  ['juice', 'drinks', 'Juice'],
  ['fresh-juice', 'juice', 'Fresh juice'],
  ['nectars', 'juice', 'Nectars'],
  ['soft-drinks', 'drinks', 'Soft drinks'],
  ['yoghurt-drinks', 'soft-drinks', 'Yoghurt drinks'],
  ['water', 'drinks', 'Water'],
  ['sparkling-water', 'water', 'Sparkling water'],
  ['household', null, 'Household'],
  ['cleaning', 'household', 'Cleaning'],
  ['dishwashing', 'cleaning', 'Dishwashing'],
  ['kitchenware', 'household', 'Kitchenware'],
  ['glassware', 'kitchenware', 'Glassware'],
].map(([slug, parent, name]) => ({ slug, parent, name }));

/** Attribute definitions: created, then published. Options are in order. */
const ATTRIBUTES = [
  { code: 'brand', dataType: 'text', name: 'Brand', bounds: { maxLength: 80 } },
  {
    code: 'country-of-origin',
    dataType: 'text',
    name: 'Country of origin',
    bounds: { maxLength: 80 },
  },
  {
    code: 'manufacturer',
    dataType: 'text',
    name: 'Manufacturer or responsible party',
    bounds: { maxLength: 120 },
  },
  {
    code: 'pack-size',
    dataType: 'select',
    name: 'Pack size',
    isVariantOption: true,
    filter: true,
    options: [
      ['g250', '250 g'],
      ['g500', '500 g'],
      ['kg1', '1 kg'],
      ['kg2', '2 kg'],
      ['kg5', '5 kg'],
      ['pack4', '4 pack'],
      ['pack6', '6 pack'],
      ['pack12', '12 pack'],
    ],
  },
  {
    code: 'volume',
    dataType: 'select',
    name: 'Volume',
    isVariantOption: true,
    filter: true,
    options: [
      ['ml375', '375 ml'],
      ['ml600', '600 ml'],
      ['l1', '1 L'],
      ['l2', '2 L'],
    ],
  },
  {
    code: 'storage',
    dataType: 'select',
    name: 'Storage',
    filter: true,
    options: [
      ['pantry', 'Pantry'],
      ['chilled', 'Chilled'],
      ['frozen', 'Frozen'],
    ],
  },
  { code: 'ingredients', dataType: 'long-text', name: 'Ingredients', localizable: true },
  { code: 'flavour', dataType: 'text', name: 'Flavour', bounds: { maxLength: 60 } },
].map((attribute) => ({
  localizable: false,
  isVariantOption: false,
  filter: false,
  bounds: {},
  options: [],
  ...attribute,
}));

/**
 * Feature sets. The first group is Core (brand, country of origin and manufacturer), as the editor
 * requires.
 * Levels: required, recommended or optional.
 */
const CORE = {
  groupCode: 'core',
  name: 'Core',
  attributes: [
    ['brand', 'required'],
    ['country-of-origin', 'recommended'],
    ['manufacturer', 'optional'],
  ],
};
const FEATURE_SETS = [
  // The Market's default family (catalog.defaultFamily in config/markets): every product starts in
  // it, and creating a product is refused while it is missing (product.family-unavailable). The
  // attribute seed job would make it; that job is switched off here, so the admin makes it.
  {
    code: 'default',
    name: 'General',
    groups: [
      CORE,
      {
        groupCode: 'details',
        name: 'Details',
        attributes: [
          ['pack-size', 'optional'],
          ['volume', 'optional'],
          ['storage', 'recommended'],
          ['ingredients', 'optional'],
          ['flavour', 'optional'],
        ],
      },
    ],
  },
  {
    code: 'grocery',
    name: 'Grocery',
    groups: [
      CORE,
      {
        groupCode: 'details',
        name: 'Details',
        attributes: [
          ['pack-size', 'optional'],
          ['storage', 'recommended'],
          ['ingredients', 'optional'],
        ],
      },
    ],
  },
  {
    code: 'drinks',
    name: 'Drinks',
    groups: [
      CORE,
      {
        groupCode: 'details',
        name: 'Details',
        attributes: [
          ['volume', 'optional'],
          ['flavour', 'optional'],
          ['ingredients', 'optional'],
        ],
      },
    ],
  },
  {
    code: 'household',
    name: 'Household',
    // The details group held only the Description detail, retired in core group phase 3.
    groups: [CORE],
  },
];

/**
 * Each department's feature set and buyer filters; its categories inherit the set. A buyer filter
 * is a choice attribute (text attributes cannot be filters).
 */
const LINKS = [
  ['meat', 'grocery', ['pack-size', 'storage']],
  ['poultry', 'grocery', ['pack-size', 'storage']],
  ['seafood', 'grocery', ['pack-size', 'storage']],
  ['bakery', 'grocery', ['pack-size', 'storage']],
  ['pantry', 'grocery', ['pack-size', 'storage']],
  ['dairy', 'grocery', ['storage']],
  ['produce', 'grocery', ['pack-size']],
  ['spices', 'grocery', ['pack-size']],
  ['meals', 'grocery', ['storage']],
  ['sweets-and-snacks', 'grocery', ['pack-size']],
  ['drinks', 'drinks', ['volume']],
  ['household', 'household', []],
].map(([category, featureSet, filters]) => ({ category, featureSet, filters }));

/** Cultures (ADR-0047): a required certification type is one the certification seed creates. */
const CULTURES = [
  {
    code: 'muslim',
    displayOrder: 0,
    requiredCertificationType: 'halal',
    isDefault: true,
    name: 'Muslim community',
    description: 'Products and sellers for the Muslim community.',
  },
];

export const CATALOG = {
  categories: CATEGORIES,
  attributes: ATTRIBUTES,
  featureSets: FEATURE_SETS,
  links: LINKS,
  cultures: CULTURES,
};
