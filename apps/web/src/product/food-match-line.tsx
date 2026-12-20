'use client';

import { useEffect, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { readMyFoodPreferences } from '../account/food-preferences-api.ts';
import { COMPUTED_DIETS, FOOD_GROUP_CODES } from '../account/food-vocabulary.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { foodOfOffer, type ProductFoodRead } from './food-facts.ts';
import { foodMatchOf, type FoodClash, type OwnFoodPreferences } from './food-match.ts';
import type { FoodNames } from './food-section.tsx';

// The personal match line of the buy box (diet and allergen plan section 9, DA4): only for a
// signed-in buyer who saved food preferences, only while the Market shows food data. It follows
// the Offer on show. The words say what the seller recorded; they never promise the product is safe.

/** The buyer's saved preferences: null when none, `failed` when they could not be read. */
type Preferences = OwnFoodPreferences | null | 'failed';

/** Reads the signed-in buyer's own preferences once; nothing in the sample store or signed out. */
export function useOwnFoodPreferences(active: boolean): Preferences | 'loading' {
  const { live, sessionReady, customer } = useStore();
  const signedIn = live && sessionReady && customer !== null;
  const [state, setState] = useState<Preferences | 'loading'>(null);
  useEffect(() => {
    if (!active || !signedIn) {
      setState(null);
      return;
    }
    let current = true;
    setState('loading');
    void readMyFoodPreferences().then((result) => {
      if (!current) return;
      if (result.kind === 'ok') {
        const kept = result.value;
        setState(kept.saved ? { allergens: kept.allergens, diets: kept.diets } : null);
      } else if (result.kind === 'signed-out') {
        setState(null);
      } else {
        setState('failed');
      }
    });
    return () => {
      current = false;
    };
  }, [active, signedIn]);
  return state;
}

export function FoodMatchLine({
  read,
  names,
  offerId,
}: {
  readonly read: ProductFoodRead;
  /** Undefined only while the Market hides food data. */
  readonly names: FoodNames | undefined;
  readonly offerId: string;
}) {
  const t = useTranslations('product.food');
  const locale = useLocale();
  const shown = read.kind !== 'hidden' && names !== undefined;
  const preferences = useOwnFoodPreferences(shown);
  const words = useFoodWords(names ?? NO_NAMES);
  if (!shown || preferences === null || preferences === 'loading') return null;

  const facts = read.kind === 'shown' ? foodOfOffer(read.food, offerId) : null;
  const match =
    preferences === 'failed'
      ? ({ kind: 'unknown' } as const)
      : foodMatchOf(facts, preferences, {
          // Own keys only: a code such as `constructor` never reaches the object's prototype.
          allergens: new Set(Object.keys(names.allergens)),
          groups: new Map(Object.entries(names.groups ?? {})),
        });
  if (match.kind === 'none') return null;

  if (match.kind === 'clash') {
    const sentences = words.clashSentences(match.clashes);
    return (
      <div className="fd-match bad">
        <Icon name="warn" />
        <p>
          {sentences.map((sentence) => (
            <span key={sentence}>{sentence} </span>
          ))}
          <SeeDetails />
        </p>
      </div>
    );
  }

  if (match.kind === 'match') {
    const items = [
      ...match.allergens.map((code) => t('match-no', { name: words.allergenName(code) })),
      ...match.diets.map(words.dietName),
    ];
    return (
      <div className="fd-match ok">
        <Icon name="check" />
        <p>
          {t('match', {
            names: new Intl.ListFormat(locale, { style: 'short', type: 'unit' }).format(items),
          })}{' '}
          <SeeDetails />
        </p>
      </div>
    );
  }

  return (
    <div className="fd-match unk">
      <Icon name="info" />
      <p>
        {t(`match-${match.kind}`)}
        {match.kind === 'unknown' ? null : (
          <>
            {' '}
            <SeeDetails />
          </>
        )}
      </p>
    </div>
  );
}

const NO_NAMES: FoodNames = { allergens: {}, diets: {} };

/** The names a food line says: lower case in a sentence, a group by its own words. */
export function useFoodWords(names: FoodNames) {
  const t = useTranslations('product.food');
  const locale = useLocale();
  const lower = (text: string) => text.toLocaleLowerCase(locale);
  const own = (words: Readonly<Record<string, string>>, code: string) =>
    Object.hasOwn(words, code) ? words[code]! : code.replace(/-/g, ' ');
  const allergenName = (code: string) =>
    isGroup(code) ? t(`match-group-${code}`) : lower(own(names.allergens, code));
  const dietName = (code: string) =>
    isComputed(code) ? lower(t(`diet-${code}`)) : lower(own(names.diets, code));
  const list = (items: readonly string[]) =>
    new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);
  /** One sentence per kind of clash, allergies first. */
  const clashSentences = (clashes: readonly FoodClash[]): string[] =>
    (
      [
        ['allergy', 'contains'],
        ['allergy', 'may-contain'],
        ['preference', 'contains'],
      ] as const
    )
      .map(([level, how]) => ({
        key: `clash-${level}-${how}` as const,
        names: clashes
          .filter((c) => c.level === level && c.how === how)
          .map((c) => allergenName(c.code)),
      }))
      .filter((s) => s.names.length > 0)
      .map((s) => t(s.key, { names: list(s.names) }));
  return { allergenName, dietName, clashSentences };
}

const isGroup = (code: string): code is (typeof FOOD_GROUP_CODES)[number] =>
  (FOOD_GROUP_CODES as readonly string[]).includes(code);
const isComputed = (code: string): code is (typeof COMPUTED_DIETS)[number] =>
  (COMPUTED_DIETS as readonly string[]).includes(code);

/** To the Food section, opening it first where it is a closed disclosure (a phone). */
function SeeDetails() {
  const t = useTranslations('product.food');
  return (
    <a
      href="#food"
      onClick={() => {
        const section = document.querySelector<HTMLDetailsElement>('#food details.acc');
        if (section) section.open = true;
      }}
    >
      {t('match-see')}
    </a>
  );
}
