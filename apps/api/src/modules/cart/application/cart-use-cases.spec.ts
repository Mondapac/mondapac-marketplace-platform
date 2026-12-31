import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Money } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CartState } from '../domain/cart';
import type { SellerMinimum } from '../domain/cart-evaluator';
import { HmacRateCounterKeys } from '../infrastructure/hmac-rate-counter-keys';
import { InMemoryRateCounters } from './testing/in-memory-rate-counters';
import { CryptoGuestTokens } from '../infrastructure/crypto-guest-tokens';
import { ConfigCartPolicy } from '../infrastructure/config-cart-policy';
import type { SavedDependencies } from './saved-operations';
import type { CartDiscountLine } from './ports/cart-discount';
import type { CartTaxLine } from './ports/cart-tax';
import type { CartRepository } from './ports/cart.repository';
import {
  verdictKey,
  type LineDisplay,
  type LineFactsSource,
  type LineVerdict,
} from './ports/line-facts';
import { AddGuestItem } from './use-cases/add-guest-item.use-case';
import { AddItem } from './use-cases/add-item.use-case';
import { ClearOrderedLines } from './use-cases/clear-ordered-lines.use-case';
import { CartCheckoutFacadeImplementation } from '../presentation/cart-checkout.facade';
import { ReadCheckoutLines } from './use-cases/read-checkout-lines.use-case';
import { MergeGuestCart } from './use-cases/merge-guest-cart.use-case';
import { RemoveGuestItem } from './use-cases/remove-guest-item.use-case';
import { RemoveItem } from './use-cases/remove-item.use-case';
import { SetLineQuantity } from './use-cases/set-line-quantity.use-case';
import { ViewCart } from './use-cases/view-cart.use-case';
import { PurgeInactiveCarts } from './use-cases/purge-inactive-carts.use-case';
import { SetGuestLineQuantity } from './use-cases/set-guest-line-quantity.use-case';
import { ViewGuestCart } from './use-cases/view-guest-cart.use-case';
import { InMemorySavedItems } from './testing/in-memory-saved-items';
import { MAX_SAVED_ITEMS } from './saved-operations';
import { MoveSavedToCart } from './use-cases/move-saved-to-cart.use-case';
import { RemoveSaved } from './use-cases/remove-saved.use-case';
import { SaveForLater } from './use-cases/save-for-later.use-case';
import { ViewSaved } from './use-cases/view-saved.use-case';
import { ReadAssistantOfferUnits } from './use-cases/read-assistant-offer-units.use-case';
import { ViewAssistantCart } from './use-cases/view-assistant-cart.use-case';
import { CartAssistantFacadeImplementation } from '../presentation/cart-assistant.facade';

// The cart use cases in memory on both Market fixtures (AU 99 per line, AUD; ZZ 50, another
// currency): add with limits, stock clamp, guest cookie lifecycle, merge, price change, fail
// closed when a check is unavailable, and the customer-only gate.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2026-10-09T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OFFER = id<'Offer'>(1);
const OFFER_B = id<'Offer'>(2);
const VARIANT = id<'Variant'>(3);
const SELLER = id<'Seller'>(4);
const ACCOUNT = id<'Account'>(5);
const ORIGIN = '203.0.113.7';
const LOGO = { id: 'logo-1', width: 512, height: 512 };
const DISPLAY: LineDisplay = {
  productId: id<'Product'>(20),
  productName: 'Lamb mince',
  variantLabel: '500 g',
  imageId: id(21),
  categoryId: id<'Category'>(22),
};

class MemoryCarts implements CartRepository {
  readonly rows = new Map<string, CartState>();
  findActiveByAccount(_m: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()].find(
        (c) =>
          c.status === 'active' && c.owner.kind === 'account' && c.owner.accountId === accountId,
      ) ?? null,
    );
  }
  findByGuestHash(_m: MarketContext, hash: string) {
    return Promise.resolve(
      [...this.rows.values()].find((c) => c.owner.kind === 'guest' && c.owner.tokenHash === hash) ??
        null,
    );
  }
  insert(_m: MarketContext, cart: CartState) {
    this.rows.set(cart.id, cart);
    return Promise.resolve('inserted' as const);
  }
  save(_m: MarketContext, cart: CartState) {
    const stored = this.rows.get(cart.id);
    if (stored === undefined || stored.version !== cart.version)
      return Promise.resolve('stale' as const);
    this.rows.set(cart.id, { ...cart, version: cart.version + 1 });
    return Promise.resolve('saved' as const);
  }
  readonly ordered = new Map<string, Temporal.Instant>();
  markOrdered(_m: MarketContext, cartId: Id<'Cart'>, at: Temporal.Instant) {
    this.ordered.set(cartId, at);
    return Promise.resolve();
  }
  deleteAllOfAccount(m: MarketContext, accountId: Id<'Account'>) {
    const own = [...this.rows.values()].filter(
      (c) =>
        c.marketId === m.marketId && c.owner.kind === 'account' && c.owner.accountId === accountId,
    );
    for (const cart of own) this.rows.delete(cart.id);
    return Promise.resolve(own.length);
  }
  idleAccountCarts() {
    return Promise.resolve([]);
  }
  purgeInactive(
    _m: MarketContext,
    guestBefore: Temporal.Instant,
    accountBefore: Temporal.Instant,
    limit: number,
  ) {
    const expired = [...this.rows.values()]
      .filter(
        (c) =>
          Temporal.Instant.compare(
            c.lastChangedAt,
            c.owner.kind === 'guest' ? guestBefore : accountBefore,
          ) <= 0,
      )
      .sort((a, b) => Temporal.Instant.compare(a.lastChangedAt, b.lastChangedAt))
      .slice(0, limit);
    for (const cart of expired) this.rows.delete(cart.id);
    return Promise.resolve(expired.length);
  }
}

describe.each([['AU'], ['ZZ']] as const)('cart use cases in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const ceiling = markets.get(market.marketId).maxLineQuantity;
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  let carts: MemoryCarts;
  let verdicts: Map<string, LineVerdict>;
  let factsDown: boolean;
  let minimums: Map<Id<'Seller'>, SellerMinimum>;
  let minimumCalls: number;
  let factCalls: number;
  let counters: InMemoryRateCounters;
  let deps: SavedDependencies;
  let saved: InMemorySavedItems;
  let taxAsked: (readonly CartTaxLine[])[];
  let includedTax: Money | null;
  let discount: Money | null;
  let discountAsked: (readonly CartDiscountLine[])[];
  let offerUnits: Awaited<ReturnType<LineFactsSource['offerSellUnits']>>;

  const buyable = (
    amount: bigint,
    availability: LineVerdict['availability'] = null,
  ): LineVerdict => ({
    state: 'buyable',
    reason: null,
    sellerId: SELLER,
    unitPrice: money(amount, currency),
    taxInclusive: true,
    availability: availability ?? { status: 'in-stock', onlyLeft: null },
  });
  const facts: LineFactsSource = {
    evaluate: (_c, refs) => {
      factCalls += 1;
      const out = new Map<string, LineVerdict>();
      for (const ref of refs) {
        out.set(
          verdictKey(ref),
          factsDown
            ? {
                state: 'check-unavailable',
                reason: null,
                sellerId: null,
                unitPrice: null,
                taxInclusive: null,
                availability: null,
              }
            : (verdicts.get(verdictKey(ref)) ?? {
                state: 'unavailable',
                reason: 'offer-unavailable',
                sellerId: null,
                unitPrice: null,
                taxInclusive: null,
                availability: null,
              }),
        );
      }
      return Promise.resolve(out);
    },
    sellerMinimums: (_c, sellerIds) => {
      minimumCalls += 1;
      return Promise.resolve(
        new Map(
          sellerIds.map((sellerId) => [sellerId, minimums.get(sellerId) ?? { kind: 'unknown' }]),
        ),
      );
    },
    // Only OFFER has a published listing; the other units show their state only.
    lineDisplays: (_c, refs) =>
      Promise.resolve(
        new Map(
          factsDown
            ? []
            : refs.flatMap((ref) => (ref.offerId === OFFER ? [[verdictKey(ref), DISPLAY]] : [])),
        ),
      ),
    sellerNames: (_c, sellerIds) =>
      Promise.resolve(
        new Map(factsDown ? [] : sellerIds.map((sellerId) => [sellerId, 'Halal Corner'] as const)),
      ),
    publicStores: (_c, sellerIds) =>
      Promise.resolve(
        new Map(
          factsDown
            ? []
            : sellerIds.map(
                (sellerId) => [sellerId, { slug: 'halal-corner', logo: LOGO }] as const,
              ),
        ),
      ),
    offerSellUnits: () => Promise.resolve(factsDown ? null : offerUnits),
  };

  beforeEach(() => {
    carts = new MemoryCarts();
    clock.set(T0);
    factsDown = false;
    offerUnits = { sellerId: SELLER, productId: DISPLAY.productId, variantIds: [VARIANT] };
    factCalls = 0;
    minimumCalls = 0;
    taxAsked = [];
    includedTax = money(91n, currency);
    discount = null;
    discountAsked = [];
    minimums = new Map<Id<'Seller'>, SellerMinimum>([[SELLER, { kind: 'none' }]]);
    counters = new InMemoryRateCounters();
    verdicts = new Map([
      [verdictKey({ offerId: OFFER, variantId: VARIANT }), buyable(1000n)],
      [verdictKey({ offerId: OFFER_B, variantId: VARIANT }), buyable(250n)],
    ]);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      carts,
      tokens: new CryptoGuestTokens(),
      policy: new ConfigCartPolicy(markets),
      facts,
      tax: {
        includedTax: (_c, lines) => {
          taxAsked.push(lines);
          return Promise.resolve(includedTax);
        },
      },
      discount: {
        automaticDiscount: (_c, lines) => {
          discountAsked.push(lines);
          return Promise.resolve(discount);
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      counters,
      counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
      saved: (saved = new InMemorySavedItems()),
    };
  });

  const guestCtx = testCallContext(market, 'anonymous', 'cart-0001-abcd');
  const customerCtx = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'customer',
      accountId: ACCOUNT,
      sessionId: id<'Session'>(6),
      sellerId: null,
    }),
    'cart-0002-abcd',
  );
  const sellerCtx = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'seller',
      accountId: id<'Account'>(7),
      sessionId: id<'Session'>(8),
      sellerId: SELLER,
    }),
    'cart-0003-abcd',
  );
  const line = { offerId: OFFER, variantId: VARIANT };

  it('creates a guest cart on the first add, issues a token and keeps only its hash', async () => {
    const added = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 2,
      token: null,
      origin: ORIGIN,
    });

    expect(added.ok && added.value.cookie?.action).toBe('set');
    const token = added.ok && added.value.cookie?.action === 'set' ? added.value.cookie.token : '';
    const [stored] = [...carts.rows.values()];
    expect(stored?.owner).toEqual({ kind: 'guest', tokenHash: deps.tokens.hashOf(token) });
    expect(
      JSON.stringify(stored, (_k, v) => (typeof v === 'bigint' ? v.toString() : (v as unknown))),
    ).not.toContain(token);
    expect(stored?.lines[0]?.quantity).toBe(2);
  });

  it('adds to the same line and limits the quantity to the Market ceiling', async () => {
    const add = new AddItem(gate, deps);
    await add.execute(customerCtx, { ...line, quantity: ceiling - 1 });
    const second = await add.execute(customerCtx, { ...line, quantity: 5 });

    expect(second.ok && second.value).toMatchObject({
      quantity: ceiling,
      changed: true,
      clamped: 'market-ceiling',
    });
    expect([...carts.rows.values()][0]?.lines).toHaveLength(1);
  });

  it('limits to what is left when the stock is low', async () => {
    verdicts.set(
      verdictKey({ offerId: OFFER, variantId: VARIANT }),
      buyable(1000n, { status: 'low', onlyLeft: 3 }),
    );

    const added = await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 9 });

    expect(added.ok && added.value).toMatchObject({ quantity: 3, clamped: 'only-left' });
  });

  it.each([
    ['a zero quantity', { ...line, quantity: 0 }],
    ['a fractional quantity', { ...line, quantity: 1.5 }],
    ['a string quantity', { ...line, quantity: '2' as unknown as number }],
    ['a bad offer id', { offerId: 'x' as never, variantId: VARIANT, quantity: 1 }],
  ])('refuses %s without touching the store', async (_name, input) => {
    const added = await new AddItem(gate, deps).execute(customerCtx, input);

    expect(!added.ok && added.error.code).toBe('validation.failed');
    expect(carts.rows.size).toBe(0);
  });

  it('refuses an offer that cannot be bought, with the reason', async () => {
    const added = await new AddItem(gate, deps).execute(customerCtx, {
      offerId: id<'Offer'>(99),
      variantId: VARIANT,
      quantity: 1,
    });

    expect(!added.ok && added.error).toEqual({
      code: 'cart.offer-not-purchasable',
      reason: 'offer-unavailable',
    });
  });

  it('fails closed when a check is unavailable: no add, but the cart can still be shown', async () => {
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    factsDown = true;

    const added = await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    const viewed = await new ViewCart(gate, deps).execute(customerCtx, {});

    expect(!added.ok && added.error.code).toBe('cart.check-unavailable');
    expect(viewed.ok && viewed.value.groups[0]?.lines[0]?.state).toBe('check-unavailable');
    expect(viewed.ok && viewed.value.groups[0]?.subtotal).toBeNull();
  });

  it('groups by seller, sums the buyable lines and reports a price change', async () => {
    const add = new AddItem(gate, deps);
    await add.execute(customerCtx, { ...line, quantity: 2 });
    await add.execute(customerCtx, { offerId: OFFER_B, variantId: VARIANT, quantity: 4 });
    verdicts.set(verdictKey(line), buyable(1200n));

    const viewed = await new ViewCart(gate, deps).execute(customerCtx, {});

    expect(viewed.ok && viewed.value.groups).toHaveLength(1);
    const group = viewed.ok ? viewed.value.groups[0]! : undefined;
    expect(group?.subtotal).toEqual(money(2n * 1200n + 4n * 250n, currency));
    expect(group?.lines[0]?.priceChanged).toEqual({ previous: money(1000n, currency) });
    expect(group?.lines[1]?.priceChanged).toBeNull();
  });

  it('answers a guest and a customer the included tax of the buyable lines only', async () => {
    const add = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 2,
      token: null,
      origin: ORIGIN,
    });
    const token = add.ok && add.value.cookie?.action === 'set' ? add.value.cookie.token : '';
    await new AddGuestItem(gate, deps).execute(guestCtx, {
      offerId: OFFER_B,
      variantId: VARIANT,
      quantity: 4,
      token,
      origin: ORIGIN,
    });
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 3 });
    verdicts.set(verdictKey(line), buyable(1200n));

    const guest = await new ViewGuestCart(gate, deps).execute(guestCtx, { token });
    const customer = await new ViewCart(gate, deps).execute(customerCtx, {});
    verdicts.delete(verdictKey({ offerId: OFFER_B, variantId: VARIANT }));
    await new ViewGuestCart(gate, deps).execute(guestCtx, { token });

    expect(guest.ok && guest.value.includedTax).toEqual(money(91n, currency));
    expect(customer.ok && customer.value.includedTax).toEqual(money(91n, currency));
    const first = { offerId: OFFER, sellerId: SELLER, taxInclusive: true };
    expect(taxAsked).toEqual([
      [
        // The current price, not the price at add.
        { ...first, amount: money(2400n, currency) },
        {
          offerId: OFFER_B,
          sellerId: SELLER,
          taxInclusive: true,
          amount: money(1000n, currency),
        },
      ],
      [{ ...first, amount: money(3600n, currency) }],
      [{ ...first, amount: money(2400n, currency) }],
    ]);
  });

  it('gives a guest what the lines get off without a code, asked at the current prices', async () => {
    const added = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 2,
      token: null,
      origin: ORIGIN,
    });
    const token = added.ok && added.value.cookie?.action === 'set' ? added.value.cookie.token : '';
    verdicts.set(verdictKey(line), buyable(1200n));
    const view = () => new ViewGuestCart(gate, deps).execute(guestCtx, { token });

    const none = await view();
    discount = money(240n, currency);
    const some = await view();

    expect(none.ok && none.value.discount).toBeNull();
    expect(some.ok && some.value.discount).toEqual(money(240n, currency));
    expect(discountAsked[0]).toMatchObject([
      {
        sellerId: SELLER,
        productId: DISPLAY.productId,
        unitPrice: money(1200n, currency),
        quantity: 2,
      },
    ]);
    // The lines keep the price of pricing: the discount is one figure beside them.
    expect(some.ok && some.value.groups[0]?.lines[0]?.unitPrice).toEqual(money(1200n, currency));

    verdicts.clear();
    await view();
    expect(discountAsked).toHaveLength(2);
  });

  it('answers no included tax when it is unknown, and does not ask without a buyable line', async () => {
    const empty = await new ViewCart(gate, deps).execute(customerCtx, {});
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    includedTax = null;
    const unknown = await new ViewCart(gate, deps).execute(customerCtx, {});
    expect(taxAsked).toHaveLength(1);
    factsDown = true;
    const down = await new ViewCart(gate, deps).execute(customerCtx, {});

    expect(empty.ok && empty.value.includedTax).toBeNull();
    expect(unknown.ok && unknown.value.includedTax).toBeNull();
    expect(unknown.ok && unknown.value.lineCount).toBe(1);
    expect(down.ok && down.value.includedTax).toBeNull();
    expect(taxAsked).toHaveLength(1);
  });

  it("never asks for the tax for the assistant's cart", async () => {
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    const seen = await new ViewAssistantCart(gate, deps).execute(customerCtx, {});
    expect(seen.ok).toBe(true);
    expect(taxAsked).toEqual([]);
  });

  it("shows each line's name, label and image and the seller's store name", async () => {
    const add = new AddItem(gate, deps);
    await add.execute(customerCtx, { ...line, quantity: 1 });
    await add.execute(customerCtx, { offerId: OFFER_B, variantId: VARIANT, quantity: 1 });

    const viewed = await new ViewCart(gate, deps).execute(customerCtx, {});

    const group = viewed.ok ? viewed.value.groups[0]! : undefined;
    expect(group?.sellerName).toBe('Halal Corner');
    expect(group?.storeSlug).toBe('halal-corner');
    expect(group?.storeLogo).toEqual(LOGO);
    expect(group?.lines.map((l) => l.display)).toEqual([DISPLAY, null]);
  });

  it('still shows the cart without names or images when the checks are down', async () => {
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    factsDown = true;

    const viewed = await new ViewCart(gate, deps).execute(customerCtx, {});

    const group = viewed.ok ? viewed.value.groups[0]! : undefined;
    expect(group?.sellerName).toBeNull();
    expect(group?.storeSlug).toBeNull();
    expect(group?.storeLogo).toBeNull();
    expect(group?.lines[0]).toMatchObject({ state: 'check-unavailable', display: null });
  });

  it('lowers an unbuyable line but refuses to raise it', async () => {
    const add = await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 5 });
    const lineId = add.ok ? add.value.lineId! : '';
    verdicts.clear();

    const lower = await new SetLineQuantity(gate, deps).execute(customerCtx, {
      lineId,
      quantity: 2,
    });
    const raise = await new SetLineQuantity(gate, deps).execute(customerCtx, {
      lineId,
      quantity: 4,
    });

    expect(lower.ok && lower.value.quantity).toBe(2);
    expect(!raise.ok && raise.error).toEqual({
      code: 'cart.offer-not-purchasable',
      reason: 'offer-unavailable',
    });
  });

  it('removes a line and answers not-found for an unknown one', async () => {
    const add = await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
    const lineId = add.ok ? add.value.lineId! : '';

    const removed = await new RemoveItem(gate, deps).execute(customerCtx, { lineId });
    const again = await new RemoveItem(gate, deps).execute(customerCtx, { lineId });

    expect(removed.ok).toBe(true);
    expect(!again.ok && again.error.code).toBe('cart.line-not-found');
  });

  it('shows an empty cart to a guest with a stale cookie and clears the cookie', async () => {
    const viewed = await new ViewGuestCart(gate, deps).execute(guestCtx, {
      token: new CryptoGuestTokens().issue().token,
    });

    expect(viewed.ok && viewed.value).toMatchObject({ lineCount: 0, cookie: { action: 'clear' } });
  });

  it('treats a malformed cookie as stale', async () => {
    const viewed = await new ViewGuestCart(gate, deps).execute(guestCtx, { token: '!' });

    expect(viewed.ok && viewed.value.cookie).toEqual({ action: 'clear' });
  });

  it('expires a guest cart seven days after its last change', async () => {
    const added = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 1,
      token: null,
      origin: ORIGIN,
    });
    const token = added.ok && added.value.cookie?.action === 'set' ? added.value.cookie.token : '';
    clock.set(T0.add({ hours: 24 * 7 + 1 }));

    const viewed = await new ViewGuestCart(gate, deps).execute(guestCtx, { token });

    expect(viewed.ok && viewed.value).toMatchObject({ lineCount: 0, cookie: { action: 'clear' } });
  });

  it('never lets one guest read or change the cart of another', async () => {
    const mine = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 1,
      token: null,
      origin: ORIGIN,
    });
    const lineId = mine.ok ? mine.value.lineId! : '';
    const stranger = new CryptoGuestTokens().issue().token;

    const removed = await new RemoveGuestItem(gate, deps).execute(guestCtx, {
      lineId,
      token: stranger,
      origin: ORIGIN,
    });

    expect(!removed.ok && removed.error.code).toBe('cart.line-not-found');
    expect([...carts.rows.values()][0]?.lines).toHaveLength(1);
  });

  it('moves a guest cart to a customer with none, and clears the cookie', async () => {
    const added = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 2,
      token: null,
      origin: ORIGIN,
    });
    const token = added.ok && added.value.cookie?.action === 'set' ? added.value.cookie.token : '';

    const merged = await new MergeGuestCart(gate, deps).execute(customerCtx, { guestToken: token });

    expect(merged.ok && merged.value).toMatchObject({ merged: true, cookie: { action: 'clear' } });
    const mine = await new ViewCart(gate, deps).execute(customerCtx, {});
    expect(mine.ok && mine.value.lineCount).toBe(1);
    const replay = await new MergeGuestCart(gate, deps).execute(customerCtx, { guestToken: token });
    expect(replay.ok && replay.value.merged).toBe(false);
  });

  it('merges into an existing customer cart: quantities add up and stay under the ceiling', async () => {
    await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: ceiling - 1 });
    const added = await new AddGuestItem(gate, deps).execute(guestCtx, {
      ...line,
      quantity: 3,
      token: null,
      origin: ORIGIN,
    });
    const token = added.ok && added.value.cookie?.action === 'set' ? added.value.cookie.token : '';

    const merged = await new MergeGuestCart(gate, deps).execute(customerCtx, { guestToken: token });

    expect(merged.ok && merged.value.clamped).toEqual([{ ...line, clamped: 'market-ceiling' }]);
    const mine = [...carts.rows.values()].find((c) => c.owner.kind === 'account');
    expect(mine?.lines[0]?.quantity).toBe(ceiling);
    const replay = await new MergeGuestCart(gate, deps).execute(customerCtx, { guestToken: token });
    expect(replay.ok && replay.value.merged).toBe(false);
  });

  it('keeps the account use cases for customers only', async () => {
    const asSeller = await new AddItem(gate, deps).execute(sellerCtx, { ...line, quantity: 1 });
    const asGuest = await new AddItem(gate, deps).execute(guestCtx, { ...line, quantity: 1 });

    expect(!asSeller.ok && asSeller.error.code).toBe('access.denied');
    expect(!asGuest.ok).toBe(true);
    expect(carts.rows.size).toBe(0);
  });

  it('gives ordering the lines with their verdicts, and fails closed when a check is down', async () => {
    const add = new AddItem(gate, deps);
    await add.execute(customerCtx, { ...line, quantity: 2 });
    await add.execute(customerCtx, { offerId: OFFER_B, variantId: VARIANT, quantity: 1 });
    const read = new ReadCheckoutLines(gate, deps);

    const lines = await read.execute(customerCtx, {});
    expect(
      lines.ok && lines.value.map((l) => [l.offerId, l.quantity, l.state, l.sellerId]),
    ).toEqual([
      [OFFER, 2, 'buyable', SELLER],
      [OFFER_B, 1, 'buyable', SELLER],
    ]);
    expect(lines.ok && lines.value[0]?.unitPrice).toEqual(money(1000n, currency));

    factsDown = true;
    const down = await read.execute(customerCtx, {});
    expect(down.ok && down.value.every((l) => l.state === 'check-unavailable')).toBe(true);
    expect(await read.execute(guestCtx, {})).toMatchObject({ ok: false });
  });

  describe('assistant cart reads (buyer assistant S1-B1)', () => {
    const VARIANT_B = id<'Variant'>(30);
    const SELLER_B = id<'Seller'>(31);
    const facade = () =>
      new CartAssistantFacadeImplementation(
        new ViewAssistantCart(gate, deps),
        new ReadAssistantOfferUnits(gate, deps),
      );

    it("answers the customer's own cart by store, with subtotals, the total and each line's max", async () => {
      verdicts.set(verdictKey({ offerId: OFFER_B, variantId: VARIANT }), {
        ...buyable(250n, { status: 'low', onlyLeft: 3 }),
        sellerId: SELLER_B,
      });
      const add = new AddItem(gate, deps);
      await add.execute(customerCtx, { ...line, quantity: 2 });
      await add.execute(customerCtx, { offerId: OFFER_B, variantId: VARIANT, quantity: 1 });
      minimums.set(SELLER_B, { kind: 'none' });

      const cart = await facade().ownCart(customerCtx);

      expect(cart.ok && cart.value.lineCount).toBe(2);
      expect(cart.ok && cart.value.total).toEqual(money(2250n, currency));
      expect(cart.ok && cart.value.groups.map((group) => group.subtotal)).toEqual([
        money(2000n, currency),
        money(250n, currency),
      ]);
      expect(cart.ok && cart.value.groups[0]?.lines[0]).toMatchObject({
        offerId: OFFER,
        variantId: VARIANT,
        productName: 'Lamb mince',
        variantLabel: '500 g',
        quantity: 2,
        state: 'buyable',
        unitPrice: money(1000n, currency),
        maxQuantity: ceiling,
      });
      expect(cart.ok && cart.value.groups[1]?.lines[0]?.maxQuantity).toBe(3);
    });

    it('answers an empty cart with no groups and no total', async () => {
      const cart = await facade().ownCart(customerCtx);
      expect(cart.ok && cart.value).toEqual({
        groups: [],
        lineCount: 0,
        maxLines: deps.policy.limits(market).maxLines,
        total: null,
      });
    });

    it('gives no max to a line that cannot be bought, and leaves its store out of the total', async () => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
      verdicts.set(verdictKey(line), {
        ...buyable(1000n),
        state: 'unavailable',
        reason: 'out-of-stock',
      });

      const cart = await facade().ownCart(customerCtx);

      expect(cart.ok && cart.value.groups[0]?.lines[0]?.maxQuantity).toBeNull();
      expect(cart.ok && cart.value.total).toBeNull();
    });

    it('refuses the cart to a guest and a seller, and never shows one customer another cart', async () => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
      for (const context of [guestCtx, sellerCtx]) {
        const refused = await facade().ownCart(context);
        expect(!refused.ok && refused.error.code).toBe(
          context === guestCtx ? 'access.unauthenticated' : 'access.denied',
        );
      }
      const other = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'customer',
          accountId: id<'Account'>(40),
          sessionId: id<'Session'>(41),
          sellerId: null,
        }),
        'cart-0040-abcd',
      );
      const theirs = await facade().ownCart(other);
      expect(theirs.ok && theirs.value.lineCount).toBe(0);
    });

    it('answers the units of an Offer that can be added, with price, label and max, to anyone', async () => {
      offerUnits = {
        sellerId: SELLER,
        productId: DISPLAY.productId,
        variantIds: [VARIANT, VARIANT_B],
      };
      verdicts.set(
        verdictKey({ offerId: OFFER, variantId: VARIANT_B }),
        buyable(1200n, { status: 'low', onlyLeft: 2 }),
      );
      for (const context of [guestCtx, customerCtx]) {
        const units = await facade().offerUnits(context, OFFER);
        expect(units.ok && units.value).toEqual({
          offerId: OFFER,
          sellerId: SELLER,
          sellerName: 'Halal Corner',
          productId: DISPLAY.productId,
          productName: 'Lamb mince',
          units: [
            {
              variantId: VARIANT,
              label: '500 g',
              unitPrice: money(1000n, currency),
              taxInclusive: true,
              maxQuantity: ceiling,
            },
            {
              variantId: VARIANT_B,
              label: '500 g',
              unitPrice: money(1200n, currency),
              taxInclusive: true,
              maxQuantity: 2,
            },
          ],
        });
      }
      // A read only: no cart was created or changed.
      expect(carts.rows.size).toBe(0);
    });

    it('leaves out a unit that cannot be bought, and refuses an Offer with none left', async () => {
      offerUnits = {
        sellerId: SELLER,
        productId: DISPLAY.productId,
        variantIds: [VARIANT, VARIANT_B],
      };
      const units = await facade().offerUnits(guestCtx, OFFER);
      expect(units.ok && units.value.units.map((unit) => unit.variantId)).toEqual([VARIANT]);

      verdicts.set(verdictKey(line), {
        ...buyable(1000n),
        state: 'unavailable',
        reason: 'out-of-stock',
      });
      const none = await facade().offerUnits(guestCtx, OFFER);
      expect(!none.ok && none.error.code).toBe('cart.offer-not-purchasable');
    });

    it('refuses a malformed id, an Offer that is not listed, and fails closed when a check is down', async () => {
      const malformed = await facade().offerUnits(guestCtx, 'not-an-id');
      expect(!malformed.ok && malformed.error.code).toBe('validation.failed');
      offerUnits = 'absent';
      const absent = await facade().offerUnits(guestCtx, OFFER);
      expect(!absent.ok && absent.error.code).toBe('cart.offer-not-purchasable');
      factsDown = true;
      const down = await facade().offerUnits(guestCtx, OFFER);
      expect(!down.ok && down.error.code).toBe('cart.check-unavailable');
      offerUnits = { sellerId: SELLER, productId: DISPLAY.productId, variantIds: [VARIANT] };
      factsDown = false;
      const throwing = new CartAssistantFacadeImplementation(
        { execute: () => Promise.reject(new Error('down')) } as unknown as ViewAssistantCart,
        { execute: () => Promise.reject(new Error('down')) } as unknown as ReadAssistantOfferUnits,
      );
      expect(await throwing.offerUnits(guestCtx, OFFER)).toEqual({
        ok: false,
        error: { code: 'cart.check-unavailable' },
      });
      expect(await throwing.ownCart(customerCtx)).toEqual({
        ok: false,
        error: { code: 'cart.check-unavailable' },
      });
    });

    it('answers at most ten units of one Offer', async () => {
      const many = Array.from({ length: 12 }, (_, index) => id<'Variant'>(100 + index));
      offerUnits = { sellerId: SELLER, productId: DISPLAY.productId, variantIds: many };
      for (const variantId of many) {
        verdicts.set(verdictKey({ offerId: OFFER, variantId }), buyable(500n));
      }
      const units = await facade().offerUnits(guestCtx, OFFER);
      expect(units.ok && units.value.units).toHaveLength(10);
    });
  });

  describe('saved for later (cart v4)', () => {
    const lineIdOf = async () => {
      const view = await new ViewCart(gate, deps).execute(customerCtx, {});
      return view.ok ? view.value.groups[0]!.lines[0]!.lineId : null;
    };
    const savedIdOf = async () => {
      const list = await new ViewSaved(gate, deps).execute(customerCtx, {});
      return list.ok ? list.value[0]!.savedId : null;
    };

    it('moves a cart line to the list and back, one of it, with its current price', async () => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 3 });

      const moved = await new SaveForLater(gate, deps).execute(customerCtx, {
        lineId: await lineIdOf(),
      });
      const list = await new ViewSaved(gate, deps).execute(customerCtx, {});
      const cartAfter = await new ViewCart(gate, deps).execute(customerCtx, {});

      expect(moved.ok).toBe(true);
      expect(cartAfter.ok && cartAfter.value.lineCount).toBe(0);
      expect(list.ok && list.value).toMatchObject([
        {
          offerId: OFFER,
          variantId: VARIANT,
          state: 'buyable',
          unitPrice: money(1000n, currency),
          display: DISPLAY,
          sellerName: 'Halal Corner',
        },
      ]);

      const back = await new MoveSavedToCart(gate, deps).execute(customerCtx, {
        savedId: await savedIdOf(),
      });
      expect(back.ok && back.value.quantity).toBe(1);
      expect(saved.rows.size).toBe(0);
    });

    it('keeps an item on the list when the cart refuses it, and removes one on request', async () => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
      await new SaveForLater(gate, deps).execute(customerCtx, { lineId: await lineIdOf() });
      verdicts.set(verdictKey(line), {
        ...buyable(1000n),
        state: 'unavailable',
        reason: 'out-of-stock',
      });
      const savedId = await savedIdOf();

      const refused = await new MoveSavedToCart(gate, deps).execute(customerCtx, { savedId });
      expect(refused).toMatchObject({
        ok: false,
        error: { code: 'cart.offer-not-purchasable', reason: 'out-of-stock' },
      });
      expect(saved.rows.size).toBe(1);

      expect((await new RemoveSaved(gate, deps).execute(customerCtx, { savedId })).ok).toBe(true);
      expect(await new RemoveSaved(gate, deps).execute(customerCtx, { savedId })).toMatchObject({
        ok: false,
        error: { code: 'cart.saved-not-found' },
      });
    });

    it('refuses a bad id, an unknown line, a full list, and every caller but the customer', async () => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });
      const save = new SaveForLater(gate, deps);

      expect(await save.execute(customerCtx, { lineId: 'x' })).toMatchObject({
        error: { code: 'validation.failed' },
      });
      expect(await save.execute(customerCtx, { lineId: id<'CartLine'>(0xdead) })).toMatchObject({
        error: { code: 'cart.line-not-found' },
      });
      for (let n = 0; n < MAX_SAVED_ITEMS; n += 1) {
        await saved.upsert(market, {
          id: id<'SavedItem'>(0x9000 + n),
          accountId: ACCOUNT,
          offerId: id<'Offer'>(0x8000 + n),
          variantId: VARIANT,
          savedAt: T0,
        });
      }
      expect(await save.execute(customerCtx, { lineId: await lineIdOf() })).toMatchObject({
        error: { code: 'cart.saved-full' },
      });
      // Nothing left the cart.
      expect(await lineIdOf()).not.toBeNull();
      expect(await new ViewSaved(gate, deps).execute(guestCtx, {})).toMatchObject({ ok: false });
      expect(await new ViewSaved(gate, deps).execute(sellerCtx, {})).toMatchObject({ ok: false });
      expect(
        await new RemoveSaved(gate, deps).execute(customerCtx, { savedId: 'nope' }),
      ).toMatchObject({ error: { code: 'validation.failed' } });
    });

    it("never shows or touches another customer's items", async () => {
      await saved.upsert(market, {
        id: id<'SavedItem'>(0x9999),
        accountId: id<'Account'>(0x77),
        offerId: OFFER,
        variantId: VARIANT,
        savedAt: T0,
      });

      const list = await new ViewSaved(gate, deps).execute(customerCtx, {});
      const remove = await new RemoveSaved(gate, deps).execute(customerCtx, {
        savedId: id<'SavedItem'>(0x9999),
      });
      const move = await new MoveSavedToCart(gate, deps).execute(customerCtx, {
        savedId: id<'SavedItem'>(0x9999),
      });

      expect(list.ok && list.value).toEqual([]);
      expect(remove).toMatchObject({ error: { code: 'cart.saved-not-found' } });
      expect(move).toMatchObject({ error: { code: 'cart.saved-not-found' } });
      expect(saved.rows.size).toBe(1);
    });

    it('purges the items last saved a year ago or more', async () => {
      const at = (days: number) => T0.subtract({ hours: days * 24 });
      for (const [n, days] of [
        [1, 366],
        [2, 364],
      ] as const) {
        await saved.upsert(market, {
          id: id<'SavedItem'>(0x9100 + n),
          accountId: ACCOUNT,
          offerId: id<'Offer'>(0x8100 + n),
          variantId: VARIANT,
          savedAt: at(days),
        });
      }
      const done = await new PurgeInactiveCarts(gate, { ...deps }).execute(
        testCallContext(market, 'system', 'cart-purge-abcd'),
        {},
      );

      expect(done.ok && done.value.savedItems).toBe(1);
      expect([...saved.rows.keys()]).toEqual([id<'SavedItem'>(0x9102)]);
    });
  });

  describe('minimum order per seller (cart design 6.4, 6.6; CRT-05)', () => {
    const minimum = (amount: bigint): SellerMinimum => ({
      kind: 'minimum',
      minimum: money(amount, currency),
    });
    const fill = async (quantity = 1) => {
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity });
    };
    const groupOf = async () => {
      const viewed = await new ViewCart(gate, deps).execute(customerCtx, {});
      return viewed.ok ? viewed.value.groups[0]! : undefined;
    };

    it('shows the explicit none as any amount, without a minimum', async () => {
      await fill();

      expect((await groupOf())?.minimumOrder).toEqual({ state: 'none', minimum: null });
    });

    it('is below-minimum with the public minimum while the subtotal is under it, then met', async () => {
      minimums.set(SELLER, minimum(2500n));
      await fill(2); // 2 x 1000

      expect((await groupOf())?.minimumOrder).toEqual({
        state: 'below-minimum',
        minimum: money(2500n, currency),
      });

      await fill(1); // 3 x 1000 reaches it; adding more clears the state
      expect((await groupOf())?.minimumOrder).toEqual({
        state: 'met',
        minimum: money(2500n, currency),
      });
    });

    it('meets a minimum equal to the subtotal exactly', async () => {
      minimums.set(SELLER, minimum(2000n));
      await fill(2);

      expect((await groupOf())?.minimumOrder.state).toBe('met');
    });

    it('counts only the buyable lines against the minimum', async () => {
      minimums.set(SELLER, minimum(1500n));
      await fill(1);
      await new AddItem(gate, deps).execute(customerCtx, {
        offerId: OFFER_B,
        variantId: VARIANT,
        quantity: 1,
      });
      // The 1000 line becomes unbuyable: only the 250 line counts.
      verdicts.set(verdictKey(line), {
        ...buyable(1000n),
        state: 'unavailable',
        reason: 'out-of-stock',
      });

      expect((await groupOf())?.minimumOrder.state).toBe('below-minimum');
    });

    it('is not-applicable for a group without a buyable line, and asks sellers nothing', async () => {
      await fill();
      verdicts.set(verdictKey(line), {
        ...buyable(1000n),
        state: 'unavailable',
        reason: 'out-of-stock',
      });

      expect((await groupOf())?.minimumOrder).toEqual({ state: 'not-applicable', minimum: null });
      expect(minimumCalls).toBe(0);
    });

    it.each([
      ['an absent minimum', (m: Map<Id<'Seller'>, SellerMinimum>) => m.delete(SELLER)],
      [
        'a minimum in another currency',
        (m: Map<Id<'Seller'>, SellerMinimum>) =>
          m.set(SELLER, {
            kind: 'minimum',
            minimum: money(2500n, currency === 'AUD' ? 'JPY' : 'AUD'),
          }),
      ],
    ])('fails closed on %s: check-unavailable, never none', async (_name, change) => {
      await fill();
      change(minimums);

      expect((await groupOf())?.minimumOrder).toEqual({
        state: 'check-unavailable',
        minimum: null,
      });
    });

    it('fails closed when the lines of one seller mix tax conventions', async () => {
      await fill();
      await new AddItem(gate, deps).execute(customerCtx, {
        offerId: OFFER_B,
        variantId: VARIANT,
        quantity: 1,
      });
      verdicts.set(verdictKey({ offerId: OFFER_B, variantId: VARIANT }), {
        ...buyable(250n),
        taxInclusive: false,
      });

      expect((await groupOf())?.minimumOrder.state).toBe('check-unavailable');
    });

    it('asks sellers once per read for all sellers of buyable lines', async () => {
      await fill();
      await groupOf();

      expect(minimumCalls).toBe(1);
    });

    it('lists only the seller below its minimum when two sellers share a cart', async () => {
      const SELLER_B = id<'Seller'>(40);
      minimums.set(SELLER, minimum(2500n));
      minimums.set(SELLER_B, minimum(200n));
      verdicts.set(verdictKey({ offerId: OFFER_B, variantId: VARIANT }), {
        ...buyable(250n),
        sellerId: SELLER_B,
      });
      await fill(2); // 2000 < 2500: below
      await new AddItem(gate, deps).execute(customerCtx, {
        offerId: OFFER_B,
        variantId: VARIANT,
        quantity: 1,
      }); // 250 >= 200: met

      const result = await new ReadCheckoutLines(gate, deps).execute(customerCtx, {});

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'cart.not-ready',
          sellers: [{ sellerId: SELLER, reason: 'below-minimum', minimum: money(2500n, currency) }],
        },
      });
    });

    it('refuses with check-unavailable when only the sellers read fails', async () => {
      await fill();
      minimums.clear();

      const result = await new ReadCheckoutLines(gate, deps).execute(customerCtx, {});

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'cart.not-ready',
          sellers: [{ sellerId: SELLER, reason: 'check-unavailable', minimum: null }],
        },
      });
    });

    it('maps cart.not-ready through the checkout facade as details.sellers, and others to check-unavailable', async () => {
      const facade = new CartCheckoutFacadeImplementation(
        new ReadCheckoutLines(gate, deps),
        new ClearOrderedLines(gate, deps),
      );
      minimums.set(SELLER, minimum(2500n));
      await fill(1);

      const notReady = await facade.checkoutLines(customerCtx);
      expect(notReady).toEqual({
        ok: false,
        error: {
          code: 'cart.not-ready',
          details: {
            sellers: [
              { sellerId: SELLER, reason: 'below-minimum', minimum: money(2500n, currency) },
            ],
          },
        },
      });
      expect(await facade.checkoutLines(guestCtx)).toMatchObject({
        ok: false,
        error: { code: 'cart.check-unavailable' },
      });
    });

    it('lets a ready cart through to ordering, and refuses with cart.not-ready and the sellers otherwise', async () => {
      const read = new ReadCheckoutLines(gate, deps);
      minimums.set(SELLER, minimum(2500n));
      await fill(2);

      const below = await read.execute(customerCtx, {});
      expect(below).toEqual({
        ok: false,
        error: {
          code: 'cart.not-ready',
          sellers: [{ sellerId: SELLER, reason: 'below-minimum', minimum: money(2500n, currency) }],
        },
      });

      minimums.delete(SELLER);
      const unknown = await read.execute(customerCtx, {});
      expect(unknown).toEqual({
        ok: false,
        error: {
          code: 'cart.not-ready',
          sellers: [{ sellerId: SELLER, reason: 'check-unavailable', minimum: null }],
        },
      });

      minimums.set(SELLER, minimum(2000n));
      expect((await read.execute(customerCtx, {})).ok).toBe(true);
    });
  });

  it('clears only the ordered units, for the system actor, and a repeat does nothing', async () => {
    const add = new AddItem(gate, deps);
    await add.execute(customerCtx, { ...line, quantity: 2 });
    await add.execute(customerCtx, { offerId: OFFER_B, variantId: VARIANT, quantity: 1 });
    const system = testCallContext(market, 'system', 'cart-0004-abcd');
    const clear = new ClearOrderedLines(gate, deps);

    const first = await clear.execute(system, { accountId: ACCOUNT, units: [line] });
    const again = await clear.execute(system, { accountId: ACCOUNT, units: [line] });
    const nobody = await clear.execute(system, { accountId: id<'Account'>(99), units: [line] });

    expect(first.ok && first.value.removed).toBe(1);
    expect(again.ok && again.value.removed).toBe(0);
    expect(nobody.ok && nobody.value.removed).toBe(0);
    expect([...carts.rows.values()][0]?.lines.map((l) => l.offerId)).toEqual([OFFER_B]);
    // Only the clear that removed a line marks the cart as ordered from (personalization 1c).
    expect([...carts.ordered.values()]).toEqual([[...carts.rows.values()][0]?.lastChangedAt]);
    expect(await clear.execute(customerCtx, { accountId: ACCOUNT, units: [line] })).toMatchObject({
      ok: false,
    });
  });
  describe('guest write rate limits', () => {
    const guestAdd = (token: string | null, origin: string | null = ORIGIN, offer = OFFER) =>
      new AddGuestItem(gate, deps).execute(guestCtx, {
        offerId: offer,
        variantId: VARIANT,
        quantity: 1,
        token,
        origin,
      });
    const counts = (kind: string): number[] =>
      [...counters.rows].filter(([key]) => key.split('|')[1] === kind).map(([, row]) => row.count);
    const tokenOf = (res: Awaited<ReturnType<typeof guestAdd>>): string =>
      res.ok && res.value.cookie?.action === 'set' ? res.value.cookie.token : '';

    it('counts a creation and a write per origin on the first add, and a cart write after it', async () => {
      const first = await guestAdd(null);
      const token = tokenOf(first);
      await guestAdd(token);

      expect(counts('guest.create.origin.60min')).toEqual([1]);
      expect(counts('guest.write.origin.15min')).toEqual([2]);
      expect(counts('guest.write.cart.15min')).toEqual([1]);
    });

    it('throttles the 31st creation of an origin with the rest of the window, other origins pass', async () => {
      for (let n = 0; n < 30; n += 1) expect((await guestAdd(null)).ok).toBe(true);
      clock.advance(Temporal.Duration.from({ minutes: 10 }));
      const refused = await guestAdd(null);

      expect(refused).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 3000 },
      });
      expect(carts.rows.size).toBe(30);
      expect((await guestAdd(null, '203.0.113.8')).ok).toBe(true);
    });

    it('keeps the creation count when the add is then refused, and calls no facade before the count', async () => {
      verdicts.clear();
      const refused = await guestAdd(null);

      expect(refused).toMatchObject({ ok: false, error: { code: 'cart.offer-not-purchasable' } });
      expect(counts('guest.create.origin.60min')).toEqual([1]);
      expect(carts.rows.size).toBe(0);

      for (let n = 0; n < 29; n += 1) await guestAdd(null);
      factCalls = 0;
      const throttled = await guestAdd(null);
      expect(throttled).toMatchObject({ ok: false, error: { code: 'request.throttled' } });
      expect(factCalls).toBe(0);
    });

    it('limits writes per origin (120) across carts, and per cart (60) on its own', async () => {
      const token = tokenOf(await guestAdd(null));
      for (let n = 0; n < 60; n += 1) expect((await guestAdd(token)).ok).toBe(true);
      const perCart = await guestAdd(token);
      expect(perCart).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 900 },
      });
      // Another cart of the same origin is not affected by the first cart's count.
      const other = tokenOf(await guestAdd(null));
      expect((await guestAdd(other)).ok).toBe(true);
      // The origin counter (120 per 15 minutes) is shared by all carts of that origin.
      const rows = [...counters.rows].filter(([key]) => key.includes('guest.write.origin.15min'));
      for (const [, row] of rows) row.count = 120;
      expect((await guestAdd(other)).ok).toBe(false);
    });

    it('counts set-quantity and remove, and a removed line is still counted', async () => {
      const token = tokenOf(await guestAdd(null));
      const lineId = [...carts.rows.values()][0]!.lines[0]!.id;
      await new SetGuestLineQuantity(gate, deps).execute(guestCtx, {
        lineId,
        quantity: 3,
        token,
        origin: ORIGIN,
      });
      await new RemoveGuestItem(gate, deps).execute(guestCtx, { lineId, token, origin: ORIGIN });

      expect(counts('guest.write.cart.15min')).toEqual([2]);
      expect(counts('guest.write.origin.15min')).toEqual([3]);
      expect(counts('guest.create.origin.60min')).toEqual([1]);
    });

    it('restarts the window when it has ended', async () => {
      for (let n = 0; n < 31; n += 1) await guestAdd(null);
      clock.advance(Temporal.Duration.from({ minutes: 61 }));

      expect((await guestAdd(null)).ok).toBe(true);
    });

    it('fails closed with access.unavailable and writes nothing when the store or the origin is missing', async () => {
      counters.failing = true;
      const down = await guestAdd(null);
      counters.failing = false;
      const noOrigin = await guestAdd(null, null);

      expect(down).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(noOrigin).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(carts.rows.size).toBe(0);
      expect(counters.rows.size).toBe(0);
      expect(factCalls).toBe(0);
    });

    it('never stores the origin or the raw token in a counter key, and leaves reads and merges uncounted', async () => {
      const token = tokenOf(await guestAdd(null));
      await new ViewGuestCart(gate, deps).execute(guestCtx, { token });
      await new MergeGuestCart(gate, deps).execute(customerCtx, { guestToken: token });
      await new AddItem(gate, deps).execute(customerCtx, { ...line, quantity: 1 });

      const keys = [...counters.rows.keys()].join(' ');
      expect(keys).not.toContain(ORIGIN);
      expect(keys).not.toContain(token);
      expect(counts('guest.write.origin.15min')).toEqual([1]);
    });
  });

  describe('purge-inactive', () => {
    const system = testCallContext(market, 'system', 'cart-0009-abcd');
    const DAY = 24 * 60 * 60 * 1000;
    const cart = (
      n: number,
      owner: CartState['owner'],
      ageDays: number,
      status: CartState['status'] = 'active',
    ): CartState => ({
      id: id<'Cart'>(0x500 + n),
      marketId: market.marketId,
      owner,
      status,
      lastChangedAt: T0.subtract({ milliseconds: Math.round(ageDays * DAY) }),
      mergedIntoCartId: status === 'merged' ? id<'Cart'>(0x900) : null,
      mergedAt: status === 'merged' ? T0 : null,
      version: 1,
      createdAt: T0.subtract({ milliseconds: 100 * DAY }),
      lines: [],
    });
    const guest = (n: number): CartState['owner'] => ({ kind: 'guest', tokenHash: `h${n}` });
    const account = (n: number): CartState['owner'] => ({
      kind: 'account',
      accountId: id<'Account'>(0x700 + n),
    });
    const purge = () => new PurgeInactiveCarts(gate, { ...deps });

    it('deletes guest and merged carts after 7 days and account carts after 90, keeps fresh ones', async () => {
      for (const c of [
        cart(1, guest(1), 8),
        cart(2, guest(2), 6),
        cart(3, guest(3), 8, 'merged'),
        cart(4, account(4), 89),
        cart(5, account(5), 91),
      ]) {
        carts.rows.set(c.id, c);
      }

      const done = await purge().execute(system, {});

      expect(done.ok && done.value.carts).toBe(3);
      expect([...carts.rows.keys()].sort()).toEqual([id<'Cart'>(0x502), id<'Cart'>(0x504)].sort());
    });

    it('deletes in batches of 200, oldest first, up to the per-run cap, and prunes ended counters', async () => {
      for (let n = 0; n < 450; n += 1)
        carts.rows.set(`c${n}`, { ...cart(n, guest(n), 8 + n / 1000), id: `c${n}` as Id<'Cart'> });
      counters.rows.set('AU|guest.write.cart.15min|aa', {
        count: 3,
        windowStartedAt: T0.subtract({ minutes: 61 }),
      });
      counters.rows.set('AU|guest.write.cart.15min|bb', {
        count: 3,
        windowStartedAt: T0.subtract({ minutes: 10 }),
      });

      const done = await purge().execute(system, {});

      expect(done.ok && done.value).toEqual({ carts: 450, rateCounters: 1, savedItems: 0 });
      expect(carts.rows.size).toBe(0);
      expect([...counters.rows.keys()]).toEqual(['AU|guest.write.cart.15min|bb']);
    });

    it('does not report success when the counter prune or a batch fails', async () => {
      carts.rows.set('c1', { ...cart(1, guest(1), 8), id: 'c1' as Id<'Cart'> });
      counters.failing = true;
      expect(await purge().execute(system, {})).toEqual({
        ok: false,
        error: { code: 'cart.purge-failed' },
      });
      // The carts were still purged; only the prune failed.
      expect(carts.rows.size).toBe(0);
      counters.failing = false;
      carts.purgeInactive = () => Promise.reject(new Error('db down'));
      expect(await purge().execute(system, {})).toEqual({
        ok: false,
        error: { code: 'cart.purge-failed' },
      });
    });

    it('is for the system actor only', async () => {
      expect(await purge().execute(customerCtx, {})).toMatchObject({ ok: false });
      expect(await purge().execute(guestCtx, {})).toMatchObject({ ok: false });
    });
  });
});
