// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { offerFoodOf, type OfferFood, type ProductFoodRead } from '../src/product/food-facts.ts';
import { foodMatchOf, type OwnFoodPreferences } from '../src/product/food-match.ts';
import { FoodMatchLine } from '../src/product/food-match-line.tsx';
import type { FoodNames } from '../src/product/food-section.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';

// The buy box's personal match line (diet and allergen plan section 9, DA4): the Offer's facts
// against the buyer's own food preferences. A clash names what the seller recorded; "matches" needs
// reviewed, complete facts; anything else says it cannot tell. Nothing for guests, the sample store,
// a buyer without preferences or while the Market hides food data.

const TREE_NUTS = ['almond', 'cashew', 'walnut'];
const GROUPS = { 'tree-nuts': TREE_NUTS };

const facts = (over: Record<string, unknown> = {}): OfferFood =>
  offerFoodOf({
    recorded: true,
    reviewed: true,
    contains: ['milk'],
    mayContain: ['sesame'],
    statementComplete: true,
    freeFrom: ['peanut', 'egg', ...TREE_NUTS],
    diets: ['vegetarian', 'low-sugar'],
    ...over,
  })!;

const prefs = (
  allergens: OwnFoodPreferences['allergens'],
  diets: readonly string[] = [],
): OwnFoodPreferences => ({ allergens, diets });

describe('foodMatchOf', () => {
  it('says nothing without saved preferences', () => {
    expect(foodMatchOf(facts(), null, GROUPS)).toEqual({ kind: 'none' });
    expect(foodMatchOf(facts(), prefs([]), GROUPS)).toEqual({ kind: 'none' });
  });

  it('cannot tell when the facts are unknown, and says when none are recorded', () => {
    const p = prefs([{ code: 'milk', level: 'allergy' }]);
    expect(foodMatchOf(null, p, GROUPS)).toEqual({ kind: 'unknown' });
    expect(foodMatchOf({ recorded: false }, p, GROUPS)).toEqual({ kind: 'not-recorded' });
  });

  it('counts "may contain" only for an allergy, and puts allergies first', () => {
    expect(foodMatchOf(facts(), prefs([{ code: 'sesame', level: 'preference' }]), GROUPS)).toEqual({
      kind: 'unconfirmed',
    });
    expect(
      foodMatchOf(
        facts(),
        prefs([
          { code: 'milk', level: 'preference' },
          { code: 'sesame', level: 'allergy' },
        ]),
        GROUPS,
      ),
    ).toEqual({
      kind: 'clash',
      clashes: [
        { code: 'sesame', how: 'may-contain', level: 'allergy' },
        { code: 'milk', how: 'contains', level: 'preference' },
      ],
    });
  });

  it('shows clashes while the facts wait for review (restrictive facts show at once)', () => {
    const waiting = facts({ reviewed: false });
    expect(foodMatchOf(waiting, prefs([{ code: 'milk', level: 'allergy' }]), GROUPS)).toEqual({
      kind: 'clash',
      clashes: [{ code: 'milk', how: 'contains', level: 'allergy' }],
    });
    expect(foodMatchOf(waiting, prefs([{ code: 'peanut', level: 'allergy' }]), GROUPS)).toEqual({
      kind: 'checking',
    });
  });

  it('matches a group through its members, and names the member that clashes', () => {
    expect(foodMatchOf(facts(), prefs([{ code: 'tree-nuts', level: 'allergy' }]), GROUPS)).toEqual({
      kind: 'match',
      allergens: ['tree-nuts'],
      diets: [],
    });
    expect(
      foodMatchOf(
        facts({ mayContain: ['cashew'], freeFrom: ['peanut'] }),
        prefs([{ code: 'tree-nuts', level: 'allergy' }]),
        GROUPS,
      ),
    ).toEqual({
      kind: 'clash',
      clashes: [{ code: 'cashew', how: 'may-contain', level: 'allergy' }],
    });
    // One member not free: cannot confirm.
    expect(
      foodMatchOf(
        facts({ freeFrom: ['almond', 'cashew'] }),
        prefs([{ code: 'tree-nuts', level: 'preference' }]),
        GROUPS,
      ),
    ).toEqual({ kind: 'unconfirmed' });
  });

  it('cannot tell for a group when the Market list (its members) could not be read', () => {
    expect(foodMatchOf(facts(), prefs([{ code: 'tree-nuts', level: 'allergy' }]), {})).toEqual({
      kind: 'unknown',
    });
  });

  it('keeps one clash per allergen, at the stronger level', () => {
    expect(
      foodMatchOf(
        facts({ contains: ['almond'], mayContain: [] }),
        prefs([
          { code: 'almond', level: 'preference' },
          { code: 'tree-nuts', level: 'allergy' },
        ]),
        GROUPS,
      ),
    ).toEqual({ kind: 'clash', clashes: [{ code: 'almond', how: 'contains', level: 'allergy' }] });
  });

  it('matches only reviewed, complete facts with every diet', () => {
    const p = prefs([{ code: 'peanut', level: 'allergy' }], ['vegetarian']);
    expect(foodMatchOf(facts(), p, GROUPS)).toEqual({
      kind: 'match',
      allergens: ['peanut'],
      diets: ['vegetarian'],
    });
    expect(foodMatchOf(facts({ statementComplete: false }), p, GROUPS)).toEqual({
      kind: 'unconfirmed',
    });
    expect(foodMatchOf(facts({ diets: ['low-sugar'] }), p, GROUPS)).toEqual({
      kind: 'unconfirmed',
    });
    // Diets only: the allergen statement does not matter.
    expect(
      foodMatchOf(facts({ statementComplete: false }), prefs([], ['low-sugar']), GROUPS),
    ).toEqual({ kind: 'match', allergens: [], diets: ['low-sugar'] });
  });
});

const NAMES: FoodNames = {
  allergens: { milk: 'Milk', sesame: 'Sesame', peanut: 'Peanut', egg: 'Egg', cashew: 'Cashew' },
  diets: { vegetarian: 'Vegetarian' },
  groups: GROUPS,
};

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMock = vi.fn((url: string, init?: RequestInit) => {
  const path = url.replace(/^\/api\//, '');
  const { status, body } = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
});
const saved = (allergens: OwnFoodPreferences['allergens'], diets: string[] = []) => ({
  status: 200,
  body: {
    saved: true,
    consentVersion: 'food-preferences-1',
    consentedAt: '2026-12-19T10:00:00Z',
    updatedAt: '2026-12-19T11:00:00Z',
    allergens,
    diets,
  },
});

beforeEach(() => {
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
  };
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

const shown = (offer: OfferFood | undefined): ProductFoodRead => ({
  kind: 'shown',
  food: {
    offers: offer === undefined ? {} : { o1: offer },
    panel: null,
    asked: offer === undefined ? ['o2'] : ['o1'],
  },
});

function draw(read: ProductFoodRead, live = true, names: FoodNames | undefined = NAMES) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialLiveCart={null}>
        <div data-testid="box">
          <FoodMatchLine read={read} names={names} offerId="o1" />
        </div>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const preferenceReads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === '/api/customers/me/food-preferences');

describe('FoodMatchLine', () => {
  it('names the allergens that clash, allergies first, with a link to the details', async () => {
    answers['GET customers/me/food-preferences'] = saved([
      { code: 'milk', level: 'preference' },
      { code: 'sesame', level: 'allergy' },
    ]);
    draw(shown(facts()));
    await screen.findByText('May contain sesame, which you marked as an allergy.');
    expect(screen.getByText('Contains milk, which you avoid.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'See details' }).getAttribute('href')).toBe('#food');
  });

  it('says it matches, naming the preferences, a group by its name', async () => {
    answers['GET customers/me/food-preferences'] = saved(
      [
        { code: 'peanut', level: 'allergy' },
        { code: 'tree-nuts', level: 'allergy' },
      ],
      ['vegetarian', 'low-sugar'],
    );
    draw(shown(facts()));
    await screen.findByText(
      /Matches your food preferences: no peanut, no tree nuts, vegetarian, low sugar\./,
    );
  });

  it('says when nothing is recorded, when it waits for review and when it cannot confirm', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'peanut', level: 'allergy' }]);
    draw(shown({ recorded: false }));
    await screen.findByText('Allergen information not recorded. Check the label.');
    cleanup();
    draw(shown(facts({ reviewed: false })));
    await screen.findByText(/These details are being checked/);
    cleanup();
    draw(shown(facts({ statementComplete: false })));
    await screen.findByText("We can't confirm this suits your food preferences. Check the label.");
  });

  it('cannot tell when the facts or the preferences could not be read', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'peanut', level: 'allergy' }]);
    draw({ kind: 'unavailable' });
    await screen.findByText(/can't check this against your food preferences right now/);
    cleanup();
    // An Offer never asked about is unknown, never "not recorded".
    draw(shown(undefined));
    await screen.findByText(/can't check this against your food preferences right now/);
    cleanup();
    answers['GET customers/me/food-preferences'] = { status: 500, body: {} };
    draw(shown(facts()));
    await screen.findByText(/can't check this against your food preferences right now/);
  });

  it('shows nothing without saved preferences', async () => {
    answers['GET customers/me/food-preferences'] = {
      status: 200,
      body: { saved: false, consentVersion: 'food-preferences-1' },
    };
    draw(shown(facts()));
    await waitFor(() => expect(preferenceReads().length).toBe(1));
    expect(screen.getByTestId('box').textContent).toBe('');
  });

  it('reads nothing and shows nothing while food data is hidden, signed out or in the sample store', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'milk', level: 'allergy' }]);
    draw({ kind: 'hidden' }, true, undefined);
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('session'))).toBe(true),
    );
    expect(preferenceReads()).toHaveLength(0);
    expect(screen.getByTestId('box').textContent).toBe('');
    cleanup();
    fetchMock.mockClear();
    draw(shown(facts()), false);
    expect(preferenceReads()).toHaveLength(0);
    expect(screen.getByTestId('box').textContent).toBe('');
    cleanup();
    fetchMock.mockClear();
    answers['GET identity/customer/session'] = { status: 401, body: { code: 'session.missing' } };
    draw(shown(facts()));
    await waitFor(() =>
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('session'))).toBe(true),
    );
    expect(preferenceReads()).toHaveLength(0);
    expect(screen.getByTestId('box').textContent).toBe('');
  });
});
