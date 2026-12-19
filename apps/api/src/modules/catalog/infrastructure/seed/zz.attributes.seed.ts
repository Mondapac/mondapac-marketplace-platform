import type { SeededDefinition, SeededFamily } from '../../application/ports/attribute-seed';
import { foodFactsDefinitions } from './food-facts.seed';

/**
 * The fixture Market's own allergen list: it lists celery and mustard (as the EU does) and not
 * lupin, so a test that passes only for the Australian list is caught.
 */
export const ZZ_ALLERGENS: readonly string[] = ['peanut', 'milk', 'egg', 'celery', 'mustard'];

/**
 * The attributes of the fixture Market `ZZ` (catalog design 7.2): a different material attribute,
 * locale set and option list from any real Market, so the tests prove the model generic.
 */
export const ZZ_ATTRIBUTE_DEFINITIONS: readonly SeededDefinition[] = [
  {
    code: 'brand',
    dataType: 'text',
    localizable: false,
    material: false,
    isVariantOption: false,
    bounds: { maxLength: 80 },
    names: { ja: 'Brand', en: 'Marque' },
    options: [],
  },
  {
    code: 'colour',
    dataType: 'select',
    localizable: false,
    material: false,
    isVariantOption: true,
    bounds: {},
    names: { ja: 'Colour', en: 'Couleur' },
    options: [
      { code: 'red', labels: { ja: 'Red', en: 'Rouge' }, active: true, position: 0 },
      { code: 'green', labels: { ja: 'Green', en: 'Vert' }, active: true, position: 1 },
    ],
  },
  {
    code: 'grade',
    dataType: 'select',
    localizable: false,
    material: true,
    isVariantOption: false,
    bounds: {},
    names: { ja: 'Grade', en: 'Qualité' },
    options: [
      {
        code: 'standard',
        labels: { ja: 'Standard', en: 'Standard' },
        active: true,
        position: 0,
      },
      {
        code: 'premium',
        labels: { ja: 'Premium', en: 'Premium' },
        active: true,
        position: 1,
      },
    ],
  },
  {
    code: 'weight-grams',
    dataType: 'integer',
    localizable: false,
    material: false,
    isVariantOption: false,
    bounds: { min: 1, max: 100000 },
    names: { ja: 'Weight in grams', en: 'Poids en grammes' },
    options: [],
  },
  {
    code: 'country-of-origin',
    dataType: 'text',
    localizable: false,
    material: false,
    isVariantOption: false,
    bounds: { maxLength: 80 },
    names: { ja: 'Country of origin', en: "Pays d'origine" },
    options: [],
  },
  {
    code: 'manufacturer',
    dataType: 'text',
    localizable: false,
    material: true,
    isVariantOption: false,
    bounds: { maxLength: 120 },
    names: { ja: 'Manufacturer', en: 'Fabricant ou responsable' },
    options: [],
  },
  // Retired from every feature set (core group plan, phase 3): kept as a definition in this fixture
  // Market so the tests read values stored before the retirement, as live Markets hold them.
  {
    code: 'description',
    dataType: 'long-text',
    localizable: true,
    material: false,
    isVariantOption: false,
    bounds: { maxLength: 2000 },
    names: { ja: 'Description', en: 'Description' },
    options: [],
  },
  ...foodFactsDefinitions(ZZ_ALLERGENS, (english) => ({ ja: english, en: english })),
];

export const ZZ_ATTRIBUTE_FAMILIES: readonly SeededFamily[] = [
  {
    code: 'default',
    groups: [
      {
        groupCode: 'general',
        attributes: [{ code: 'brand', required: true, isVariantOption: false }],
      },
      {
        groupCode: 'details',
        attributes: [
          { code: 'colour', required: false, isVariantOption: true },
          { code: 'grade', required: false, isVariantOption: false },
          { code: 'weight-grams', required: false, isVariantOption: false },
        ],
      },
    ],
  },
];
