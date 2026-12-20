// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import messages from '../messages/en.json';
import {
  caloriesOf,
  foodOfOffer,
  offerFoodOf,
  perServing,
  productFoodOf,
  sampleProductFood,
  type ProductFoodRead,
} from '../src/product/food-facts.ts';
import type { FoodNames } from '../src/product/food-section.tsx';
import { ProductPage } from '../src/product/product-page.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';
import { loadProduct } from '../src/storefront/source.ts';

// The product page's Food and nutrition section (diet and allergen plan section 9, DA4): the
// checked answer of GET catalog/food-facts, the switch (nothing drawn while off), restrictive facts
// under review, permissive ones only after, the seller's kitchen per Offer, the fail-closed notice
// and the Nutrition facts dialog.

const NAMES: FoodNames = {
  allergens: { milk: 'Milk', egg: 'Egg', sesame: 'Sesame', peanut: 'Peanut' },
  diets: { vegetarian: 'Vegetarian', 'gluten-free': 'Gluten free' },
};

const facts = (over: Record<string, unknown> = {}) => ({
  recorded: true,
  reviewed: true,
  contains: ['milk'],
  mayContain: ['egg'],
  statementComplete: true,
  freeFrom: ['peanut', 'sesame'],
  diets: ['vegetarian', 'low-sugar'],
  ...over,
});

const PANEL = {
  basis: 'per-100g',
  servingSize: 150,
  nutrition: { energy: 790, protein: 19.5, fatTotal: 12, sodium: 70, sugars: 0.4 },
  ingredients: 'Chicken, milk powder.',
};

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('min-width: 1000px'),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

describe('productFoodOf', () => {
  it('is hidden while the switch is off', () => {
    expect(productFoodOf({ shown: false }, 'p', ['a'])).toEqual({ kind: 'hidden' });
  });

  it('reads the Offers (lower case keys) and the panel of this product only', () => {
    const read = productFoodOf(
      {
        shown: true,
        offers: [{ offerId: 'AB', productId: 'P', facts: facts() }],
        products: [
          { productId: 'other', panel: { ...PANEL, ingredients: 'Other' } },
          { productId: 'P', panel: PANEL },
        ],
      },
      'p',
      ['AB', 'missing'],
    );
    expect(read.kind).toBe('shown');
    if (read.kind !== 'shown') return;
    expect(foodOfOffer(read.food, 'ab')).toEqual(facts());
    expect(foodOfOffer(read.food, 'missing')).toEqual({ recorded: false });
    // Never asked (over the read's limit): unknown, not "not recorded".
    expect(foodOfOffer(read.food, 'never-asked')).toBe(null);
    expect(read.food.panel?.ingredients).toBe('Chicken, milk powder.');
  });

  it.each([
    ['not an object', null],
    ['no shown', {}],
    [
      'bad code',
      {
        shown: true,
        offers: [{ offerId: 'a', facts: facts({ contains: ['MILK!'] }) }],
        products: [],
      },
    ],
    [
      'bad number',
      {
        shown: true,
        offers: [],
        products: [{ productId: 'p', panel: { ...PANEL, nutrition: { energy: 'x' } } }],
      },
    ],
    [
      'repeated Offer',
      {
        shown: true,
        offers: [
          { offerId: 'a', facts: facts() },
          { offerId: 'A', facts: facts() },
        ],
        products: [],
      },
    ],
    [
      'missing serving size',
      {
        shown: true,
        offers: [],
        products: [
          { productId: 'p', panel: { basis: 'per-100g', nutrition: {}, ingredients: null } },
        ],
      },
    ],
    [
      'bad basis',
      {
        shown: true,
        offers: [],
        products: [{ productId: 'p', panel: { ...PANEL, basis: 'per-kg' } }],
      },
    ],
  ])('is unavailable (fail closed) for %s', (_name, body) => {
    expect(productFoodOf(body, 'p', ['a'])).toEqual({ kind: 'unavailable' });
  });

  it('never keeps permissive facts that are not reviewed, whatever the answer holds', () => {
    expect(offerFoodOf(facts({ reviewed: false }))).toEqual({
      recorded: true,
      reviewed: false,
      contains: ['milk'],
      mayContain: ['egg'],
      statementComplete: false,
      freeFrom: [],
      diets: [],
    });
  });

  it('cleans the ingredients: control characters out, cut at 2,000 characters whole', () => {
    const long = `Oats\u0007\u200b ${'😀'.repeat(2100)}`;
    const read = productFoodOf(
      {
        shown: true,
        offers: [],
        products: [{ productId: 'p', panel: { ...PANEL, ingredients: long } }],
      },
      'p',
      [],
    );
    const text = read.kind === 'shown' ? read.food.panel!.ingredients! : '';
    expect(text.startsWith('Oats')).toBe(true);
    expect(text.includes('\u0007') || text.includes('\u200b')).toBe(false);
    expect(Array.from(text)).toHaveLength(2000);
    expect(text.endsWith('😀')).toBe(true);
  });

  it('reads a recorded: false Offer', () => {
    expect(offerFoodOf({ recorded: false })).toEqual({ recorded: false });
  });

  it('works out calories and per serving values', () => {
    expect(caloriesOf(790)).toBe(189);
    expect(perServing(19.5, 150)).toBeCloseTo(29.25);
    expect(perServing(19.5, null)).toBe(null);
  });
});

async function renderPage(food: ProductFoodRead, initialSellerId?: string) {
  const product = (await loadProduct('whole-chicken'))!;
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider>
        <ProductPage
          product={product}
          category={undefined}
          food={food}
          foodNames={NAMES}
          initialSellerId={initialSellerId}
        />
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const ALL_OFFERS = ['whole-chicken', 'whole-chicken:mt-gravatt', 'whole-chicken:logan-road'];
const shown = (
  offers: Record<string, unknown>,
  panel: unknown = PANEL,
  asked: readonly string[] = ALL_OFFERS,
): ProductFoodRead =>
  productFoodOf(
    {
      shown: true,
      offers: Object.entries(offers).map(([offerId, f]) => ({
        offerId,
        productId: 'whole-chicken',
        facts: f,
      })),
      products: panel === null ? [] : [{ productId: 'whole-chicken', panel }],
    },
    'whole-chicken',
    asked,
  );

describe('Food and nutrition section', () => {
  it('draws nothing while the switch is off', async () => {
    await renderPage({ kind: 'hidden' });
    expect(screen.queryByRole('heading', { name: 'Food and nutrition' })).toBeNull();
  });

  it('shows allergens, diet labels and the key nutrition of the Offer on show', async () => {
    await renderPage(shown({ 'whole-chicken': facts() }));
    const section = screen.getByRole('heading', { name: 'Food and nutrition' }).closest('section')!;
    const box = within(section);
    expect(box.getByText('Milk')).toBeTruthy();
    expect(box.getByText('Egg')).toBeTruthy();
    expect(box.getByText('No other major allergens, as declared by the seller.')).toBeTruthy();
    expect(box.getByText('Vegetarian')).toBeTruthy();
    expect(box.getByText('Low sugar')).toBeTruthy();
    expect(box.getByText('790 kJ')).toBeTruthy();
    expect(box.getByText('189 Cal')).toBeTruthy();
    expect(box.getByText(/Always check the label/)).toBeTruthy();
    expect(box.getByRole('link', { name: 'Edit food preferences' }).getAttribute('href')).toBe(
      '/account/food-preferences',
    );
  });

  it('under review shows "contains" and "may contain" but no diet label or complete statement', async () => {
    await renderPage(shown({ 'whole-chicken': facts({ reviewed: false }) }));
    const section = screen.getByRole('heading', { name: 'Food and nutrition' }).closest('section')!;
    const box = within(section);
    expect(box.getByText('Milk')).toBeTruthy();
    expect(box.getByText('Egg')).toBeTruthy();
    expect(box.queryByText('Vegetarian')).toBeNull();
    expect(box.queryByText(/as declared by the seller/)).toBeNull();
    expect(box.getByText(/Mondapac is checking these details/)).toBeTruthy();
  });

  it("follows the Offer on show: another seller's kitchen adds its may contain", async () => {
    const offers = {
      'whole-chicken': facts({ mayContain: [] }),
      'whole-chicken:logan-road': facts({ mayContain: ['sesame'] }),
    };
    await renderPage(shown(offers));
    const first = screen.getByRole('heading', { name: 'Food and nutrition' }).closest('section')!;
    expect(within(first).queryByText('Sesame')).toBeNull();
    cleanup();
    // The buyer came from Logan Road's store: its offer is on show, with its kitchen's sesame.
    await renderPage(shown(offers), 'logan-road');
    const second = screen.getByRole('heading', { name: 'Food and nutrition' }).closest('section')!;
    expect(within(second).getByText('Sesame')).toBeTruthy();
  });

  it('says "not recorded" for an Offer the answer leaves out', async () => {
    await renderPage(shown({}, null));
    expect(screen.getByText(/has not recorded allergen information/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Nutrition facts/ })).toBeNull();
  });

  it('says the facts are unknown, not "not recorded", for an Offer the read never asked', async () => {
    await renderPage(shown({}, PANEL, ['whole-chicken:mt-gravatt']));
    expect(screen.getByRole('status').textContent).toMatch(/can't be shown right now/);
    expect(screen.queryByText(/has not recorded allergen information/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Edit food preferences' })).toBeTruthy();
  });

  it('matches an Offer id in any case', async () => {
    await renderPage(shown({ 'WHOLE-CHICKEN': facts() }));
    expect(screen.getByText('Milk')).toBeTruthy();
  });

  it('asks the buyer to check the label when the facts cannot be read', async () => {
    await renderPage({ kind: 'unavailable' });
    expect(screen.getByRole('status').textContent).toMatch(/can't be shown right now/);
  });

  it('opens the Nutrition facts dialog with per serving and per 100 g, and closes with Escape', async () => {
    await renderPage(shown({ 'whole-chicken': facts() }));
    fireEvent.click(screen.getByRole('button', { name: /Nutrition facts/ }));
    const dialog = screen.getByRole('dialog', { name: 'Nutrition facts' });
    const inside = within(dialog);
    expect(inside.getByText('Serving size')).toBeTruthy();
    expect(inside.getByText('150 g')).toBeTruthy();
    // Protein 19.5 g per 100 g is 29.3 g per 150 g serving.
    expect(inside.getByText('29.3 g')).toBeTruthy();
    expect(inside.getByText('19.5 g')).toBeTruthy();
    // Grams show one decimal place, as labels print them.
    expect(inside.getByText('12.0 g')).toBeTruthy();
    expect(inside.getByText('Chicken, milk powder.')).toBeTruthy();
    expect(document.activeElement?.textContent).toBe('Nutrition facts');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Nutrition facts/ }));
  });
});

describe('sample store', () => {
  it('shows food data on the sample chicken only', () => {
    expect(sampleProductFood('whole-chicken', ['whole-chicken']).kind).toBe('shown');
    expect(sampleProductFood('lamb', ['lamb'])).toEqual({ kind: 'hidden' });
  });
});

describe('pageOfferIds', () => {
  it('asks each Offer of every Variant once, at most 50', async () => {
    const { pageOfferIds } = await import('../src/product/food-facts-source.ts');
    const product = (await loadProduct('whole-chicken'))!;
    expect(pageOfferIds(product)).toEqual(ALL_OFFERS);
    const many = Array.from({ length: 60 }, (_, i) => ({ ...product.offers[0], id: `o${i}` }));
    const big = { ...product, offers: [many[0]!, ...many.slice(1)] as typeof product.offers };
    expect(pageOfferIds(big)).toHaveLength(50);
  });
});

describe('Food section details', () => {
  it('names the panel by its basis and drops "per serving" without a serving size', async () => {
    await renderPage(
      shown({ 'whole-chicken': facts() }, { ...PANEL, basis: 'per-100ml', servingSize: null }),
    );
    expect(
      screen.getByRole('button', { name: /Full panel per 100 mL, ingredients and source/ }),
    ).toBeTruthy();
  });

  it('shows may contain "None" in the dialog for a complete statement', async () => {
    await renderPage(shown({ 'whole-chicken': facts({ mayContain: [] }) }));
    fireEvent.click(screen.getByRole('button', { name: /Nutrition facts/ }));
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText('May contain:').parentElement?.textContent).toBe('May contain: None');
  });

  it('closes the sheet on a swipe down from the head, not on a drag in the body', async () => {
    await renderPage(shown({ 'whole-chicken': facts() }));
    fireEvent.click(screen.getByRole('button', { name: /Nutrition facts/ }));
    const body = document.querySelector('.fd-body')!;
    fireEvent.touchStart(body, { touches: [{ clientY: 100 }] });
    fireEvent.touchEnd(body, { changedTouches: [{ clientY: 300 }] });
    expect(screen.queryByRole('dialog')).not.toBeNull();
    const head = document.querySelector('.fd-top')!;
    fireEvent.touchStart(head, { touches: [{ clientY: 100 }] });
    fireEvent.touchEnd(head, { changedTouches: [{ clientY: 300 }] });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('peeks "can\'t be shown" under the closed title when the facts cannot be read', async () => {
    await renderPage({ kind: 'unavailable' });
    expect(document.querySelector('.acc-peek')?.textContent).toBe(
      "Allergen information can't be shown right now",
    );
  });

  it('is the closed disclosure the buy box "See details" link opens (#food details.acc)', async () => {
    await renderPage({ kind: 'unavailable' });
    expect(document.querySelector('#food details.acc')).not.toBeNull();
  });
});
