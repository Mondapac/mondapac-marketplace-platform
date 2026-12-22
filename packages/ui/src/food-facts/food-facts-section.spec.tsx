// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FOOD_FIELDS } from './food-facts-codes.ts';
import { FoodFactsSection, type FoodFactsField } from './food-facts-section.tsx';
import {
  markOf,
  marked,
  noneOfThese,
  servingsPerPackage,
  type FoodValues,
} from './food-facts-logic.ts';

const words = (en: string) => ({ en });
const option = (code: string, en: string) => ({ code, labels: words(en) });
const ALLERGENS = [option('peanut', 'Peanut'), option('milk', 'Milk'), option('egg', 'Egg')];
const plain = (code: string, dataType: string, en: string): FoodFactsField => ({
  code,
  dataType,
  required: false,
  names: words(en),
  options: [],
});

const FIELDS: FoodFactsField[] = [
  {
    ...plain(FOOD_FIELDS.diet, 'multi-select', 'Diet'),
    options: [option('vegetarian', 'Vegetarian'), option('gluten-free', 'Gluten-free')],
  },
  { ...plain(FOOD_FIELDS.contains, 'multi-select', 'Contains'), options: ALLERGENS },
  { ...plain(FOOD_FIELDS.mayContain, 'multi-select', 'May contain'), options: ALLERGENS },
  plain(FOOD_FIELDS.statementComplete, 'boolean', 'Allergen statement complete'),
  plain(FOOD_FIELDS.ingredients, 'long-text', 'Ingredients'),
  {
    ...plain(FOOD_FIELDS.basis, 'select', 'Nutrition basis'),
    options: [option('per-100g', 'Per 100 g'), option('per-100ml', 'Per 100 mL')],
  },
  plain('food-energy', 'decimal', 'Energy (kJ per 100 g or 100 mL)'),
  plain('food-sugars', 'decimal', 'Sugars (g per 100 g or 100 mL)'),
  plain(FOOD_FIELDS.servingSize, 'decimal', 'Serving size'),
];

function Harness({
  initial = {},
  issues = [],
  fields = FIELDS,
  onValues,
}: {
  readonly fields?: readonly FoodFactsField[];
  readonly initial?: FoodValues;
  readonly issues?: readonly { path: string; code: string }[];
  readonly onValues?: (values: FoodValues) => void;
}) {
  const [values, setValues] = useState<FoodValues>(initial);
  return (
    <FoodFactsSection
      fields={fields}
      values={values}
      defaultLocale="en"
      issues={issues}
      netQuantity={{ amount: '500', unit: 'g' }}
      onChange={(changes) => {
        const next = { ...values };
        for (const change of changes) next[change.code] = change.value;
        setValues(next);
        onValues?.(next);
      }}
    />
  );
}

const row = (name: string) => screen.getByRole('radiogroup', { name: `Allergen: ${name}` });

afterEach(cleanup);

describe('food facts logic', () => {
  it('moves an allergen between the lists, never into both', () => {
    const values: FoodValues = { [FOOD_FIELDS.contains]: ['milk'] };
    const changes = marked(values, 'milk', 'may-contain');
    expect(changes).toEqual([
      { code: FOOD_FIELDS.contains, value: undefined },
      { code: FOOD_FIELDS.mayContain, value: ['milk'] },
    ]);
  });

  it('reads an absent allergen as not recorded until the statement is complete', () => {
    expect(markOf({}, 'egg', new Set())).toBe('');
    expect(markOf({ [FOOD_FIELDS.statementComplete]: true }, 'egg', new Set())).toBe('none');
    expect(markOf({}, 'egg', new Set(['egg']))).toBe('none');
  });

  it('"None of these" empties both lists and completes the statement', () => {
    expect(noneOfThese()).toEqual([
      { code: FOOD_FIELDS.contains, value: undefined },
      { code: FOOD_FIELDS.mayContain, value: undefined },
      { code: FOOD_FIELDS.statementComplete, value: true },
    ]);
  });

  it('works out servings per package only for a unit of the basis dimension', () => {
    const values: FoodValues = { [FOOD_FIELDS.basis]: 'per-100g', [FOOD_FIELDS.servingSize]: '30' };
    expect(servingsPerPackage(values, { amount: '1', unit: 'kg' })).toBe(33.3);
    expect(servingsPerPackage(values, { amount: '500', unit: 'ml' })).toBeNull();
    expect(servingsPerPackage(values, { amount: '6', unit: 'each' })).toBeNull();
    expect(servingsPerPackage({ ...values, [FOOD_FIELDS.servingSize]: '0' }, null)).toBeNull();
    const liquid: FoodValues = {
      [FOOD_FIELDS.basis]: 'per-100ml',
      [FOOD_FIELDS.servingSize]: '250',
    };
    expect(servingsPerPackage(liquid, { amount: '1.5', unit: 'l' })).toBe(6);
    expect(servingsPerPackage(liquid, { amount: '500', unit: 'g' })).toBeNull();
  });
});

describe('FoodFactsSection', () => {
  it('marks an allergen with one tap and counts the marks', () => {
    let last: FoodValues = {};
    render(<Harness onValues={(values) => (last = values)} />);
    expect(screen.getByText('0 of 3 marked')).toBeTruthy();
    fireEvent.click(within(row('Milk')).getByRole('radio', { name: 'Contains' }));
    expect(last[FOOD_FIELDS.contains]).toEqual(['milk']);
    fireEvent.click(within(row('Milk')).getByRole('radio', { name: 'May contain' }));
    expect(last[FOOD_FIELDS.contains]).toBeUndefined();
    expect(last[FOOD_FIELDS.mayContain]).toEqual(['milk']);
    expect(screen.getByText('1 of 3 marked')).toBeTruthy();
  });

  it('"None of these" marks every allergen None and turns the statement on', () => {
    let last: FoodValues = {};
    render(
      <Harness
        initial={{ [FOOD_FIELDS.contains]: ['peanut'] }}
        onValues={(values) => (last = values)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'None of these' }));
    expect(last[FOOD_FIELDS.contains]).toBeUndefined();
    expect(last[FOOD_FIELDS.statementComplete]).toBe(true);
    expect(
      within(row('Peanut')).getByRole('radio', { name: 'None' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(
      screen
        .getByRole('switch', { name: 'Allergen statement complete' })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('offers to complete the statement once every allergen is marked', () => {
    let last: FoodValues = {};
    render(<Harness onValues={(values) => (last = values)} />);
    for (const name of ['Peanut', 'Milk', 'Egg']) {
      fireEvent.click(within(row(name)).getByRole('radio', { name: 'None' }));
    }
    expect(last[FOOD_FIELDS.statementComplete]).toBeUndefined();
    fireEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(last[FOOD_FIELDS.statementComplete]).toBe(true);
  });

  it('notes the legal-claim diets and saves the ticks as a list', () => {
    let last: FoodValues = {};
    render(<Harness onValues={(values) => (last = values)} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Gluten-free' }));
    expect(last[FOOD_FIELDS.diet]).toEqual(['gluten-free']);
    expect(screen.getByText('Checked against the label photo before buyers see it.')).toBeTruthy();
  });

  it('tells a submit refusal in words next to its part', () => {
    render(
      <Harness issues={[{ path: 'food-sugars', code: 'food-facts.sugars-over-carbohydrate' }]} />,
    );
    expect(screen.getByText('Sugars cannot be more than carbohydrate.')).toBeTruthy();
  });

  it('shows servings per package from the net quantity', () => {
    render(
      <Harness initial={{ [FOOD_FIELDS.basis]: 'per-100g', [FOOD_FIELDS.servingSize]: '25' }} />,
    );
    expect(screen.getByText('About 20 servings per package, from the net quantity.')).toBeTruthy();
  });

  it('turning the statement off removes it from the values', () => {
    let last: FoodValues = {};
    render(
      <Harness
        initial={{ [FOOD_FIELDS.statementComplete]: true }}
        onValues={(values) => (last = values)}
      />,
    );
    fireEvent.click(screen.getByRole('switch', { name: 'Allergen statement complete' }));
    expect(last[FOOD_FIELDS.statementComplete]).toBeUndefined();
  });

  it('warns that a None mark is kept only with a complete statement', () => {
    render(<Harness />);
    fireEvent.click(within(row('Egg')).getByRole('radio', { name: 'None' }));
    expect(screen.getByText(/None marks are saved only when/)).toBeTruthy();
  });

  it('lets the seller remove a stored allergen the Market no longer offers', () => {
    let last: FoodValues = {};
    render(
      <Harness
        initial={{ [FOOD_FIELDS.contains]: ['milk', 'celery'] }}
        onValues={(values) => (last = values)}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Remove celery' }));
    expect(last[FOOD_FIELDS.contains]).toEqual(['milk']);
  });

  it('shows serving size without a nutrition panel', () => {
    render(
      <Harness
        fields={FIELDS.filter(
          (item) =>
            item.code !== FOOD_FIELDS.basis &&
            !item.code.startsWith('food-energy') &&
            item.code !== 'food-sugars',
        )}
      />,
    );
    expect(screen.queryByText('Nutrition information')).toBeNull();
    expect(screen.getByLabelText(/Serving size/)).toBeTruthy();
  });

  it('marks what a label photo filled in and nothing else', () => {
    render(
      <FoodFactsSection
        fields={FIELDS}
        values={{ [FOOD_FIELDS.contains]: ['milk'], [FOOD_FIELDS.ingredients]: 'Milk' }}
        defaultLocale="en"
        onChange={() => undefined}
        fromLabel={{ allergens: ['milk'], fields: [FOOD_FIELDS.ingredients] }}
      />,
    );
    const rows = screen.getAllByRole('listitem');
    const marked = rows.filter((row) => within(row).queryByText('Read from label') !== null);
    expect(marked).toHaveLength(1);
    expect(within(marked[0]!).getByText('Milk')).toBeTruthy();
    expect(screen.getAllByText(/Read from the label photo/)).toHaveLength(1);
  });

  it('tells an allergen refusal on both lists once', () => {
    render(
      <Harness
        issues={[
          { path: FOOD_FIELDS.contains, code: 'food-facts.allergen-not-offered' },
          { path: FOOD_FIELDS.mayContain, code: 'food-facts.allergen-not-offered' },
        ]}
      />,
    );
    expect(screen.getAllByText(/is not on this Market’s list/)).toHaveLength(1);
  });
});
