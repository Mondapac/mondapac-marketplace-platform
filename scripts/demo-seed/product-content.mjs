// The working copy the demo seed saves for one sample product. It is a module of its own, without
// side effects, so apps/api/test/demo-seed.spec.ts can put every sample product through the
// catalog's own submit check: a catalog rule that the sample data no longer meets turns that test
// red instead of stopping the seed on someone's machine.

export const LOCALE = 'en';

/** Demo categories whose goods are kept cold (storage temperature, core group phase 1). */
const CHILLED_CATEGORIES = new Set([
  'chicken-breast-and-fillets',
  'diced-lamb',
  'beef-mince-and-burgers',
  'chicken-eggs',
]);

/** The attribute the options of a sample product's variants belong to. */
const VARIANT_ATTRIBUTE = 'pack-size';

/** `variantIds` follow the product's variants in order (a Simple product has one). */
export function productContent(product, categoryId, variantIds) {
  return {
    texts: {
      [LOCALE]: { name: product.name, shortDescription: product.short, description: product.text },
    },
    categoryIds: [categoryId],
    taxCategoryCode: product.tax,
    // Shipping and safety (core group phase 1): the storage temperature is required at submit.
    storageTemperature: CHILLED_CATEGORIES.has(product.category) ? 'chilled' : 'ambient',
    dangerousGoods: 'none',
    attributeValues: { brand: product.brand, 'country-of-origin': product.origin },
    // A feature set may offer more option attributes than the product varies on.
    ...(product.variants === undefined ? {} : { variantAxes: [VARIANT_ATTRIBUTE] }),
    variants:
      product.variants === undefined
        ? variantIds.map((variantId) => ({ variantId, labels: { [LOCALE]: product.name } }))
        : product.variants.map((variant, index) => ({
            variantId: variantIds[index],
            optionValues: { [VARIANT_ATTRIBUTE]: variant.option },
            labels: { [LOCALE]: variant.label },
          })),
  };
}
