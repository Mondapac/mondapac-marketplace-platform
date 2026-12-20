'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { foodOfOffer, productFoodOf, type ProductFood } from '../product/food-facts.ts';
import { foodMatchOf, type FoodMatch } from '../product/food-match.ts';
import { useFoodWords, useOwnFoodPreferences } from '../product/food-match-line.tsx';
import { foodTextsOf, sayFood, type FoodTexts } from '../product/food-texts.ts';
import type { FoodNames } from '../product/food-section.tsx';
import { unitOf } from './live-cart.ts';
import type { CartView } from './cart.ts';

// The cart's allergy warning (diet and allergen plan section 9, DA4): each line's Offer against the
// signed-in buyer's own food preferences. A line that clashes says why; a line without recorded
// allergen information says so; the top of the cart counts the lines that clash. The facts come
// from `/api/food-facts` (public, no session); the preferences stay in the browser. Nothing for
// guests, the sample store, a buyer without preferences, or while the Market hides food data.
// The words only report what the seller recorded and always send the buyer to the label.

/** The most Offers one read asks (the route's and the API's limit). */
const MAX_OFFERS = 50;

/** The Offer id of a cart line: a live key is `offerId:variantId`, a sample key is the Offer. */
export function offerIdOfLine(key: string, live: boolean): string | null {
  if (!live) return key;
  return unitOf(key)?.offerId ?? null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function wordsOf(value: unknown): Record<string, string> | null {
  if (!isRecord(value)) return null;
  const words: Record<string, string> = {};
  for (const [code, name] of Object.entries(value)) {
    if (typeof name !== 'string') return null;
    words[code] = name;
  }
  return words;
}

/** The names part of the route's answer, or null when it is not one. */
export function foodNamesOf(value: unknown): FoodNames | null {
  if (!isRecord(value)) return null;
  const allergens = wordsOf(value.allergens);
  const diets = wordsOf(value.diets);
  if (allergens === null || diets === null || !isRecord(value.groups)) return null;
  const groups: Record<string, readonly string[]> = {};
  for (const [code, members] of Object.entries(value.groups)) {
    if (!Array.isArray(members) || !members.every((m) => typeof m === 'string')) return null;
    groups[code] = members;
  }
  return { allergens, diets, groups, texts: foodTextsOf(value.texts) };
}

export type CartFoodRead =
  | { readonly kind: 'hidden' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'shown'; readonly food: ProductFood; readonly names: FoodNames };

/** The answer of `/api/food-facts` for the asked Offers; malformed is unavailable (fail closed). */
export function cartFoodOf(body: unknown, asked: readonly string[]): CartFoodRead {
  if (!isRecord(body)) return { kind: 'unavailable' };
  const read = productFoodOf(body.facts, '', asked);
  if (read.kind !== 'shown') return read;
  const names = foodNamesOf(body.names);
  return names === null ? { kind: 'unavailable' } : { kind: 'shown', food: read.food, names };
}

async function readPart(offerIds: readonly string[]): Promise<CartFoodRead> {
  try {
    const response = await fetch(`/api/food-facts?offerIds=${offerIds.join(',')}`, {
      // Public facts, but the cookies carry the buyer's language (the words come in it).
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return { kind: 'unavailable' };
    return cartFoodOf(await response.json(), offerIds);
  } catch {
    return { kind: 'unavailable' };
  }
}

/** Reads every Offer, 50 at a time; any part hidden or failing decides for the whole cart. */
async function readCartFood(offerIds: readonly string[]): Promise<CartFoodRead> {
  const parts: string[][] = [];
  for (let start = 0; start < offerIds.length; start += MAX_OFFERS) {
    parts.push(offerIds.slice(start, start + MAX_OFFERS));
  }
  const reads = await Promise.all(parts.map(readPart));
  if (reads.some((read) => read.kind === 'hidden')) return { kind: 'hidden' };
  const shown = reads.filter((read) => read.kind === 'shown');
  if (shown.length !== reads.length || shown[0] === undefined) return { kind: 'unavailable' };
  return {
    kind: 'shown',
    food: {
      offers: Object.assign({}, ...shown.map((read) => read.food.offers)) as ProductFood['offers'],
      panel: null,
      asked: shown.flatMap((read) => read.food.asked),
    },
    names: shown[0].names,
  };
}

/** What the cart shows: each line's match by line id, or one cart-wide state. */
export type CartFoodCheck =
  | { readonly kind: 'none' }
  /** The texts come with the facts: a failed read has none, so the site's own text shows. */
  | { readonly kind: 'unknown'; readonly texts?: FoodTexts }
  | {
      readonly kind: 'checked';
      readonly lines: ReadonlyMap<string, FoodMatch>;
      readonly names: FoodNames;
    };

/** Checks the cart's lines against the buyer's preferences; `none` while nothing applies. */
export function useCartFoodCheck(view: CartView | null): CartFoodCheck {
  const { live } = useStore();
  const lineIds = useMemo(
    () => view?.groups.flatMap((group) => group.lines.map((line) => line.id)) ?? [],
    [view],
  );
  const offerIds = useMemo(() => {
    const ids = lineIds
      .map((id) => offerIdOfLine(id, live))
      .filter((id): id is string => id !== null);
    return [...new Set(ids)];
  }, [lineIds, live]);
  const key = offerIds.join(',');

  // The answer with the Offers it was for: while a changed cart is read again, the lines of the
  // last answer keep their notes and a new line waits (no note rather than "can't check").
  const [answer, setAnswer] = useState<{ key: string; read: CartFoodRead } | null>(null);
  const read = answer?.read ?? 'loading';
  const settled = answer?.key === key;
  useEffect(() => {
    if (key === '') {
      setAnswer({ key, read: { kind: 'hidden' } });
      return;
    }
    let current = true;
    void readCartFood(key.split(',')).then((next) => {
      if (current) setAnswer({ key, read: next });
    });
    return () => {
      current = false;
    };
  }, [key]);

  const preferences = useOwnFoodPreferences(read !== 'loading' && read.kind !== 'hidden');
  if (read === 'loading' || read.kind === 'hidden') return { kind: 'none' };
  if (preferences === null || preferences === 'loading') return { kind: 'none' };
  if (read.kind === 'unavailable') return { kind: 'unknown' };
  if (preferences === 'failed') return { kind: 'unknown', texts: read.names.texts };

  const market = {
    allergens: new Set(Object.keys(read.names.allergens)),
    groups: new Map(Object.entries(read.names.groups ?? {})),
  };
  const lines = new Map<string, FoodMatch>();
  for (const id of lineIds) {
    const offerId = offerIdOfLine(id, live);
    if (!settled && offerId !== null && !read.food.asked.includes(offerId.toLowerCase())) continue;
    const facts = offerId === null ? null : foodOfOffer(read.food, offerId);
    lines.set(id, foodMatchOf(facts, preferences, market));
  }
  return { kind: 'checked', lines, names: read.names };
}

const NO_NAMES: FoodNames = { allergens: {}, diets: {} };

/**
 * The top of the cart: how many lines clash, or that the cart cannot be checked. The live region
 * stays mounted (empty) so its words are announced when the check answers.
 */
export function CartFoodNotice({ check }: { readonly check: CartFoodCheck }) {
  return (
    <div role="status" className="cfood-live">
      <CartFoodNoticeBody check={check} />
    </div>
  );
}

function CartFoodNoticeBody({ check }: { readonly check: CartFoodCheck }) {
  const t = useTranslations('cart.food');
  if (check.kind === 'none') return null;
  if (check.kind === 'unknown') {
    return (
      <div className="cfood unk">
        <Icon name="info" />
        <p>{sayFood(check.texts, 'cart-unknown', () => t('unknown'))}</p>
      </div>
    );
  }
  const count = [...check.lines.values()].filter((match) => match.kind === 'clash').length;
  if (count === 0) return null;
  return (
    <div className="cfood bad">
      <Icon name="warn" />
      <p>
        <b>
          {sayFood(
            check.names.texts,
            'cart-count',
            () => t('clash-count', { count }),
            String(count),
          )}
        </b>{' '}
        {sayFood(check.names.texts, 'cart-footer', () => t('footer'))}
      </p>
    </div>
  );
}

/** Under a line's name: why it clashes, or that nothing is recorded. */
export function LineFoodNote({
  check,
  lineId,
}: {
  readonly check: CartFoodCheck;
  readonly lineId: string;
}) {
  const t = useTranslations('product.food');
  const tc = useTranslations('cart.food');
  const words = useFoodWords(check.kind === 'checked' ? check.names : NO_NAMES);
  if (check.kind !== 'checked') return null;
  const match = check.lines.get(lineId);
  if (match === undefined) return null;
  if (match.kind === 'clash') {
    return (
      <span className="lfood bad">
        <Icon name="warn" />
        <span>{words.clashSentences(match.clashes).join(' ')}</span>
      </span>
    );
  }
  if (match.kind === 'not-recorded' || match.kind === 'unknown') {
    // A line that cannot be checked says so: silence would read as "fine".
    return (
      <span className="lfood unk">
        <Icon name="info" />
        <span>
          {match.kind === 'unknown'
            ? words.say('cart-line-unknown', () => tc('line-unknown'))
            : words.say('not-recorded', () => t('match-not-recorded'))}
        </span>
      </span>
    );
  }
  return null;
}
