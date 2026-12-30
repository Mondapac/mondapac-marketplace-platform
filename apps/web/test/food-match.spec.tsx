// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import { offerFoodOf, type OfferFood, type ProductFoodRead } from '../src/product/food-facts.ts';
import {
  foodMatchOf,
  type FoodMarketList,
  type OwnFoodPreferences,
} from '../src/product/food-match.ts';
import { FoodMatchLine } from '../src/product/food-match-line.tsx';
import type { FoodNames } from '../src/product/food-section.tsx';
import { StoreProvider } from '../src/shell/store-context.tsx';

// The buy box's personal match line (diet and allergen plan section 9, DA4): the Offer's facts
// against the buyer's own food preferences. A clash names what the seller recorded; "matches" needs
// reviewed, complete facts; anything else says it cannot tell. Nothing for guests, the sample store,
// a buyer without preferences or while the Market hides food data.

const TREE_NUTS = ['almond', 'cashew', 'walnut'];
const GROUPS = { 'tree-nuts': TREE_NUTS };
const ALLERGENS = ['milk', 'sesame', 'peanut', 'egg', ...TREE_NUTS];
const MARKET: FoodMarketList = {
  allergens: new Set(ALLERGENS),
  groups: new Map(Object.entries(GROUPS)),
};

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
    expect(foodMatchOf(facts(), null, MARKET)).toEqual({ kind: 'none' });
    expect(foodMatchOf(facts(), prefs([]), MARKET)).toEqual({ kind: 'none' });
  });

  it('cannot tell when the facts are unknown, and says when none are recorded', () => {
    const p = prefs([{ code: 'milk', level: 'allergy' }]);
    expect(foodMatchOf(null, p, MARKET)).toEqual({ kind: 'unknown' });
    expect(foodMatchOf({ recorded: false }, p, MARKET)).toEqual({ kind: 'not-recorded' });
  });

  it('counts "may contain" only for an allergy, and puts allergies first', () => {
    expect(foodMatchOf(facts(), prefs([{ code: 'sesame', level: 'preference' }]), MARKET)).toEqual({
      kind: 'unconfirmed',
    });
    expect(
      foodMatchOf(
        facts(),
        prefs([
          { code: 'milk', level: 'preference' },
          { code: 'sesame', level: 'allergy' },
        ]),
        MARKET,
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
    expect(foodMatchOf(waiting, prefs([{ code: 'milk', level: 'allergy' }]), MARKET)).toEqual({
      kind: 'clash',
      clashes: [{ code: 'milk', how: 'contains', level: 'allergy' }],
    });
    expect(foodMatchOf(waiting, prefs([{ code: 'peanut', level: 'allergy' }]), MARKET)).toEqual({
      kind: 'checking',
    });
  });

  it('matches a group through its members, and names the member that clashes', () => {
    expect(foodMatchOf(facts(), prefs([{ code: 'tree-nuts', level: 'allergy' }]), MARKET)).toEqual({
      kind: 'match',
      allergens: ['tree-nuts'],
      diets: [],
    });
    expect(
      foodMatchOf(
        facts({ mayContain: ['cashew'], freeFrom: ['peanut'] }),
        prefs([{ code: 'tree-nuts', level: 'allergy' }]),
        MARKET,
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
        MARKET,
      ),
    ).toEqual({ kind: 'unconfirmed' });
  });

  it('cannot tell for a group when the Market list (its members) could not be read', () => {
    expect(
      foodMatchOf(facts(), prefs([{ code: 'tree-nuts', level: 'allergy' }]), {
        allergens: new Set(ALLERGENS),
        groups: new Map(),
      }),
    ).toEqual({ kind: 'unknown' });
    // A code the Market's list does not name (another group, or the list unread): no claim.
    expect(
      foodMatchOf(facts(), prefs([{ code: 'shellfish-group', level: 'allergy' }]), MARKET),
    ).toEqual({ kind: 'unknown' });
    expect(
      foodMatchOf(facts(), prefs([{ code: 'constructor', level: 'allergy' }]), MARKET),
    ).toEqual({ kind: 'unknown' });
  });

  it('keeps one clash per allergen, at the stronger level', () => {
    expect(
      foodMatchOf(
        facts({ contains: ['almond'], mayContain: [] }),
        prefs([
          { code: 'almond', level: 'preference' },
          { code: 'tree-nuts', level: 'allergy' },
        ]),
        MARKET,
      ),
    ).toEqual({ kind: 'clash', clashes: [{ code: 'almond', how: 'contains', level: 'allergy' }] });
  });

  it('matches only reviewed, complete facts with every diet', () => {
    const p = prefs([{ code: 'peanut', level: 'allergy' }], ['vegetarian']);
    expect(foodMatchOf(facts(), p, MARKET)).toEqual({
      kind: 'match',
      allergens: ['peanut'],
      diets: ['vegetarian'],
    });
    expect(foodMatchOf(facts({ statementComplete: false }), p, MARKET)).toEqual({
      kind: 'unconfirmed',
    });
    expect(foodMatchOf(facts({ diets: ['low-sugar'] }), p, MARKET)).toEqual({
      kind: 'unconfirmed',
    });
    // Diets only: the allergen statement does not matter.
    expect(
      foodMatchOf(facts({ statementComplete: false }), prefs([], ['low-sugar']), MARKET),
    ).toEqual({ kind: 'match', allergens: [], diets: ['low-sugar'] });
  });

  it('names each preference once, at the stronger level', () => {
    expect(
      foodMatchOf(
        facts(),
        prefs(
          [
            { code: 'peanut', level: 'preference' },
            { code: 'peanut', level: 'allergy' },
          ],
          ['vegetarian', 'vegetarian'],
        ),
        MARKET,
      ),
    ).toEqual({ kind: 'match', allergens: ['peanut'], diets: ['vegetarian'] });
    expect(
      foodMatchOf(
        facts({ mayContain: ['peanut'] }),
        prefs([
          { code: 'peanut', level: 'allergy' },
          { code: 'peanut', level: 'preference' },
        ]),
        MARKET,
      ),
    ).toEqual({
      kind: 'clash',
      clashes: [{ code: 'peanut', how: 'may-contain', level: 'allergy' }],
    });
  });

  it('waits for review before a diets-only match', () => {
    expect(foodMatchOf(facts({ reviewed: false }), prefs([], ['low-sugar']), MARKET)).toEqual({
      kind: 'checking',
    });
  });

  it('still warns about a known clash when another preference is not in the Market list', () => {
    const p = prefs([
      { code: 'milk', level: 'allergy' },
      { code: 'shellfish-group', level: 'allergy' },
    ]);
    expect(foodMatchOf(facts(), p, MARKET)).toEqual({
      kind: 'clash',
      clashes: [{ code: 'milk', how: 'contains', level: 'allergy' }],
    });
    expect(foodMatchOf(facts({ contains: [] }), p, MARKET)).toEqual({ kind: 'unknown' });
  });

  it('never calls a code free that the answer also lists as maybe contained', () => {
    expect(
      foodMatchOf(
        {
          ...(facts() as Extract<OfferFood, { recorded: true }>),
          mayContain: ['peanut'],
          freeFrom: ['peanut'],
        },
        prefs([{ code: 'peanut', level: 'preference' }]),
        MARKET,
      ),
    ).toEqual({ kind: 'unconfirmed' });
  });
});

const NAMES: FoodNames = {
  allergens: {
    milk: 'Milk',
    sesame: 'Sesame',
    peanut: 'Peanut',
    egg: 'Egg',
    almond: 'Almond',
    cashew: 'Cashew',
    walnut: 'Walnut',
  },
  diets: { vegetarian: 'Vegetarian' },
  groups: GROUPS,
};

type Answer = { status: number; body?: unknown };
let answers: Record<string, Answer>;
const fetchMockDefault = (url: string, init?: RequestInit) => {
  const path = url.replace(/^\/api\//, '');
  const { status, body } = answers[`${init?.method ?? 'GET'} ${path}`] ?? { status: 404, body: {} };
  return Promise.resolve(
    new Response(JSON.stringify(body ?? {}), {
      status,
      headers: { 'content-type': 'application/json' },
    }),
  );
};
const fetchMock = vi.fn(fetchMockDefault);
const saved = (allergens: OwnFoodPreferences['allergens'], diets: string[] = []) => ({
  status: 200,
  body: {
    saved: true,
    // The older text covered this line: it goes on without a new OK.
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
  fetchMock.mockImplementation(fetchMockDefault);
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

function tree(read: ProductFoodRead, live: boolean, names: FoodNames | undefined, offerId: string) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialLiveCart={null}>
        <div data-testid="box">
          <FoodMatchLine read={read} names={names} offerId={offerId} />
        </div>
        <section id="food">
          <details className="acc" data-testid="food-section">
            <summary>Food and nutrition</summary>
          </details>
        </section>
      </StoreProvider>
    </NextIntlClientProvider>
  );
}

function draw(read: ProductFoodRead, live = true, names: FoodNames | undefined = NAMES) {
  return render(tree(read, live, names, 'o1'));
}

const preferenceReads = () =>
  fetchMock.mock.calls.filter(([url]) => String(url) === '/api/customers/me/food-preferences');

describe('FoodMatchLine', () => {
  it('takes the preferences the page has read, and can keep to the warning', () => {
    const line = (allergen: string) => (
      <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
        <StoreProvider live initialLiveCart={null}>
          <FoodMatchLine
            read={shown(facts())}
            names={NAMES}
            offerId="o1"
            preferences={prefs([{ code: allergen, level: 'allergy' }])}
            only="clash"
          />
        </StoreProvider>
      </NextIntlClientProvider>
    );
    const { container, rerender } = render(line('milk'));
    expect(container.querySelector('.fd-match.bad')).not.toBeNull();
    // It matches: said in the buy box, not where there is room for the warning only.
    rerender(line('peanut'));
    expect(container.querySelector('.fd-match')).toBeNull();
    expect(preferenceReads()).toHaveLength(0);
  });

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
      /Matches your food preferences: no peanut, no tree nuts, vegetarian, low sugar\. Check the label\./,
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

  it("uses the admin's warning texts in place of the site's, filling in the names", async () => {
    answers['GET customers/me/food-preferences'] = saved([
      { code: 'milk', level: 'preference' },
      { code: 'sesame', level: 'allergy' },
    ]);
    const texts = {
      'clash-allergy-may-contain': 'Warning: may have {names}.',
      'not-recorded': 'No allergen list yet.',
    };
    draw(shown(facts()), true, { ...NAMES, texts });
    await screen.findByText('Warning: may have sesame.');
    // A text the admin left empty keeps the site's own.
    expect(screen.getByText('Contains milk, which you avoid.')).toBeTruthy();
    cleanup();
    draw(shown({ recorded: false }), true, { ...NAMES, texts });
    await screen.findByText('No allergen list yet.');
  });

  it("uses the admin's match, checking, can't-confirm and can't-check texts", async () => {
    const texts = {
      match: 'Fine for you ({names}).',
      checking: 'Being checked.',
      unconfirmed: 'Not sure.',
      unknown: 'Cannot tell now.',
      'clash-allergy-contains': 'Has {names}!',
    };
    answers['GET customers/me/food-preferences'] = saved([{ code: 'peanut', level: 'allergy' }]);
    draw(shown(facts()), true, { ...NAMES, texts });
    await screen.findByText(/Fine for you \(no peanut\)\./);
    cleanup();
    draw(shown(facts({ reviewed: false })), true, { ...NAMES, texts });
    await screen.findByText(/Being checked\./);
    cleanup();
    draw(shown(facts({ statementComplete: false })), true, { ...NAMES, texts });
    await screen.findByText(/Not sure\./);
    cleanup();
    draw({ kind: 'unavailable' }, true, { ...NAMES, texts });
    await screen.findByText('Cannot tell now.');
    cleanup();
    answers['GET customers/me/food-preferences'] = saved([{ code: 'milk', level: 'allergy' }]);
    draw(shown(facts({ contains: ['milk'] })), true, { ...NAMES, texts });
    await screen.findByText('Has milk!');
  });

  it('shows nothing without saved preferences', async () => {
    answers['GET customers/me/food-preferences'] = {
      status: 200,
      body: { saved: false, consentVersion: 'food-preferences-2' },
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

  it('follows the Offer on show', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'sesame', level: 'allergy' }]);
    const read: ProductFoodRead = {
      kind: 'shown',
      food: {
        offers: {
          o1: facts({ mayContain: [], freeFrom: ['sesame'] }),
          o2: facts({ mayContain: ['sesame'] }),
        },
        panel: null,
        asked: ['o1', 'o2'],
      },
    };
    const { rerender } = render(tree(read, true, NAMES, 'o1'));
    await screen.findByText(/Matches your food preferences: no sesame\./);
    rerender(tree(read, true, NAMES, 'o2'));
    await screen.findByText('May contain sesame, which you marked as an allergy.');
    expect(preferenceReads()).toHaveLength(1);
  });

  it('shows no line while the preferences are being read', async () => {
    let answer: (value: Response) => void = () => undefined;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (String(url).includes('food-preferences'))
        return new Promise<Response>((r) => (answer = r));
      return fetchMockDefault(url, init);
    });
    answers['GET customers/me/food-preferences'] = saved([{ code: 'milk', level: 'allergy' }]);
    draw(shown(facts()));
    await waitFor(() => expect(preferenceReads()).toHaveLength(1));
    expect(screen.getByTestId('box').textContent).toBe('');
    answer(new Response(JSON.stringify(saved([{ code: 'milk', level: 'allergy' }]).body)));
    await screen.findByText('Contains milk, which you marked as an allergy.');
    fetchMock.mockImplementation(fetchMockDefault);
  });

  it('opens the closed Food section when See details is followed', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'milk', level: 'allergy' }]);
    draw(shown(facts()));
    const link = await screen.findByRole('link', { name: 'See details' });
    const section = screen.getByTestId<HTMLDetailsElement>('food-section');
    expect(section.open).toBe(false);
    fireEvent.click(link);
    expect(section.open).toBe(true);
  });

  it('never reads a name or a group from the prototype of the lists', async () => {
    answers['GET customers/me/food-preferences'] = saved([
      { code: 'constructor', level: 'allergy' },
    ]);
    draw(shown(facts({ contains: ['constructor'] })));
    // Compared by its own code (a clash still warns), named by the code, never by Object.
    await screen.findByText('Contains constructor, which you marked as an allergy.');
    cleanup();
    draw(shown(facts()));
    await screen.findByText(/can't check this against your food preferences right now/);
  });
});
