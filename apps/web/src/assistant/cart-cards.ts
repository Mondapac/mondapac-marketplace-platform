// The cart cards of the buyer assistant (stage 1): a proposed cart change, the buyer's own cart and
// a planned shopping list. The server builds them from the cart's and the planner's own reads; the
// widget only checks and shows them, and changes the cart through the cart routes after a click
// (ADR-0019 R4). Every field is checked: a bad field drops the field or the card, never guesses.

import { id, isRecord, optionalMoney, text, whole, type CardMoney } from './card-values.ts';

export type CartMode = 'multi-store' | 'single-store';

/** The most units, lines and rows the widget takes from one card (the server's own caps are lower). */
const UNITS_MAX = 10;
const GROUPS_MAX = 20;
const LINES_MAX = 60;
const OPTIONS_MAX = 3;
const ROWS_MAX = 40;
const QUANTITY_MAX = 9999;

export interface CartActionUnit {
  readonly variantId: string;
  readonly label: string | null;
  readonly price: CardMoney | null;
  readonly taxInclusive: boolean | null;
  readonly maxQuantity: number | null;
  readonly lineId: string | null;
  readonly inCart: number | null;
  readonly addable: number | null;
}

export interface CartAction {
  readonly kind: 'cart-action';
  readonly action: 'add' | 'set-quantity' | 'remove';
  readonly offerId: string;
  readonly productId: string | null;
  readonly sellerId: string | null;
  readonly sellerName: string | null;
  readonly name: string | null;
  readonly lineId: string | null;
  readonly currentQuantity: number | null;
  readonly quantity: number;
  readonly limited: boolean;
  readonly cartFull: boolean | null;
  readonly units: readonly CartActionUnit[];
  readonly cartMode: CartMode;
  /** single-store: the cart holds another store's lines; null means not known, never "safe". */
  readonly otherStore: boolean | null;
}

export interface CartSummaryLine {
  readonly lineId: string;
  readonly offerId: string;
  readonly variantId: string;
  readonly productId: string | null;
  readonly name: string | null;
  readonly variantLabel: string | null;
  readonly quantity: number;
  readonly state: 'buyable' | 'unavailable' | 'check-unavailable';
  readonly unitPrice: CardMoney | null;
  readonly maxQuantity: number | null;
}

export interface CartSummaryGroup {
  readonly sellerId: string | null;
  readonly sellerName: string | null;
  readonly subtotal: CardMoney | null;
  readonly minimumOrder: {
    readonly state: 'not-applicable' | 'none' | 'met' | 'below-minimum' | 'check-unavailable';
    readonly minimum: CardMoney | null;
  };
  readonly lines: readonly CartSummaryLine[];
}

export interface CartSummary {
  readonly kind: 'cart';
  readonly lineCount: number;
  readonly total: CardMoney | null;
  readonly groups: readonly CartSummaryGroup[];
}

export interface BasketOptionView {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly name: string;
  /** The sell unit the price is of; null while the server sends none (the line cannot be added). */
  readonly variantId: string | null;
  readonly price: CardMoney;
  readonly priceFrom: boolean;
  readonly taxInclusive: boolean | null;
  /** Packs for the wish; null when the pack size is unknown (the buyer chooses). */
  readonly quantity: number | null;
  readonly sizeNote: 'exact' | 'larger' | null;
  /** The most packs the buyer may add of this unit; null when the server sends none. */
  readonly maxQuantity: number | null;
}

/** Why an economic pick differs from the usual one (stage 2), in the server's fixed order. */
export type EconomyReason = 'bigger-pack' | 'special' | 'substitute' | 'cheaper-store';
const ECONOMY_REASONS: readonly EconomyReason[] = [
  'bigger-pack',
  'special',
  'substitute',
  'cheaper-store',
];

/** The economic facts of a line (goal `cheapest`): server numbers only. */
export interface LineEconomyView {
  readonly reasons: readonly EconomyReason[];
  /** The price of one kilo, litre or item; null when the server sends none. */
  readonly unitPrice: { readonly price: CardMoney; readonly per: 'kg' | 'l' | 'each' } | null;
  /** The usual pick, for "keep my brand"; null when the economic pick is the usual one. */
  readonly usual: BasketOptionView | null;
}

export interface BasketLineView extends BasketOptionView {
  readonly itemIndex: number;
  /** What the buyer wrote for this line (their own words, shown as text). */
  readonly wish: string;
  readonly lineTotal: CardMoney;
  readonly alternatives: readonly BasketOptionView[];
  /** Null for a best-match plan (or when the server sends none). */
  readonly economy: LineEconomyView | null;
}

export interface BasketStoreView {
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly lines: readonly BasketLineView[];
  readonly subtotal: CardMoney;
  readonly subtotalIsFrom: boolean;
}

/** Where a diet filter came from: the buyer's saved preferences, or this conversation. */
export type DietSource = 'profile' | 'conversation';

/**
 * The diet and allergy filter of a planned list (stage 5): codes and counts from the server, which
 * left out every product its recorded facts do not show to fit. The widget names the codes from
 * the Market's food words and always sends the buyer to the label.
 */
export interface BasketDietView {
  readonly allergens: readonly {
    readonly code: string;
    readonly level: 'allergy' | 'preference';
    readonly source: DietSource;
  }[];
  readonly diets: readonly { readonly code: string; readonly source: DietSource }[];
  readonly relaxed: readonly string[];
  readonly excludedNotRecorded: number;
  readonly excludedNotMatching: number;
  readonly profile: 'used' | 'none' | 'guest';
}

export interface BasketProposalView {
  readonly kind: 'basket-proposal';
  /** Null when no diet filter applied. */
  readonly diet: BasketDietView | null;
  readonly mode: CartMode;
  readonly itemCount: number;
  readonly stores: readonly BasketStoreView[];
  readonly uncertain: readonly {
    readonly itemIndex: number;
    readonly wish: string;
    readonly options: readonly BasketOptionView[];
  }[];
  readonly notFound: readonly {
    readonly itemIndex: number;
    readonly wish: string;
    readonly reason: 'not-found' | 'not-in-store';
  }[];
  readonly alternativeStores: readonly {
    readonly sellerId: string;
    readonly sellerName: string | null;
    readonly covered: number;
    readonly total: CardMoney;
  }[];
  readonly total: CardMoney | null;
  readonly totalIsFrom: boolean;
  readonly goal: 'best-match' | 'cheapest';
  /** Goal `cheapest`: how much less than the usual picks the planned list costs; else null. */
  readonly savings: CardMoney | null;
  /** Budget mode only. */
  readonly budget: {
    readonly limit: CardMoney;
    readonly within: boolean;
    readonly left: readonly { readonly itemIndex: number; readonly wish: string }[];
  } | null;
}

const mode = (value: unknown): CartMode | null =>
  value === 'multi-store' || value === 'single-store' ? value : null;

const flag = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null);

const list = (value: unknown, max: number): readonly unknown[] =>
  Array.isArray(value) ? (value as unknown[]).slice(0, max) : [];

function unitOf(raw: unknown): CartActionUnit | null {
  if (!isRecord(raw)) return null;
  const variantId = id(raw.variantId);
  if (!variantId) return null;
  const price = optionalMoney(raw.price);
  const lineId = raw.lineId === null || raw.lineId === undefined ? null : id(raw.lineId);
  // A line id that is not one drops the unit: a click would otherwise address the wrong thing.
  if (raw.lineId !== null && raw.lineId !== undefined && lineId === null) return null;
  return {
    variantId,
    label: text(raw.label, 80),
    price: price ?? null,
    taxInclusive: flag(raw.taxInclusive),
    maxQuantity: whole(raw.maxQuantity, 0, QUANTITY_MAX),
    lineId,
    inCart: whole(raw.inCart, 0, QUANTITY_MAX),
    addable: whole(raw.addable, 0, QUANTITY_MAX),
  };
}

export function cartActionOf(card: Record<string, unknown>): CartAction | null {
  const action = card.action;
  if (action !== 'add' && action !== 'set-quantity' && action !== 'remove') return null;
  const offerId = id(card.offerId);
  const cartMode = mode(card.cartMode);
  if (!offerId || !cartMode) return null;
  const units = list(card.units, UNITS_MAX).flatMap((raw) => {
    const unit = unitOf(raw);
    return unit ? [unit] : [];
  });
  if (units.length === 0 || units.length !== list(card.units, UNITS_MAX).length) return null;
  const lineId = card.lineId === null || card.lineId === undefined ? null : id(card.lineId);
  if (action !== 'add' && lineId === null) return null;
  const quantity = whole(card.quantity, 0, QUANTITY_MAX);
  if (quantity === null || (action !== 'remove' && quantity < 1)) return null;
  const nullableId = (value: unknown) => (value === null || value === undefined ? null : id(value));
  return {
    kind: 'cart-action',
    action,
    offerId,
    productId: nullableId(card.productId),
    sellerId: nullableId(card.sellerId),
    sellerName: text(card.sellerName, 120),
    name: text(card.name, 200),
    lineId,
    currentQuantity: whole(card.currentQuantity, 0, QUANTITY_MAX),
    quantity,
    limited: card.limited === true,
    cartFull: flag(card.cartFull),
    units,
    cartMode,
    // Anything but an explicit false means the widget must read the cart before it adds (never "safe").
    otherStore: cartMode === 'multi-store' ? false : flag(card.otherStore),
  };
}

const MIN_STATES = ['not-applicable', 'none', 'met', 'below-minimum', 'check-unavailable'] as const;
const LINE_STATES = ['buyable', 'unavailable', 'check-unavailable'] as const;

export function cartSummaryOf(card: Record<string, unknown>): CartSummary | null {
  const lineCount = whole(card.lineCount, 0, 10_000);
  if (lineCount === null || !Array.isArray(card.groups)) return null;
  const total = optionalMoney(card.total);
  if (total === undefined) return null;
  const groups: CartSummaryGroup[] = [];
  for (const raw of list(card.groups, GROUPS_MAX)) {
    if (!isRecord(raw) || !isRecord(raw.minimumOrder) || !Array.isArray(raw.lines)) return null;
    const state = MIN_STATES.find((s) => s === (raw.minimumOrder as Record<string, unknown>).state);
    if (!state) return null;
    const lines: CartSummaryLine[] = [];
    for (const row of list(raw.lines, LINES_MAX)) {
      if (!isRecord(row)) return null;
      const lineId = id(row.lineId);
      const offerId = id(row.offerId);
      const variantId = id(row.variantId);
      const lineState = LINE_STATES.find((s) => s === row.state);
      const quantity = whole(row.quantity, 1, QUANTITY_MAX);
      if (!lineId || !offerId || !variantId || !lineState || quantity === null) return null;
      const unitPrice = optionalMoney(row.unitPrice);
      lines.push({
        lineId,
        offerId,
        variantId,
        productId: id(row.productId),
        name: text(row.name, 200),
        variantLabel: text(row.variantLabel, 80),
        quantity,
        state: lineState,
        unitPrice: unitPrice ?? null,
        maxQuantity: whole(row.maxQuantity, 0, QUANTITY_MAX),
      });
    }
    const subtotal = optionalMoney(raw.subtotal);
    const minimum = optionalMoney(raw.minimumOrder.minimum);
    groups.push({
      sellerId: id(raw.sellerId),
      sellerName: text(raw.sellerName, 120),
      subtotal: subtotal ?? null,
      minimumOrder: { state, minimum: minimum ?? null },
      lines,
    });
  }
  return { kind: 'cart', lineCount, total: total ?? null, groups };
}

function optionOf(raw: unknown): BasketOptionView | null {
  if (!isRecord(raw)) return null;
  const offerId = id(raw.offerId);
  const productId = id(raw.productId);
  const sellerId = id(raw.sellerId);
  const name = text(raw.name, 200);
  const price = optionalMoney(raw.price);
  if (!offerId || !productId || !sellerId || !name || price === null || price === undefined)
    return null;
  const sizeNote = raw.sizeNote === 'exact' || raw.sizeNote === 'larger' ? raw.sizeNote : null;
  return {
    offerId,
    productId,
    sellerId,
    sellerName: text(raw.sellerName, 120),
    name,
    variantId: id(raw.variantId),
    price,
    priceFrom: raw.priceFrom === true,
    taxInclusive: flag(raw.taxInclusive),
    quantity: whole(raw.quantity, 1, 99),
    sizeNote,
    maxQuantity: whole(raw.maxQuantity, 0, QUANTITY_MAX),
  };
}

/**
 * The economy of a line: null when absent; undefined when it is there but malformed (the card is
 * then refused, as for any other bad field of a line). Unknown reasons are dropped.
 */
function economyOf(value: unknown): LineEconomyView | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return undefined;
  const reasons = ECONOMY_REASONS.filter(
    (reason) => Array.isArray(value.reasons) && value.reasons.includes(reason),
  );
  let unitPrice: LineEconomyView['unitPrice'] = null;
  if (isRecord(value.unitPrice)) {
    const price = optionalMoney(value.unitPrice.price);
    const per = value.unitPrice.per;
    if (price && (per === 'kg' || per === 'l' || per === 'each')) unitPrice = { price, per };
  }
  const usual =
    value.usual === null || value.usual === undefined ? null : (optionOf(value.usual) ?? undefined);
  if (usual === undefined) return undefined;
  return { reasons, unitPrice, usual };
}

function optionsOf(value: unknown): BasketOptionView[] | null {
  const options: BasketOptionView[] = [];
  for (const raw of list(value, OPTIONS_MAX)) {
    const option = optionOf(raw);
    if (!option) return null;
    options.push(option);
  }
  return options;
}

/** A food code: lower-case words joined by dashes (the server's fixed lists). */
const FOOD_CODE = /^[a-z][a-z-]{0,39}$/;
const DIET_CODES_MAX = 40;
const EXCLUDED_MAX = 10_000;
const source = (value: unknown): DietSource | null =>
  value === 'profile' || value === 'conversation' ? value : null;
const code = (value: unknown): string | null =>
  typeof value === 'string' && FOOD_CODE.test(value) ? value : null;

/**
 * The diet filter of a basket card; undefined when it is there but out of shape (the whole card is
 * then dropped: a list that says it was filtered must never show unchecked).
 */
export function basketDietOf(value: unknown): BasketDietView | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || value.checkLabel !== true) return undefined;
  const allergens: BasketDietView['allergens'][number][] = [];
  for (const raw of list(value.allergens, DIET_CODES_MAX)) {
    if (!isRecord(raw)) return undefined;
    const at = code(raw.code);
    const from = source(raw.source);
    if (at === null || from === null) return undefined;
    if (raw.level !== 'allergy' && raw.level !== 'preference') return undefined;
    allergens.push({ code: at, level: raw.level, source: from });
  }
  const diets: BasketDietView['diets'][number][] = [];
  for (const raw of list(value.diets, DIET_CODES_MAX)) {
    if (!isRecord(raw)) return undefined;
    const at = code(raw.code);
    const from = source(raw.source);
    if (at === null || from === null) return undefined;
    diets.push({ code: at, source: from });
  }
  const relaxed: string[] = [];
  for (const raw of list(value.relaxed, DIET_CODES_MAX)) {
    const at = code(raw);
    if (at === null) return undefined;
    relaxed.push(at);
  }
  const excludedNotRecorded = whole(value.excludedNotRecorded, 0, EXCLUDED_MAX);
  const excludedNotMatching = whole(value.excludedNotMatching, 0, EXCLUDED_MAX);
  const profile = value.profile;
  if (excludedNotRecorded === null || excludedNotMatching === null) return undefined;
  if (profile !== 'used' && profile !== 'none' && profile !== 'guest') return undefined;
  return { allergens, diets, relaxed, excludedNotRecorded, excludedNotMatching, profile };
}

export function basketProposalOf(card: Record<string, unknown>): BasketProposalView | null {
  const proposal = card.proposal;
  if (!isRecord(proposal)) return null;
  const diet = basketDietOf(card.diet);
  if (diet === undefined) return null;
  const cartMode = mode(proposal.mode);
  const itemCount = whole(proposal.itemCount, 0, ROWS_MAX);
  if (!cartMode || itemCount === null) return null;
  const stores: BasketStoreView[] = [];
  for (const raw of list(proposal.stores, ROWS_MAX)) {
    if (!isRecord(raw)) return null;
    const sellerId = id(raw.sellerId);
    const subtotal = optionalMoney(raw.subtotal);
    if (!sellerId || !subtotal) return null;
    const lines: BasketLineView[] = [];
    for (const row of list(raw.lines, ROWS_MAX)) {
      const option = optionOf(row);
      if (!option || !isRecord(row)) return null;
      const lineTotal = optionalMoney(row.lineTotal);
      const index = whole(row.itemIndex, 0, ROWS_MAX);
      const alternatives = optionsOf(row.alternatives);
      const economy = economyOf(row.economy);
      if (option.quantity === null || !lineTotal || index === null || !alternatives) return null;
      if (economy === undefined) return null;
      lines.push({
        ...option,
        itemIndex: index,
        wish: text(row.text, 200) ?? option.name,
        lineTotal,
        alternatives,
        economy,
      });
    }
    stores.push({
      sellerId,
      sellerName: text(raw.sellerName, 120),
      lines,
      subtotal,
      subtotalIsFrom: raw.subtotalIsFrom === true,
    });
  }
  const uncertain: BasketProposalView['uncertain'][number][] = [];
  for (const raw of list(proposal.uncertain, ROWS_MAX)) {
    if (!isRecord(raw)) return null;
    const index = whole(raw.itemIndex, 0, ROWS_MAX);
    const options = optionsOf(raw.options);
    if (index === null || !options) return null;
    uncertain.push({ itemIndex: index, wish: text(raw.text, 200) ?? '', options });
  }
  const notFound: BasketProposalView['notFound'][number][] = [];
  for (const raw of list(proposal.notFound, ROWS_MAX)) {
    if (!isRecord(raw)) return null;
    const index = whole(raw.itemIndex, 0, ROWS_MAX);
    if (index === null || (raw.reason !== 'not-found' && raw.reason !== 'not-in-store'))
      return null;
    notFound.push({ itemIndex: index, wish: text(raw.text, 200) ?? '', reason: raw.reason });
  }
  const alternativeStores: BasketProposalView['alternativeStores'][number][] = [];
  for (const raw of list(proposal.alternativeStores, 3)) {
    if (!isRecord(raw)) return null;
    const sellerId = id(raw.sellerId);
    const total = optionalMoney(raw.total);
    const covered = whole(raw.covered, 0, ROWS_MAX);
    if (!sellerId || !total || covered === null) return null;
    alternativeStores.push({ sellerId, sellerName: text(raw.sellerName, 120), covered, total });
  }
  const total = optionalMoney(proposal.total);
  if (total === undefined) return null;
  const goal = proposal.goal === 'cheapest' ? 'cheapest' : 'best-match';
  const savings = goal === 'cheapest' ? (optionalMoney(proposal.savings) ?? null) : null;
  let budget: BasketProposalView['budget'] = null;
  if (goal === 'cheapest' && isRecord(proposal.budget)) {
    const limit = optionalMoney(proposal.budget.limit);
    const left: { itemIndex: number; wish: string }[] = [];
    for (const raw of list(proposal.budget.left, ROWS_MAX)) {
      if (!isRecord(raw)) return null;
      const index = whole(raw.itemIndex, 0, ROWS_MAX);
      if (index === null) return null;
      left.push({ itemIndex: index, wish: text(raw.text, 200) ?? '' });
    }
    if (!limit || typeof proposal.budget.within !== 'boolean') return null;
    budget = { limit, within: proposal.budget.within, left };
  }
  return {
    kind: 'basket-proposal',
    diet,
    mode: cartMode,
    itemCount,
    stores,
    uncertain,
    notFound,
    alternativeStores,
    total,
    totalIsFrom: proposal.totalIsFrom === true,
    goal,
    savings,
    budget,
  };
}

/** One of the three cart cards, or null when the card is another kind or fails its checks. */
export function cartCardOf(
  card: Record<string, unknown>,
): CartAction | CartSummary | BasketProposalView | null {
  if (card.kind === 'cart-action') return cartActionOf(card);
  if (card.kind === 'cart') return cartSummaryOf(card);
  if (card.kind === 'basket-proposal') return basketProposalOf(card);
  return null;
}
