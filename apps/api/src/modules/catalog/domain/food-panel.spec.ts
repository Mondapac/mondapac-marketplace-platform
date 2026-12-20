import { foodPanelOf } from './food-panel';

// The buyer's Nutrition facts panel of one product (DA4): the label's rows, serving size and
// ingredients as stored; nothing when the product holds none of them.

describe('foodPanelOf', () => {
  it('reads the rows, the basis, the serving size and the ingredients', () => {
    expect(
      foodPanelOf({
        'food-nutrition-basis': 'per-100g',
        'food-energy': '790',
        'food-protein': '19.5',
        'food-sodium': '70',
        'food-serving-size': '150',
        'food-ingredients': 'Chicken (100%)',
        'food-contains': ['milk'],
      }),
    ).toEqual({
      basis: 'per-100g',
      servingSize: 150,
      nutrition: { energy: 790, protein: 19.5, sodium: 70 },
      ingredients: 'Chicken (100%)',
    });
  });

  it('is null when the product has no rows and no ingredients (allergens alone are no panel)', () => {
    expect(foodPanelOf({ 'food-contains': ['milk'], 'food-nutrition-basis': 'per-100g' })).toBe(
      null,
    );
    expect(foodPanelOf({})).toBe(null);
  });

  it('shows no rows without a basis (the column cannot be told), but keeps the ingredients', () => {
    expect(
      foodPanelOf({ 'food-energy': '790', 'food-serving-size': '150', 'food-ingredients': 'Oats' }),
    ).toEqual({ basis: null, servingSize: null, nutrition: {}, ingredients: 'Oats' });
    expect(foodPanelOf({ 'food-energy': '790' })).toBe(null);
  });

  it('drops a serving size that is not a positive decimal text', () => {
    for (const serving of ['0', '-5', 'abc', 150, '1e3']) {
      expect(
        foodPanelOf({
          'food-nutrition-basis': 'per-100ml',
          'food-energy': '200',
          'food-serving-size': serving,
        })?.servingSize,
      ).toBe(null);
    }
  });

  it('reads a decimal serving size and drops a row that is not plain decimal text', () => {
    expect(
      foodPanelOf({
        'food-nutrition-basis': 'per-100g',
        'food-energy': '1e3',
        'food-protein': '.5',
        'food-sugars': '2.25',
        'food-serving-size': '150.5',
      }),
    ).toEqual({
      basis: 'per-100g',
      servingSize: 150.5,
      nutrition: { sugars: 2.25 },
      ingredients: null,
    });
  });
});
