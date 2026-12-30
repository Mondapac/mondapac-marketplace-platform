import { money, ok, err, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AssistantTools, ToolOutcome } from '../application/ports/assistant-tools';
import type { BasketSources, FoodProfileFailure } from '../application/ports/basket-sources';
import type { SellUnit } from '../domain/basket-units';
import type { BasketCandidate, CartMode } from '../domain/plan-basket';
import type { ToolRequest } from '../domain/tools';
import type { DietFacts, DietRequest, SavedFoodProfile } from '../domain/diet-constraint';
import { BasketAssistantTools } from './basket-assistant-tools';

/** Food reads of a plan without a diet: never called (a call is a test failure). */
const NO_FOOD: Pick<BasketSources, 'dietFacts' | 'foodProfile' | 'foodDisplay'> = {
  dietFacts: () => Promise.reject(new Error('dietFacts read without a diet')),
  foodProfile: () => Promise.reject(new Error('profile read without a diet')),
  foodDisplay: () => Promise.reject(new Error('display read without a diet')),
};

const cand = (
  offer: string,
  seller: string,
  name: string,
  cents: number,
  currency: string,
): BasketCandidate => ({
  offerId: offer,
  productId: `p-${offer}`,
  sellerId: seller,
  sellerName: `Store ${seller}`,
  name,
  price: money(BigInt(cents), currency),
  priceFrom: false,
  taxInclusive: true,
});

describe.each(TEST_MARKET_IDS)('BasketAssistantTools in market %s', (marketCode) => {
  const context: CallContext = testCallContext(
    testMarketContext(marketCode, 'default'),
    'anonymous',
  );
  const currency = marketCode === 'ZZ' ? 'JPY' : 'AUD';
  const passed: ToolRequest[] = [];
  const inner: AssistantTools = {
    run: (_context, request) => {
      passed.push(request);
      return Promise.resolve({ forModel: '{}', isError: false, cards: [], notices: [] });
    },
  };
  const results: Record<string, readonly BasketCandidate[] | 'unavailable'> = {};
  const searched: string[] = [];
  const unitReads: string[] = [];
  const unitsOf: Record<string, readonly SellUnit[]> = {};
  let mode: CartMode = 'multi-store';
  const sources: BasketSources = {
    candidates: (_context, text) => {
      searched.push(text);
      const found = results[text] ?? [];
      return Promise.resolve(
        found === 'unavailable' ? err({ code: 'unavailable' as const }) : ok(found),
      );
    },
    units: (_context, offerId) => {
      unitReads.push(offerId);
      const found = unitsOf[offerId];
      return Promise.resolve(
        found === undefined ? err({ code: 'unavailable' as const }) : ok(found),
      );
    },
    cartMode: () => Promise.resolve(mode),
    ...NO_FOOD,
  };
  const tools = (timeoutMs?: number) => new BasketAssistantTools(inner, sources, timeoutMs);
  const plan = (
    items: { text: string; quantity: number; unit?: 'kg' | 'each' }[],
  ): ToolRequest => ({
    tool: 'plan_basket',
    diet: null,
    dietBasket: false,
    items: items.map((item) => ({ unit: null, ...item })),
  });

  beforeEach(() => {
    passed.length = 0;
    searched.length = 0;
    mode = 'multi-store';
    for (const key of Object.keys(results)) delete results[key];
  });

  it('passes every other tool to the wrapped tools unchanged', async () => {
    const outcome: ToolOutcome = await tools().run(context, { tool: 'support_contact' });
    expect(passed).toEqual([{ tool: 'support_contact' }]);
    expect(outcome.isError).toBe(false);
  });

  it('shows a basket card and tells the model counts only, never a price, store or total', async () => {
    results['rice'] = [cand('o1', 'A', 'Rice 1 kg', 500, currency)];
    results['saffron'] = [];
    const outcome = await tools().run(
      context,
      plan([
        { text: 'rice', quantity: 2, unit: 'kg' },
        { text: 'saffron', quantity: 1 },
      ]),
    );
    expect(outcome.isError).toBe(false);
    expect(outcome.cards).toHaveLength(1);
    const [card] = outcome.cards;
    expect(card).toMatchObject({
      kind: 'basket-proposal',
      proposal: { mode: 'multi-store', itemCount: 2, total: money(1000n, currency) },
    });
    const told = JSON.parse(outcome.forModel) as Record<string, unknown>;
    expect(told).toMatchObject({
      lines: 2,
      found: 1,
      unsure: 0,
      notFound: 1,
      cartMode: 'multi-store',
    });
    expect(outcome.forModel).not.toMatch(/Store A|Rice|1000|500|price|total/i);
  });

  it('reads the cart mode of the Market and plans one store in single-store mode', async () => {
    mode = 'single-store';
    results['rice'] = [
      cand('o1', 'A', 'Rice', 500, currency),
      cand('o2', 'B', 'Rice', 400, currency),
    ];
    results['milk'] = [cand('o3', 'B', 'Milk', 200, currency)];
    const outcome = await tools().run(
      context,
      plan([
        { text: 'rice', quantity: 1 },
        { text: 'milk', quantity: 1 },
      ]),
    );
    expect(outcome.cards[0]).toMatchObject({
      kind: 'basket-proposal',
      proposal: { mode: 'single-store', stores: [{ sellerId: 'B' }] },
    });
  });

  it('searches each distinct line once, in the buyer words', async () => {
    results['Rice'] = [cand('o1', 'A', 'Rice', 500, currency)];
    await tools().run(
      context,
      plan([
        { text: 'Rice', quantity: 1 },
        { text: 'rice ', quantity: 2 },
        { text: 'Rice', quantity: 3 },
      ]),
    );
    expect(searched).toEqual(['Rice']);
  });

  it('fails closed when a search cannot be read: no basket, never "not found"', async () => {
    results['rice'] = [cand('o1', 'A', 'Rice', 500, currency)];
    results['milk'] = 'unavailable';
    const outcome = await tools().run(
      context,
      plan([
        { text: 'rice', quantity: 1 },
        { text: 'milk', quantity: 1 },
      ]),
    );
    expect(outcome).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
  });

  it('fails closed when the plan is too slow', async () => {
    const slow: BasketSources = {
      candidates: () => new Promise(() => undefined),
      units: () => Promise.resolve(err({ code: 'unavailable' as const })),
      cartMode: () => Promise.resolve('multi-store'),
      ...NO_FOOD,
    };
    const outcome = await new BasketAssistantTools(inner, slow, 5).run(
      context,
      plan([{ text: 'rice', quantity: 1 }]),
    );
    expect(outcome).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
  });

  it('fills in the sell unit whose price is the price shown, and leaves it null when unread', async () => {
    unitReads.length = 0;
    results['rice'] = [cand('o1', 'A', 'Rice', 500, currency)];
    results['tea'] = [cand('o2', 'A', 'Tea', 300, currency)];
    unitsOf['o1'] = [
      { variantId: 'v-big', unitPrice: money(900n, currency), maxQuantity: 3 },
      { variantId: 'v-one', unitPrice: money(500n, currency), maxQuantity: 7 },
    ];
    // o2 has no entry: its units cannot be read, which does not fail the plan.
    const outcome = await tools().run(
      context,
      plan([
        { text: 'rice', quantity: 1 },
        { text: 'tea', quantity: 1 },
      ]),
    );
    const card = outcome.cards[0];
    if (card?.kind !== 'basket-proposal') throw new Error('no card');
    const lines = card.proposal.stores.flatMap((store) => store.lines);
    expect(lines.map((line) => [line.offerId, line.variantId, line.maxQuantity])).toEqual([
      ['o1', 'v-one', 7],
      ['o2', null, null],
    ]);
    expect(unitReads.sort()).toEqual(['o1', 'o2']);
  });

  it('never changes anything: the only outcome is a card', async () => {
    results['rice'] = [cand('o1', 'A', 'Rice', 500, currency)];
    const outcome = await tools().run(context, plan([{ text: 'rice', quantity: 1 }]));
    expect(outcome.cards.map((card) => card.kind)).toEqual(['basket-proposal']);
    expect(passed).toEqual([]);
  });

  it('plans the economic basket with the budget in the Market currency, and tells the model counts only', async () => {
    results['rice'] = [
      cand('o1', 'A', 'Rice 1 kg', 500, currency),
      cand('o2', 'B', 'Rice 2 kg', 900, currency),
    ];
    results['tea'] = [cand('o3', 'A', 'Tea', 400, currency)];
    // 5 in AUD is 500 cents; in JPY (no minor unit) it is 5 yen.
    const budget = currency === 'JPY' ? 1000 : 10;
    const outcome = await tools().run(context, {
      tool: 'plan_basket',
      items: [
        { text: 'rice', quantity: 2, unit: 'kg', priority: 1 },
        { text: 'tea', quantity: 1, unit: null, priority: 3 },
      ],
      goal: 'cheapest',
      budget,
      diet: null,
      dietBasket: false,
    });
    const [card] = outcome.cards;
    if (card?.kind !== 'basket-proposal') throw new Error('no card');
    expect(card.proposal.goal).toBe('cheapest');
    expect(card.proposal.total).toEqual(money(900n, currency));
    expect(card.proposal.budget).toMatchObject({
      limit: money(1000n, currency),
      within: true,
      left: [{ itemIndex: 1, text: 'tea' }],
    });
    expect(card.proposal.savings).toEqual(money(100n, currency));
    // The usual pick is read too, so "keep my brand" can add it.
    expect(unitReads).toContain('o1');
    expect(JSON.parse(outcome.forModel)).toMatchObject({
      goal: 'cheapest',
      withinBudget: true,
      leftOutForBudget: 1,
    });
    expect(outcome.forModel).not.toMatch(/Store A|Rice|900|1000|100|price|total|saving/i);
  });

  it('plans a best match when the request names no goal', async () => {
    results['rice'] = [
      cand('o1', 'A', 'Rice 1 kg', 500, currency),
      cand('o2', 'B', 'Rice 2 kg', 900, currency),
    ];
    const outcome = await tools().run(context, plan([{ text: 'rice', quantity: 2, unit: 'kg' }]));
    const [card] = outcome.cards;
    if (card?.kind !== 'basket-proposal') throw new Error('no card');
    expect(card.proposal).toMatchObject({ goal: 'best-match', savings: null, budget: null });
    expect(card.proposal.stores[0]!.lines[0]!).toMatchObject({ offerId: 'o1', economy: null });
  });
});

describe('BasketAssistantTools sell units', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
  const inner: AssistantTools = {
    run: () => Promise.resolve({ forModel: '{}', isError: false, cards: [], notices: [] }),
  };
  const one: ToolRequest = {
    tool: 'plan_basket',
    diet: null,
    dietBasket: false,
    items: [{ text: 'rice', quantity: 1, unit: null }],
  };
  const sources = (units: BasketSources['units']): BasketSources => ({
    candidates: () => Promise.resolve(ok([cand('o1', 'A', 'Rice', 500, 'AUD')])),
    units,
    cartMode: () => Promise.resolve('multi-store'),
    ...NO_FOOD,
  });

  it('still returns the card, with no unit, when the unit read is too slow', async () => {
    const never = sources(() => new Promise(() => undefined));
    const outcome = await new BasketAssistantTools(inner, never, 5_000, 50).run(context, one);
    expect(outcome.isError).toBe(false);
    const card = outcome.cards[0];
    if (card?.kind !== 'basket-proposal') throw new Error('no card');
    expect(card.proposal.stores[0]!.lines[0]!.variantId).toBeNull();
  });

  it('still returns the card when a unit read throws', async () => {
    const throwing = sources(() => Promise.reject(new Error('x')));
    const outcome = await new BasketAssistantTools(inner, throwing).run(context, one);
    expect(outcome.isError).toBe(false);
    expect(outcome.cards.map((card) => card.kind)).toEqual(['basket-proposal']);
  });
});

const idOf = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad test id');
  return parsed.value as Id<T>;
};

describe('BasketAssistantTools load limits', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
  const inner: AssistantTools = {
    run: () => Promise.resolve({ forModel: '{}', isError: false, cards: [], notices: [] }),
  };
  const one: ToolRequest = {
    tool: 'plan_basket',
    diet: null,
    dietBasket: false,
    items: [{ text: 'rice', quantity: 1, unit: null }],
  };

  it('sheds a ninth plan at once instead of queueing it', async () => {
    const release: (() => void)[] = [];
    const slow: BasketSources = {
      candidates: () =>
        new Promise((resolve) => {
          release.push(() => resolve(ok([])));
        }),
      units: () => Promise.resolve(err({ code: 'unavailable' as const })),
      cartMode: () => Promise.resolve('multi-store'),
      ...NO_FOOD,
    };
    const tools = new BasketAssistantTools(inner, slow, 5_000);
    const market = testMarketContext('AU', 'default');
    const buyer = (n: number) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId: idOf<'Account'>(n),
          sessionId: idOf<'Session'>(n),
          sellerId: null,
        }),
      );
    const running = Array.from({ length: 8 }, (_, n) => tools.run(buyer(n + 1), one));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await tools.run(buyer(99), one)).toMatchObject({
      isError: true,
      notices: ['tool-failed'],
    });
    release.forEach((done) => done());
    const done = await Promise.all(running);
    expect(done.every((outcome) => !outcome.isError)).toBe(true);
  });

  it('sheds a third plan of one signed-in buyer, and not another buyer', async () => {
    const release: (() => void)[] = [];
    const slow: BasketSources = {
      candidates: () =>
        new Promise((resolve) => {
          release.push(() => resolve(ok([])));
        }),
      units: () => Promise.resolve(err({ code: 'unavailable' as const })),
      cartMode: () => Promise.resolve('multi-store'),
      ...NO_FOOD,
    };
    const tools = new BasketAssistantTools(inner, slow, 5_000);
    const market = testMarketContext('AU', 'default');
    const buyer = (n: number) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId: idOf<'Account'>(n),
          sessionId: idOf<'Session'>(n),
          sellerId: null,
        }),
      );
    const running = [tools.run(buyer(1), one), tools.run(buyer(1), one)];
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await tools.run(buyer(1), one)).toMatchObject({ isError: true });
    const other = tools.run(buyer(2), one);
    await new Promise((resolve) => setTimeout(resolve, 10));
    release.forEach((done) => done());
    expect((await other).isError).toBe(false);
    await Promise.all(running);
  });

  it('sheds a fifth plan of the guest bucket well before the global cap', async () => {
    const release: (() => void)[] = [];
    const slow: BasketSources = {
      candidates: () =>
        new Promise((resolve) => {
          release.push(() => resolve(ok([])));
        }),
      units: () => Promise.resolve(err({ code: 'unavailable' as const })),
      cartMode: () => Promise.resolve('multi-store'),
      ...NO_FOOD,
    };
    const tools = new BasketAssistantTools(inner, slow, 5_000);
    const running = Array.from({ length: 4 }, () => tools.run(context, one));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(await tools.run(context, one)).toMatchObject({ isError: true });
    release.forEach((done) => done());
    await Promise.all(running);
    // The slots are free again once the plans end.
    const again = tools.run(context, one);
    await new Promise((resolve) => setTimeout(resolve, 10));
    release.forEach((done) => done());
    expect((await again).isError).toBe(false);
  });

  it('starts no new search batch after it timed out', async () => {
    let searches = 0;
    const slow: BasketSources = {
      candidates: async () => {
        searches += 1;
        await new Promise((resolve) => setTimeout(resolve, 30));
        return ok([]);
      },
      units: () => Promise.resolve(err({ code: 'unavailable' as const })),
      cartMode: () => Promise.resolve('multi-store'),
      ...NO_FOOD,
    };
    const many: ToolRequest = {
      tool: 'plan_basket',
      diet: null,
      dietBasket: false,
      items: Array.from({ length: 40 }, (_, index) => ({
        text: `item ${index}x`,
        quantity: 1,
        unit: null,
      })),
    };
    const outcome = await new BasketAssistantTools(inner, slow, 40).run(context, many);
    expect(outcome.isError).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(searches).toBeLessThan(40);
  });
});

describe.each(TEST_MARKET_IDS)('BasketAssistantTools diet basket in market %s', (marketCode) => {
  const market = testMarketContext(marketCode, 'default');
  const guest: CallContext = testCallContext(market, 'anonymous');
  const buyer: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: idOf<'Account'>(7),
      sessionId: idOf<'Session'>(7),
      sellerId: null,
    }),
  );
  const currency = marketCode === 'ZZ' ? 'JPY' : 'AUD';
  const inner: AssistantTools = {
    run: () => Promise.resolve({ forModel: '{}', isError: false, cards: [], notices: [] }),
  };
  const clean = {
    recorded: true as const,
    reviewed: true,
    contains: [],
    mayContain: [],
    statementComplete: true,
    freeFrom: ['peanut', 'milk', 'sesame'],
    diets: ['vegetarian'],
  };
  let display: boolean | 'unknown' = true;
  let profile: Result<SavedFoodProfile | null, FoodProfileFailure> = ok(null);
  let facts: Result<ReadonlyMap<string, DietFacts>, { code: 'unavailable' }> = ok(new Map());
  const factReads: string[][] = [];
  const profileReads: CallContext[] = [];
  const searches: string[] = [];
  const sources: BasketSources = {
    candidates: (_context, text) => {
      searches.push(text);
      return Promise.resolve(
        ok([cand('o1', 'A', 'Bread', 300, currency), cand('o2', 'A', 'Bread', 400, currency)]),
      );
    },
    units: () => Promise.resolve(err({ code: 'unavailable' as const })),
    cartMode: () => Promise.resolve('multi-store'),
    dietFacts: (_context, offerIds) => {
      factReads.push([...offerIds]);
      return Promise.resolve(facts);
    },
    foodProfile: (context) => {
      profileReads.push(context);
      return Promise.resolve(profile);
    },
    foodDisplay: () => Promise.resolve(display),
  };
  const request = (diet: DietRequest | null, dietBasket = true): ToolRequest => ({
    tool: 'plan_basket',
    items: [{ text: 'bread', quantity: 1, unit: null }],
    diet,
    dietBasket,
  });
  const peanut = { avoidAllergens: ['peanut'], diets: [], relax: [] };

  beforeEach(() => {
    display = true;
    profile = ok(null);
    facts = ok(new Map([['o2', clean]]));
    factReads.length = 0;
    profileReads.length = 0;
    searches.length = 0;
  });

  it('leaves out what does not fit, puts the filter on the card and tells the model counts only', async () => {
    facts = ok(
      new Map([
        ['o1', { ...clean, contains: ['peanut'] }],
        ['o2', clean],
      ]),
    );
    const outcome = await new BasketAssistantTools(inner, sources).run(guest, request(peanut));
    expect(outcome.isError).toBe(false);
    expect(factReads).toEqual([['o1', 'o2']]);
    expect(profileReads).toHaveLength(0);
    const [card] = outcome.cards;
    expect(card).toMatchObject({
      kind: 'basket-proposal',
      proposal: { stores: [{ lines: [{ offerId: 'o2', alternatives: [] }] }] },
      diet: {
        allergens: [{ code: 'peanut', level: 'allergy', source: 'conversation' }],
        excludedNotMatching: 1,
        excludedNotRecorded: 0,
        profile: 'guest',
        checkLabel: true,
      },
    });
    expect(outcome.forModel).not.toContain('peanut');
    expect(outcome.forModel).not.toContain('o2');
    expect(JSON.parse(outcome.forModel)).toMatchObject({ leftOutNotMatching: 1 });
  });

  it("applies a signed-in buyer's saved allergy when no diet is asked", async () => {
    profile = ok({ allergens: [{ code: 'milk', level: 'allergy' }], diets: [] });
    facts = ok(
      new Map([
        ['o1', { ...clean, mayContain: ['milk'] }],
        ['o2', clean],
      ]),
    );
    const outcome = await new BasketAssistantTools(inner, sources).run(buyer, request(null));
    expect(profileReads).toEqual([buyer]);
    // Nothing of the saved profile reaches the model, not even counts.
    expect(outcome.forModel).not.toMatch(/leftOut|diet/i);
    expect(outcome.cards[0]).toMatchObject({
      proposal: { stores: [{ lines: [{ offerId: 'o2' }] }] },
      diet: {
        allergens: [{ code: 'milk', level: 'allergy', source: 'profile' }],
        profile: 'used',
      },
    });
  });

  it('fails closed when the profile or the facts cannot be read', async () => {
    profile = err({ code: 'unavailable' });
    const noProfile = await new BasketAssistantTools(inner, sources).run(buyer, request(null));
    expect(noProfile).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
    profile = ok(null);
    facts = err({ code: 'unavailable' });
    const noFacts = await new BasketAssistantTools(inner, sources).run(guest, request(peanut));
    expect(noFacts).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
  });

  it.each([
    ['no diet is asked', null],
    ['the buyer names an allergy now', { avoidAllergens: ['peanut'], diets: [], relax: [] }],
    ['the buyer asks to relax a diet', { avoidAllergens: [], diets: [], relax: ['vegetarian'] }],
  ])('plans nothing under a consent to the older text when %s', async (_name, diet) => {
    const tools = new BasketAssistantTools(inner, sources);
    profile = err({ code: 'unavailable' });
    const failed = await tools.run(buyer, request(diet));
    profile = err({ code: 'consent-outdated' });
    const outcome = await tools.run(buyer, request(diet));
    // The model reads what it reads of any failed plan; only the buyer's notice differs.
    expect(outcome).toEqual({ ...failed, notices: ['food-consent'] });
    expect(outcome.forModel).toBe(failed.forModel);
    expect(outcome.cards).toEqual([]);
    expect(searches).toEqual([]);
    expect(factReads).toEqual([]);
  });

  it('plans nothing for a buyer when it cannot read whether food facts are shown', async () => {
    display = 'unknown';
    const tools = new BasketAssistantTools(inner, sources);
    for (const outcome of [
      await tools.run(buyer, request(null)),
      await tools.run(guest, request(peanut)),
    ]) {
      expect(outcome).toMatchObject({ isError: true, cards: [], notices: ['tool-failed'] });
    }
    expect(searches).toEqual([]);
    // A guest who asks for no diet has nothing saved that a plan could ignore.
    const plain = await tools.run(guest, request(null));
    expect(plain.cards[0]).not.toHaveProperty('diet');
  });

  it('plans no diet while the Market shows no food facts or the switch is off', async () => {
    display = false;
    const hidden = await new BasketAssistantTools(inner, sources).run(guest, request(peanut));
    expect(hidden).toMatchObject({ isError: true, cards: [] });
    expect(factReads).toHaveLength(0);
    // Nothing asked: the plan runs as before, without the saved profile.
    const plain = await new BasketAssistantTools(inner, sources).run(buyer, request(null));
    expect(plain.cards[0]).not.toHaveProperty('diet');
    expect(profileReads).toHaveLength(0);
    display = true;
    const off = await new BasketAssistantTools(inner, sources).run(guest, request(peanut, false));
    expect(off).toMatchObject({ isError: true, cards: [] });
    const offPlain = await new BasketAssistantTools(inner, sources).run(
      buyer,
      request(null, false),
    );
    expect(offPlain.cards[0]).not.toHaveProperty('diet');
    expect(profileReads).toHaveLength(0);
    expect(factReads).toHaveLength(0);
  });
});
