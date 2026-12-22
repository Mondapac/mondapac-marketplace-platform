'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useFoodWords } from '../product/food-match-line.tsx';
import type { FoodNames } from '../product/food-section.tsx';
import { foodNamesOf } from '../cart/cart-food.tsx';
import type { BasketDietView } from './cart-cards.ts';

// The diet and allergy filter of a planned list (buyer assistant stage 5, S5-F): which allergens
// and diets the server filtered by, how many products it left out and why, a way to set a saved
// preference aside for this list (never an allergy), and the fixed line that sends the buyer to the
// label. The names are the Market's food words; nothing here says a product is free of anything.

/** The diet codes a plan may filter by (the server's declared and computed diets). */
const DIET_CODES: readonly string[] = [
  'vegetarian',
  'no-animal-ingredients',
  'gluten-free',
  'lactose-free',
  'low-sugar',
  'low-salt',
  'low-carb',
];

const NO_NAMES: FoodNames = { allergens: {}, diets: {} };

/**
 * One read of the Market's food words per page load, shared by every basket card (the route itself
 * also lets the browser keep the answer for a few minutes). A failed read is not kept, so the next
 * card tries again.
 */
let shared: Promise<FoodNames | null> | null = null;
/** The page language the shared read was made in; a language change reads the words again. */
let sharedLang: string | null = null;

function readFoodNames(): Promise<FoodNames | null> {
  const lang = typeof document === 'undefined' ? '' : document.documentElement.lang;
  if (sharedLang !== lang) shared = null;
  sharedLang = lang;
  shared ??= fetch('/api/food-names')
    .then((response) => (response.ok ? response.json() : null))
    .then((body: unknown) =>
      body === null ? null : foodNamesOf({ ...(body as object), texts: undefined }),
    )
    .catch(() => null)
    .then((read) => {
      if (read === null) shared = null;
      return read;
    });
  return shared;
}

/** Tests only: forget the shared read, so each test answers it afresh. */
export function forgetFoodNames(): void {
  shared = null;
}

/** The Market's food words from `/api/food-names` (public, no session). */
function useFoodNames(): FoodNames {
  const [names, setNames] = useState<FoodNames>(NO_NAMES);
  useEffect(() => {
    let current = true;
    void readFoodNames().then((read) => {
      if (current && read !== null) setNames(read);
    });
    return () => {
      current = false;
    };
  }, []);
  return names;
}

/** A word with its first letter in capitals, for a chip that starts with the name itself. */
const capitalised = (word: string) => word.charAt(0).toLocaleUpperCase() + word.slice(1);

export function BasketDietBlock({
  diet,
  onAsk,
  onNavigate,
  onSignIn,
}: {
  readonly diet: BasketDietView;
  /** Sends a message to the assistant as the buyer (a new plan); absent: no set-aside buttons. */
  readonly onAsk?: (text: string) => void;
  readonly onNavigate?: () => void;
  /** Opens the sign-in dialog for a guest; absent: the guest line has no button. */
  readonly onSignIn?: () => void;
}) {
  const t = useTranslations('assistant');
  const words = useFoodWords(useFoodNames());
  const allergies = diet.allergens.filter((entry) => entry.level === 'allergy');
  const preferences = diet.allergens.filter((entry) => entry.level === 'preference');
  // A set-aside code is a diet or an allergen; the server's diet codes are a fixed list.
  const relaxedName = (code: string) =>
    DIET_CODES.includes(code) ? words.dietName(code) : words.allergenName(code);

  return (
    <div className="ascb-diet" role="group" aria-label={t('diet-title')}>
      <b>{t('diet-title')}</b>
      <ul className="ascb-chips">
        {allergies.map((entry) => (
          <li key={`a-${entry.code}`} className="ascb-chip">
            <span>
              {t('diet-no', { name: words.allergenName(entry.code) })}
              {entry.source === 'profile' ? <small> · {t('diet-saved')}</small> : null}
            </span>
          </li>
        ))}
        {preferences.map((entry) => (
          <li key={`p-${entry.code}`} className={onAsk ? 'ascb-chip ascb-chip-row' : 'ascb-chip'}>
            <span>
              {t('diet-no', { name: words.allergenName(entry.code) })}
              <small> · {t('diet-preference')}</small>
            </span>
            {onAsk ? (
              <button
                type="button"
                className="aslk"
                aria-label={t('diet-set-aside-label', { name: words.allergenName(entry.code) })}
                onClick={() =>
                  onAsk(t('diet-set-aside-ask', { name: words.allergenName(entry.code) }))
                }
              >
                {t('diet-set-aside')}
              </button>
            ) : null}
          </li>
        ))}
        {diet.diets.map((entry) => (
          <li
            key={`d-${entry.code}`}
            className={
              onAsk && entry.source === 'profile' ? 'ascb-chip ascb-chip-row' : 'ascb-chip'
            }
          >
            <span>
              {capitalised(words.dietName(entry.code))}
              {entry.source === 'profile' ? <small> · {t('diet-saved')}</small> : null}
            </span>
            {entry.source === 'profile' ? (
              <>
                {onAsk ? (
                  <button
                    type="button"
                    className="aslk"
                    aria-label={t('diet-set-aside-label', { name: words.dietName(entry.code) })}
                    onClick={() =>
                      onAsk(t('diet-set-aside-ask-diet', { name: words.dietName(entry.code) }))
                    }
                  >
                    {t('diet-set-aside')}
                  </button>
                ) : null}
              </>
            ) : null}
          </li>
        ))}
        {diet.relaxed.map((code) => (
          <li key={`r-${code}`} className="ascb-chip ascb-chip-off">
            {t('diet-set-aside-chip', { name: relaxedName(code) })}
          </li>
        ))}
      </ul>
      {diet.excludedNotMatching > 0 ? (
        <small>{t('diet-left-out-not-matching', { count: diet.excludedNotMatching })}</small>
      ) : null}
      {diet.excludedNotRecorded > 0 ? (
        <small>{t('diet-left-out-not-recorded', { count: diet.excludedNotRecorded })}</small>
      ) : null}
      {diet.profile === 'none' ? (
        <small>
          {t('diet-save-prompt')}{' '}
          <Link href="/account/food-preferences" onClick={onNavigate}>
            {t('diet-save-link')}
          </Link>
        </small>
      ) : diet.profile === 'guest' ? (
        <small>
          {t('diet-guest')}{' '}
          {onSignIn ? (
            <button type="button" className="aslk" onClick={onSignIn}>
              {t('diet-sign-in')}
            </button>
          ) : null}
        </small>
      ) : null}
      <p className="ascb-label">{t('diet-check-label')}</p>
    </div>
  );
}
