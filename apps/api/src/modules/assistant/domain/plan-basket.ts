import { addMoney, money, subtractMoney } from '@mondapac/shared-kernel';
import type { Money } from '@mondapac/shared-kernel';
import {
  UNIT_WORDS,
  normaliseText,
  parsePackSize,
  statesMultiPack,
  wantedMeasure,
  type BasketUnit,
  type Measure,
} from './pack-size';

/**
 * The basket planner (smart baskets design, sections 1 and 2): from a parsed shopping list and
 * what a search found for each line, it picks the products, the pack counts and the store, and
 * adds the totals. Pure and deterministic: the model only parses the list (text, quantity, unit);
 * every pick, price and total is computed here from the owning modules' answers, so none of them
 * can come from model text (ADR-0019 R1, R4; plan guardrail 1). Nothing here changes a cart.
 */

export type CartMode = 'multi-store' | 'single-store';
/**
 * `best-match`: the first result that fits the line. `cheapest` (stage 2, the economic basket):
 * of the results that fit, the lowest price per kilo, litre or item, with the usual pick kept
 * beside it so the buyer can keep their product.
 */
export type BasketGoal = 'best-match' | 'cheapest';

/** How much a line matters in budget mode: 1 must stay, 2 usual, 3 only if the budget allows. */
export type BasketPriority = 1 | 2 | 3;

/** One line of the buyer's list, as the model parsed it and `parsePlanBasket` checked it. */
export interface BasketItem {
  readonly text: string;
  /** More than 0; a whole number of packs when `unit` is null or `each`. */
  readonly quantity: number;
  readonly unit: BasketUnit | null;
  /** Budget mode only; absent means 2. */
  readonly priority?: BasketPriority;
}

/** One search result for a line, in the search's own order (best match first). */
export interface BasketCandidate {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly name: string;
  /** The buyer price of the Offer now (a "from" price when `priceFrom`); null when unreadable. */
  readonly price: Money | null;
  readonly priceFrom: boolean;
  readonly taxInclusive: boolean | null;
  /** The regular price while `price` is a special (pricing's answer through search); else null. */
  readonly regularPrice?: Money | null;
}

export interface BasketPlanInput {
  readonly items: readonly BasketItem[];
  /** `candidates[i]` are the search results for `items[i]`. */
  readonly candidates: readonly (readonly BasketCandidate[])[];
  readonly mode: CartMode;
  readonly goal: BasketGoal;
  /**
   * `cheapest` only: the most the buyer wants to spend, in the Market's currency. Lines are left
   * out, lowest priority and last in the list first, until the total fits.
   */
  readonly budget?: Money | null;
}

/** The most lines a list may have (the typed or pasted list of stage 1). */
export const MAX_BASKET_ITEMS = 40;
/** The most packs of one product a line asks for. */
export const MAX_PACKS = 99;
/** Options shown beside an uncertain line, and alternatives beside a found one. */
export const MAX_OPTIONS = 3;
export const MAX_ALTERNATIVES = 2;
/** Other stores offered in single-store mode. */
export const MAX_ALTERNATIVE_STORES = 3;

/** A product the buyer may pick for a line, with the packs it would take when that is known. */
export interface BasketOption {
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly name: string;
  readonly price: Money;
  readonly priceFrom: boolean;
  readonly taxInclusive: boolean | null;
  /** Packs of this product for the wish; null when the pack size is unknown (buyer chooses). */
  readonly quantity: number | null;
  readonly sizeNote: SizeNote | null;
  /** The sell unit to add (see `attachSellUnits`); null until read, or when none matches the price. */
  readonly variantId: string | null;
  /** The most one cart line of that unit may hold now; null when unknown. */
  readonly maxQuantity: number | null;
}

/** `exact`: the packs add up to the wish; `larger`: the buyer gets a bit more than asked. */
export type SizeNote = 'exact' | 'larger';

/**
 * Why the economic pick of a line differs from the usual one: `bigger-pack` (more per pack, less
 * per kilo or litre), `special` (the price is a special now), `substitute` (another product than
 * the usual pick), `cheaper-store` (the same product from another store).
 */
export type EconomyReason = 'bigger-pack' | 'special' | 'substitute' | 'cheaper-store';
export const ECONOMY_REASONS: readonly EconomyReason[] = [
  'bigger-pack',
  'special',
  'substitute',
  'cheaper-store',
];

/** The price of one kilo, one litre or one item of a line, rounded to the minor unit. */
export interface UnitPrice {
  readonly price: Money;
  readonly per: 'kg' | 'l' | 'each';
}

/** The economic facts of a line (`cheapest` goal only). */
export interface LineEconomy {
  readonly reasons: readonly EconomyReason[];
  /** Null when the pack size of the pick is not known. */
  readonly unitPrice: UnitPrice | null;
  /** The pick `best-match` would have made, for "keep my brand"; null when it is this pick. */
  readonly usual: BasketOption | null;
}

/** A line the budget left out, with what it would have cost. */
export interface OverBudgetLine {
  readonly itemIndex: number;
  readonly text: string;
  readonly lineTotal: Money;
}

export interface BasketBudget {
  readonly limit: Money;
  /** False when even the lines of priority 1 cost more than the limit (they are kept). */
  readonly within: boolean;
  readonly left: readonly OverBudgetLine[];
}

export interface BasketLine {
  readonly itemIndex: number;
  readonly text: string;
  readonly offerId: string;
  readonly productId: string;
  readonly sellerId: string;
  readonly name: string;
  /** Packs. */
  readonly quantity: number;
  /** The price of one pack. */
  readonly price: Money;
  readonly lineTotal: Money;
  readonly priceFrom: boolean;
  readonly taxInclusive: boolean | null;
  readonly sizeNote: SizeNote | null;
  /** The sell unit to add (see `attachSellUnits`); null until read, or when none matches the price. */
  readonly variantId: string | null;
  /** The most one cart line of that unit may hold now; null when unknown. */
  readonly maxQuantity: number | null;
  /** Up to two other products that fit this line, for the buyer's swap. */
  readonly alternatives: readonly BasketOption[];
  /** `cheapest` goal only; null for `best-match`. */
  readonly economy: LineEconomy | null;
}

export interface BasketStore {
  readonly sellerId: string;
  readonly sellerName: string | null;
  readonly lines: readonly BasketLine[];
  readonly subtotal: Money;
  /** True when a line is a "from" price, so the subtotal is the lowest it can be. */
  readonly subtotalIsFrom: boolean;
}

export interface UncertainLine {
  readonly itemIndex: number;
  readonly text: string;
  readonly options: readonly BasketOption[];
}

export interface NotFoundLine {
  readonly itemIndex: number;
  readonly text: string;
  /** `not-in-store`: other stores have it, the chosen one (single-store) does not. */
  readonly reason: 'not-found' | 'not-in-store';
}

export interface AlternativeStore {
  readonly sellerId: string;
  readonly sellerName: string | null;
  /** How many lines of the list this store covers, of `BasketProposal.itemCount`. */
  readonly covered: number;
  readonly total: Money;
}

export interface BasketProposal {
  readonly mode: CartMode;
  readonly goal: BasketGoal;
  readonly itemCount: number;
  readonly stores: readonly BasketStore[];
  readonly uncertain: readonly UncertainLine[];
  readonly notFound: readonly NotFoundLine[];
  /** Single-store mode only: the next best stores (coverage, then total). */
  readonly alternativeStores: readonly AlternativeStore[];
  /** The sum of the store subtotals; null when nothing was picked. */
  readonly total: Money | null;
  readonly totalIsFrom: boolean;
  /**
   * `cheapest` goal only: the total of the usual picks of the same lines, and how much less the
   * economic total is (null when it is not less, or a "from" price is in either).
   */
  readonly usualTotal: Money | null;
  readonly savings: Money | null;
  /** Budget mode only. */
  readonly budget: BasketBudget | null;
  /**
   * Delivery fees and minimum orders are not read here: the storefront shows them at checkout.
   * Always true until a read of them is published to this module.
   */
  readonly deliveryShownAtCheckout: true;
}

type Fit = {
  readonly auto: boolean;
  readonly quantity: number | null;
  readonly sizeNote: SizeNote | null;
  /** The size of one pack when the name states it; null for a count or an unknown size. */
  readonly pack: Measure | null;
  /** What the packs add up to (a count for a count wish); null when `quantity` is null. */
  readonly delivered: Measure | null;
};

const UNKNOWN_FIT: Fit = Object.freeze({
  auto: false,
  quantity: null,
  sizeNote: null,
  pack: null,
  delivered: null,
});

const NOISE = /[^\p{L}\p{N}]+/u;

/** The words of a line that a product name must contain: no numbers (the size is read apart). */
export function tokensOf(text: string): readonly string[] {
  return normaliseText(text)
    .split(NOISE)
    .filter((token) => token.length >= 2 && !/^\d+$/.test(token) && !UNIT_WORDS.has(token));
}

/** One word of a line against one word of a name: equal, or a plural of it ("egg", "eggs"; "برنج", "برنج‌ها"). */
function sameWord(token: string, word: string): boolean {
  if (word === token) return true;
  if (token.length >= 4 && token.endsWith('y') && word === `${token.slice(0, -1)}ies`) return true;
  if (word.length >= 4 && word.endsWith('y') && token === `${word.slice(0, -1)}ies`) return true;
  for (const ending of ['s', 'es', 'ها', 'های']) {
    if (word === token + ending || (token.length >= 4 && token === word + ending)) return true;
  }
  return false;
}

// Whole words only ("tea" is not in "steak", "teak" or "teabags"): a product whose name only
// contains the word inside a longer one is an option for the buyer, never an automatic pick.
function nameMatches(tokens: readonly string[], name: string): boolean {
  if (tokens.length === 0) return false;
  const words = normaliseText(name).split(NOISE);
  return tokens.every((token) => words.some((word) => sameWord(token, word)));
}

/** How a product fits a wish: the packs it takes, or why it cannot be picked on its own. */
function fitOf(wanted: Measure, name: string, priceFrom: boolean): Fit | null {
  if (wanted.kind === 'count') {
    // "12 eggs" is not twelve cartons of "Eggs 12 pack": the buyer says which they mean.
    if (statesMultiPack(name)) return UNKNOWN_FIT;
    const packs = Math.max(1, Math.ceil(wanted.amount));
    return packs > MAX_PACKS
      ? null
      : {
          auto: true,
          quantity: packs,
          sizeNote: null,
          pack: null,
          delivered: { kind: 'count', amount: packs },
        };
  }
  const pack = parsePackSize(name);
  // With Variants at different prices the size is often the Variant: the buyer picks it.
  if (pack === null || priceFrom) return UNKNOWN_FIT;
  if (pack.kind !== wanted.kind) return null;
  const packs = Math.max(1, Math.ceil(wanted.amount / pack.amount));
  if (packs > MAX_PACKS) return null;
  const delivered = packs * pack.amount;
  return {
    auto: delivered <= wanted.amount * 2,
    quantity: packs,
    sizeNote: delivered === wanted.amount ? 'exact' : 'larger',
    pack,
    delivered: { kind: pack.kind, amount: delivered },
  };
}

interface Evaluated {
  readonly candidate: BasketCandidate & { readonly price: Money };
  readonly fit: Fit;
  readonly matches: boolean;
}

const optionOf = ({ candidate, fit }: Evaluated): BasketOption => ({
  offerId: candidate.offerId,
  productId: candidate.productId,
  sellerId: candidate.sellerId,
  sellerName: candidate.sellerName,
  name: candidate.name,
  price: candidate.price,
  priceFrom: candidate.priceFrom,
  taxInclusive: candidate.taxInclusive,
  quantity: fit.quantity,
  sizeNote: fit.sizeNote,
  variantId: null,
  maxQuantity: null,
});

const isPicked = (entry: Evaluated): boolean => entry.matches && entry.fit.auto;

/** Every usable result of one line, in the search's order; results in another currency are dropped. */
function evaluate(
  item: BasketItem,
  candidates: readonly BasketCandidate[],
  currency: string | null,
): readonly Evaluated[] {
  const tokens = tokensOf(item.text);
  const wanted = wantedMeasure(item.quantity, item.unit);
  const seen = new Set<string>();
  const out: Evaluated[] = [];
  for (const candidate of candidates) {
    if (candidate.price === null || candidate.price.currency !== currency) continue;
    if (candidate.price.amount <= 0n || seen.has(candidate.offerId)) continue;
    seen.add(candidate.offerId);
    const fit = fitOf(wanted, candidate.name, candidate.priceFrom);
    if (fit === null) continue;
    out.push({
      candidate: candidate as BasketCandidate & { readonly price: Money },
      fit,
      matches: nameMatches(tokens, candidate.name),
    });
  }
  return out;
}

const lineTotalOf = (entry: Evaluated): Money =>
  money(
    entry.candidate.price.amount * BigInt(entry.fit.quantity ?? 1),
    entry.candidate.price.currency,
  );

const isSpecial = (candidate: BasketCandidate & { readonly price: Money }): boolean =>
  candidate.regularPrice != null &&
  candidate.regularPrice.currency === candidate.price.currency &&
  candidate.regularPrice.amount > candidate.price.amount;

/** -1 when `a` costs less per gram, millilitre or item than `b`, 1 when more, 0 when the same. */
function compareUnitCost(a: Evaluated, b: Evaluated): -1 | 0 | 1 {
  const left = lineTotalOf(a).amount * BigInt(b.fit.delivered!.amount);
  const right = lineTotalOf(b).amount * BigInt(a.fit.delivered!.amount);
  return left < right ? -1 : left > right ? 1 : 0;
}

/**
 * The pick of a line for a goal, from the entries that may be picked on their own: the first in
 * the search's order for `best-match`; for `cheapest` the lowest price per unit, then the lower
 * line total, then the search's order. Every entry compared has the same kind of measure (the
 * fit checks it against the wish), so the comparison is exact (whole numbers only).
 */
function choose(pool: readonly Evaluated[], goal: BasketGoal): Evaluated | null {
  const picks = pool.filter(isPicked);
  if (picks.length === 0) return null;
  if (goal === 'best-match') return picks[0]!;
  return picks.reduce((best, entry) => {
    const byUnit = compareUnitCost(entry, best);
    if (byUnit !== 0) return byUnit < 0 ? entry : best;
    return lineTotalOf(entry).amount < lineTotalOf(best).amount ? entry : best;
  });
}

/** Half up, whole numbers only: `numerator / denominator` in minor units. */
const divideRounded = (numerator: bigint, denominator: bigint): bigint =>
  (numerator * 2n + denominator) / (denominator * 2n);

function unitPriceOf(entry: Evaluated): UnitPrice | null {
  const delivered = entry.fit.delivered;
  if (delivered === null || delivered.amount <= 0) return null;
  const total = lineTotalOf(entry);
  const per = delivered.kind === 'mass' ? 'kg' : delivered.kind === 'volume' ? 'l' : 'each';
  const scale = delivered.kind === 'count' ? 1n : 1000n;
  return {
    price: money(divideRounded(total.amount * scale, BigInt(delivered.amount)), total.currency),
    per,
  };
}

function economyOf(pick: Evaluated, usual: Evaluated): LineEconomy {
  const reasons = new Set<EconomyReason>();
  const same = pick.candidate.offerId === usual.candidate.offerId;
  if (!same) {
    if (pick.candidate.productId !== usual.candidate.productId) reasons.add('substitute');
    else if (pick.candidate.sellerId !== usual.candidate.sellerId) reasons.add('cheaper-store');
    const [mine, theirs] = [pick.fit.pack, usual.fit.pack];
    if (
      mine !== null &&
      theirs !== null &&
      mine.kind === theirs.kind &&
      mine.amount > theirs.amount
    ) {
      reasons.add('bigger-pack');
    }
  }
  if (isSpecial(pick.candidate)) reasons.add('special');
  return {
    reasons: ECONOMY_REASONS.filter((reason) => reasons.has(reason)),
    unitPrice: unitPriceOf(pick),
    usual: same ? null : optionOf(usual),
  };
}

function lineOf(
  itemIndex: number,
  item: BasketItem,
  pick: Evaluated,
  rest: readonly Evaluated[],
  usual: Evaluated | null = null,
): BasketLine {
  const { candidate, fit } = pick;
  const quantity = fit.quantity ?? 1;
  const alternatives = rest
    .filter(
      (entry) =>
        isPicked(entry) &&
        entry.candidate.offerId !== candidate.offerId &&
        entry.candidate.offerId !== usual?.candidate.offerId,
    )
    .slice(0, MAX_ALTERNATIVES)
    .map(optionOf);
  return {
    itemIndex,
    text: item.text,
    offerId: candidate.offerId,
    productId: candidate.productId,
    sellerId: candidate.sellerId,
    name: candidate.name,
    quantity,
    price: candidate.price,
    lineTotal: money(candidate.price.amount * BigInt(quantity), candidate.price.currency),
    priceFrom: candidate.priceFrom,
    taxInclusive: candidate.taxInclusive,
    sizeNote: fit.sizeNote,
    variantId: null,
    maxQuantity: null,
    alternatives,
    economy: usual === null ? null : economyOf(pick, usual),
  };
}

function storeOf(
  sellerId: string,
  sellerName: string | null,
  lines: readonly BasketLine[],
): BasketStore {
  const subtotal = lines.map((line) => line.lineTotal).reduce((sum, next) => addMoney(sum, next));
  return {
    sellerId,
    sellerName,
    lines,
    subtotal,
    subtotalIsFrom: lines.some((line) => line.priceFrom),
  };
}

/** The currency of the list: the first readable price (a Market has one currency). */
function currencyOf(candidates: readonly (readonly BasketCandidate[])[]): string | null {
  for (const results of candidates) {
    for (const candidate of results) if (candidate.price !== null) return candidate.price.currency;
  }
  return null;
}

/**
 * The basket for a parsed list. A line is *found* when a result carries every word of the line and
 * its pack size fits the wish (or the wish is a count); *uncertain* when results exist but none is
 * a clear fit (up to three options for the buyer); *not found* otherwise. In `multi-store` mode
 * each line takes its best result from any store; in `single-store` mode one store is chosen by
 * coverage, then total, and the next best stores are offered. The result depends only on the
 * input: the same list and results always give the same basket.
 */
export function planBasket(input: BasketPlanInput): BasketProposal {
  const { items, mode, goal } = input;
  const currency = currencyOf(input.candidates);
  const evaluated = items.map((item, index) =>
    evaluate(item, input.candidates[index] ?? [], currency),
  );

  const uncertain: UncertainLine[] = [];
  const notFound: NotFoundLine[] = [];
  const found = new Map<
    number,
    { line: BasketLine; sellerId: string; sellerName: string | null; usualTotal: Money }
  >();
  let alternativeStores: AlternativeStore[] = [];

  const leftOver = (index: number, pool: readonly Evaluated[], reason: NotFoundLine['reason']) => {
    const options = pool.slice(0, MAX_OPTIONS).map(optionOf);
    if (options.length > 0) uncertain.push({ itemIndex: index, text: items[index]!.text, options });
    else notFound.push({ itemIndex: index, text: items[index]!.text, reason });
  };

  /** The line of the goal's pick, with the usual pick beside it for `cheapest`. */
  const pickFor = (
    index: number,
    pool: readonly Evaluated[],
  ): { line: BasketLine; pick: Evaluated; usual: Evaluated } | null => {
    const pick = choose(pool, goal);
    if (pick === null) return null;
    const usual = goal === 'cheapest' ? choose(pool, 'best-match')! : pick;
    const line = lineOf(index, items[index]!, pick, pool, goal === 'cheapest' ? usual : null);
    return { line, pick, usual };
  };

  if (mode === 'multi-store') {
    items.forEach((_, index) => {
      const pool = evaluated[index]!;
      const chosen = pickFor(index, pool);
      if (chosen === null) leftOver(index, pool, 'not-found');
      else {
        found.set(index, {
          line: chosen.line,
          sellerId: chosen.line.sellerId,
          sellerName: chosen.pick.candidate.sellerName,
          usualTotal: lineTotalOf(chosen.usual),
        });
      }
    });
  } else {
    // Coverage and total of every store that has at least one clear pick (the goal's pick of
    // that store's own results).
    const sellers = new Map<
      string,
      { covered: number; total: Money | null; name: string | null }
    >();
    items.forEach((_, index) => {
      const bySeller = new Map<string, Evaluated[]>();
      for (const entry of evaluated[index]!) {
        if (!isPicked(entry)) continue;
        const list = bySeller.get(entry.candidate.sellerId) ?? [];
        list.push(entry);
        bySeller.set(entry.candidate.sellerId, list);
      }
      for (const [sellerId, own] of bySeller) {
        const pick = choose(own, goal)!;
        const lineTotal = lineTotalOf(pick);
        const current = sellers.get(sellerId) ?? {
          covered: 0,
          total: null,
          name: own[0]!.candidate.sellerName,
        };
        sellers.set(sellerId, {
          covered: current.covered + 1,
          total: current.total === null ? lineTotal : addMoney(current.total, lineTotal),
          name: current.name,
        });
      }
    });
    const ranked = [...sellers.entries()].sort(
      ([idA, a], [idB, b]) =>
        b.covered - a.covered ||
        (a.total!.amount < b.total!.amount ? -1 : a.total!.amount > b.total!.amount ? 1 : 0) ||
        (idA < idB ? -1 : idA > idB ? 1 : 0),
    );
    const best = ranked[0];
    alternativeStores = ranked.slice(1, 1 + MAX_ALTERNATIVE_STORES).map(([sellerId, data]) => ({
      sellerId,
      sellerName: data.name,
      covered: data.covered,
      total: data.total!,
    }));
    items.forEach((_, index) => {
      const pool = evaluated[index]!;
      if (best === undefined) {
        leftOver(index, pool, 'not-found');
        return;
      }
      const [bestId, bestData] = best;
      const own = pool.filter((entry) => entry.candidate.sellerId === bestId);
      const chosen = pickFor(index, own);
      if (chosen !== null) {
        found.set(index, {
          line: chosen.line,
          sellerId: bestId,
          sellerName: bestData.name,
          usualTotal: lineTotalOf(chosen.usual),
        });
        return;
      }
      leftOver(index, own, pool.some(isPicked) ? 'not-in-store' : 'not-found');
    });
  }

  // Budget mode: leave lines out, lowest priority and last in the list first, until the total
  // fits; lines of priority 1 always stay (the budget then says it is not met).
  let budget: BasketBudget | null = null;
  const limit = input.budget ?? null;
  if (goal === 'cheapest' && limit !== null && limit.currency === currency && limit.amount > 0n) {
    const sumOf = () =>
      [...found.values()].reduce((sum, entry) => sum + entry.line.lineTotal.amount, 0n);
    let spent = sumOf();
    const left: OverBudgetLine[] = [];
    const order = [...found.keys()]
      .filter((index) => (items[index]!.priority ?? 2) > 1)
      .sort((a, b) => (items[b]!.priority ?? 2) - (items[a]!.priority ?? 2) || b - a);
    for (const index of order) {
      if (spent <= limit.amount) break;
      const entry = found.get(index)!;
      found.delete(index);
      spent -= entry.line.lineTotal.amount;
      left.push({ itemIndex: index, text: entry.line.text, lineTotal: entry.line.lineTotal });
    }
    budget = {
      limit,
      within: spent <= limit.amount,
      left: left.sort((a, b) => a.itemIndex - b.itemIndex),
    };
  }

  // Group the picked lines by store, in the order the list names them.
  const groups = new Map<string, { name: string | null; lines: BasketLine[] }>();
  for (const index of [...found.keys()].sort((a, b) => a - b)) {
    const entry = found.get(index)!;
    const group = groups.get(entry.sellerId) ?? { name: entry.sellerName, lines: [] };
    group.lines.push(entry.line);
    groups.set(entry.sellerId, group);
  }
  const stores = [...groups.entries()].map(([sellerId, group]) =>
    storeOf(sellerId, group.name, group.lines),
  );
  const total =
    stores.length === 0
      ? null
      : stores.map((store) => store.subtotal).reduce((sum, next) => addMoney(sum, next));
  const totalIsFrom = stores.some((store) => store.subtotalIsFrom);

  // The usual picks of the same lines, and the difference: server numbers only, never shown when
  // a "from" price makes either total a lower bound.
  let usualTotal: Money | null = null;
  let savings: Money | null = null;
  if (goal === 'cheapest' && total !== null) {
    usualTotal = [...found.values()]
      .map((entry) => entry.usualTotal)
      .reduce((sum, next) => addMoney(sum, next));
    const usualIsFrom = [...found.values()].some(
      (entry) => entry.line.priceFrom || entry.line.economy?.usual?.priceFrom === true,
    );
    if (!totalIsFrom && !usualIsFrom && usualTotal.amount > total.amount) {
      savings = subtractMoney(usualTotal, total);
    }
  }

  return {
    mode,
    goal,
    itemCount: items.length,
    stores,
    uncertain: uncertain.sort((a, b) => a.itemIndex - b.itemIndex),
    notFound: notFound.sort((a, b) => a.itemIndex - b.itemIndex),
    alternativeStores,
    total,
    totalIsFrom,
    usualTotal,
    savings,
    budget,
    deliveryShownAtCheckout: true,
  };
}

/**
 * Whether every line of a list is the buyer's own words: each word of each line (units and
 * numbers aside) appears in what the buyer wrote in this conversation. A line the model made up
 * or took from a seller's text fails, so the card never shows model text (ADR-0019 R1, R9).
 */
export function linesAreBuyersOwn(
  items: readonly BasketItem[],
  buyerTexts: readonly string[],
): boolean {
  const words = normaliseText(buyerTexts.join('\n')).split(NOISE);
  return items.every((item) => {
    // Every word of any length, so single letters cannot hide a word from the check.
    const lineWords = normaliseText(item.text)
      .split(NOISE)
      .filter((word) => word !== '' && !/^\d+$/.test(word) && !UNIT_WORDS.has(word));
    return (
      tokensOf(item.text).length > 0 &&
      lineWords.every((token) =>
        words.some((word) => sameWord(token, word) || sameWord(word, token)),
      )
    );
  });
}

/**
 * Words and signs that make a number a budget: a currency sign, code or name right beside it, or a
 * budget word just before it ("under $150", "budget 80", "۱۵۰ دلار", "زیر ۲۰۰"). "2 kg rice" is not one.
 */
const MONEY_AFTER = /^\s*(?:\$|dollars?\b|bucks\b|aud\b|nzd\b|usd\b|eur\b|€|£|دلار|تومان|ریال)/u;
const MONEY_BEFORE =
  /(?:\$|€|£|\b(?:aud|nzd|usd|eur)|\b(?:budget|under|below|less than|up to|max(?:imum)?|no more than|at most|within)|بودجه|زیر|کمتر از|حداکثر|تا سقف)\s*$/u;

/**
 * Whether a budget is an amount the buyer wrote in this conversation, next to a currency or a
 * budget word ("under $150", "۱۵۰ دلار", "budget 150.00"): the model may only carry it over,
 * never make one up or take another number of the list (a quantity) for it.
 */
export function budgetIsBuyersOwn(budget: number, buyerTexts: readonly string[]): boolean {
  for (const message of buyerTexts) {
    const text = normaliseText(message);
    for (const match of text.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)) {
      if (Number(match[0].replace(/,/g, '')) !== budget) continue;
      const start = match.index;
      const before = text.slice(Math.max(0, start - 16), start);
      const after = text.slice(start + match[0].length, start + match[0].length + 12);
      if (MONEY_BEFORE.test(before) || MONEY_AFTER.test(after)) return true;
    }
  }
  return false;
}

/** The currency of a plan's results (the first readable price), or null when none has one. */
export const planCurrencyOf = (
  candidates: readonly (readonly BasketCandidate[])[],
): string | null => currencyOf(candidates);
