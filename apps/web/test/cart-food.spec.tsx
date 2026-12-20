// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import messages from '../messages/en.json';
import { forgetCsrfToken } from '../src/account/customer-api.ts';
import {
  CartFoodNotice,
  cartFoodOf,
  foodNamesOf,
  LineFoodNote,
  offerIdOfLine,
  useCartFoodCheck,
} from '../src/cart/cart-food.tsx';
import type { CartView } from '../src/cart/cart.ts';
import { StoreProvider } from '../src/shell/store-context.tsx';

// The cart's allergy warning (diet and allergen plan section 9, DA4): each line's Offer against the
// buyer's own preferences. The facts come from /api/food-facts (public); the preferences stay in
// the browser. A clash names what the seller recorded; the top counts the lines; nothing for
// guests, the sample store, no preferences or while the Market hides food data.

const O1 = '01890000-0000-7000-8000-000000000001';
const O2 = '01890000-0000-7000-8000-000000000002';
const O3 = '01890000-0000-7000-8000-000000000003';
const V = '01890000-0000-7000-8000-0000000000aa';
const line = (offer: string) => `${offer}:${V}`;

const NAMES = {
  allergens: { milk: 'Milk', sesame: 'Sesame', peanut: 'Peanut', almond: 'Almond' },
  diets: {},
  groups: { 'tree-nuts': ['almond'] },
};
const facts = (over: Record<string, unknown> = {}) => ({
  recorded: true,
  reviewed: true,
  contains: [],
  mayContain: [],
  statementComplete: true,
  freeFrom: ['peanut', 'almond', 'sesame', 'milk'],
  diets: [],
  ...over,
});

describe('the pure parts', () => {
  it('takes the Offer from a live key and the whole key in the sample store', () => {
    expect(offerIdOfLine(line(O1), true)).toBe(O1);
    expect(offerIdOfLine('whole-chicken', true)).toBeNull();
    expect(offerIdOfLine('whole-chicken:logan-road', false)).toBe('whole-chicken:logan-road');
  });

  it('checks the names and the facts, and fails closed on anything else', () => {
    expect(foodNamesOf(NAMES)).toEqual(NAMES);
    expect(foodNamesOf({ ...NAMES, allergens: { milk: 1 } })).toBeNull();
    expect(foodNamesOf({ ...NAMES, groups: { 'tree-nuts': 'almond' } })).toBeNull();
    const body = {
      facts: { shown: true, offers: [{ offerId: O1, facts: facts() }], products: [] },
    };
    expect(cartFoodOf({ ...body, names: NAMES }, [O1]).kind).toBe('shown');
    expect(cartFoodOf({ ...body, names: null }, [O1])).toEqual({ kind: 'unavailable' });
    expect(cartFoodOf({ facts: { shown: false }, names: null }, [O1])).toEqual({ kind: 'hidden' });
    expect(cartFoodOf('nope', [O1])).toEqual({ kind: 'unavailable' });
  });
});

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
const saved = (allergens: { code: string; level: string }[]) => ({
  status: 200,
  body: {
    saved: true,
    consentVersion: 'food-preferences-1',
    consentedAt: '2026-12-19T10:00:00Z',
    updatedAt: '2026-12-19T11:00:00Z',
    allergens,
    diets: [],
  },
});
const factsKey = `GET food-facts?offerIds=${O1},${O2},${O3}`;

beforeEach(() => {
  answers = {
    'GET identity/customer/session': {
      status: 200,
      body: { accountId: 'a1', email: 'jo@example.com', displayName: 'Jo', csrfToken: 'csrf-1' },
    },
    'GET customers/me/addresses': { status: 200, body: { addresses: [], limit: 10 } },
    [factsKey]: {
      status: 200,
      body: {
        facts: {
          shown: true,
          offers: [
            { offerId: O1, facts: facts({ contains: ['milk'] }) },
            { offerId: O2, facts: facts({ mayContain: ['sesame'] }) },
          ],
          products: [],
        },
        names: NAMES,
      },
    },
    'GET customers/me/food-preferences': saved([
      { code: 'milk', level: 'preference' },
      { code: 'sesame', level: 'allergy' },
    ]),
  };
  forgetCsrfToken();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

const VIEW = {
  groups: [{ lines: [{ id: line(O1) }, { id: line(O2) }, { id: line(O3) }] }],
} as unknown as CartView;

function Harness({ view }: { readonly view: CartView | null }) {
  const check = useCartFoodCheck(view);
  return (
    <>
      <CartFoodNotice check={check} />
      <ul>
        {(view?.groups[0]?.lines ?? []).map((l) => (
          <li key={l.id} data-testid={l.id}>
            <LineFoodNote check={check} lineId={l.id} />
          </li>
        ))}
      </ul>
    </>
  );
}

function draw(live = true, view: CartView | null = VIEW) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <StoreProvider live={live} initialLiveCart={null}>
        <div data-testid="cart">
          <Harness view={view} />
        </div>
      </StoreProvider>
    </NextIntlClientProvider>,
  );
}

const calls = (part: string) => fetchMock.mock.calls.filter(([url]) => String(url).includes(part));

describe('the cart warning', () => {
  it('counts the lines that clash and says why on each, with the label reminder', async () => {
    draw();
    await screen.findByText("2 items in your cart don't suit your food preferences.");
    expect(
      screen.getByText("Based on the seller's information. Always check the label before eating."),
    ).toBeTruthy();
    expect(screen.getByTestId(line(O1)).textContent).toBe('Contains milk, which you avoid.');
    expect(screen.getByTestId(line(O2)).textContent).toBe(
      'May contain sesame, which you marked as an allergy.',
    );
    // Asked and not in the answer: not recorded.
    expect(screen.getByTestId(line(O3)).textContent).toBe(
      'Allergen information not recorded. Check the label.',
    );
  });

  it('shows no count when nothing clashes', async () => {
    answers['GET customers/me/food-preferences'] = saved([{ code: 'peanut', level: 'allergy' }]);
    draw();
    await waitFor(() => expect(calls('food-preferences')).toHaveLength(1));
    await screen.findAllByText('Allergen information not recorded. Check the label.');
    expect(screen.queryByText(/in your cart don't suit/)).toBeNull();
    expect(screen.getByTestId(line(O1)).textContent).toBe('');
  });

  it('says it cannot check when the facts or the preferences could not be read', async () => {
    answers[factsKey] = { status: 503, body: { code: 'catalog.unavailable' } };
    draw();
    await screen.findByText(/can't check your cart against your food preferences right now/);
    cleanup();
    answers[factsKey] = {
      status: 200,
      body: { facts: { shown: true, offers: [], products: [] }, names: NAMES },
    };
    answers['GET customers/me/food-preferences'] = { status: 500, body: {} };
    draw();
    await screen.findByText(/can't check your cart against your food preferences right now/);
  });

  it('reads no preferences and shows nothing while the Market hides food data', async () => {
    answers[factsKey] = { status: 200, body: { facts: { shown: false }, names: null } };
    draw();
    await waitFor(() => expect(calls('food-facts')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls('food-preferences')).toHaveLength(0);
    expect(screen.getByTestId('cart').textContent).toBe('');
  });

  it('shows nothing without saved preferences, signed out or in the sample store', async () => {
    answers['GET customers/me/food-preferences'] = {
      status: 200,
      body: { saved: false, consentVersion: 'food-preferences-1' },
    };
    draw();
    await waitFor(() => expect(calls('food-preferences')).toHaveLength(1));
    expect(screen.getByTestId('cart').textContent).toBe('');
    cleanup();
    fetchMock.mockClear();
    answers['GET identity/customer/session'] = { status: 401, body: { code: 'session.missing' } };
    draw();
    await waitFor(() => expect(calls('food-facts')).toHaveLength(1));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls('food-preferences')).toHaveLength(0);
    expect(screen.getByTestId('cart').textContent).toBe('');
    cleanup();
    fetchMock.mockClear();
    draw(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls('food-preferences')).toHaveLength(0);
    expect(screen.getByTestId('cart').textContent).toBe('');
  });

  it('asks nothing for an empty cart', async () => {
    draw(true, null);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(calls('food-facts')).toHaveLength(0);
  });
});
