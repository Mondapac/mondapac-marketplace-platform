'use client';

import type { FoodFactsCopy, WriterCopy } from '@mondapac/ui';
import { useTranslations } from 'next-intl';

/** The words of the shared Food facts card in the panel's language. */
export function useFoodFactsCopy(): FoodFactsCopy {
  const t = useTranslations('catalog.productForm.food');
  return {
    title: t('title'),
    intro: t('intro'),
    diet: t('diet'),
    dietHelp: t('diet-help'),
    legalClaim: t('legal-claim'),
    allergens: t('allergens'),
    allergensHelp: t('allergens-help'),
    marks: {
      contains: t('marks.contains'),
      'may-contain': t('marks.may-contain'),
      none: t('marks.none'),
    },
    markLabel: (allergen) => t('mark-label', { allergen }),
    noneOfThese: t('none-of-these'),
    noneOfTheseHelp: t('none-of-these-help'),
    noneKeptOnlyComplete: t('none-kept-only-complete'),
    notOffered: t('not-offered'),
    remove: (allergen) => t('remove', { allergen }),
    removeShort: t('remove-short'),
    progress: (marked, total) => t('progress', { marked, total }),
    complete: t('complete'),
    completeHelp: t('complete-help'),
    allMarked: t('all-marked'),
    completeOn: t('complete-on'),
    ingredients: t('ingredients'),
    nutrition: t('nutrition'),
    nutritionHelp: t('nutrition-help'),
    basisPlaceholder: t('basis-placeholder'),
    servings: (count) => t('servings', { count }),
    optional: t('optional'),
    issues: {
      'food-facts.contains-and-may-contain': t('issues.contains-and-may-contain'),
      'food-facts.diet-conflict': t('issues.diet-conflict'),
      'food-facts.allergen-not-offered': t('issues.allergen-not-offered'),
      'food-facts.basis-required': t('issues.basis-required'),
      'food-facts.sugars-over-carbohydrate': t('issues.sugars-over-carbohydrate'),
      'food-facts.saturated-over-total-fat': t('issues.saturated-over-total-fat'),
      'food-facts.macros-over-100': t('issues.macros-over-100'),
    },
    fromLabel: t('from-label'),
    fromLabelNote: t('from-label-note'),
    refused: t('refused'),
    issueFallback: t('issue-fallback'),
  };
}

/** The words of "Write with AI" in the panel's language. */
export function useWriterCopy(): WriterCopy {
  const t = useTranslations('catalog.productForm.writer');
  return {
    button: t('button'),
    buttonBusy: t('button-busy'),
    saveFirst: t('save-first'),
    saveFirstNote: t('save-first-note'),
    title: t('title'),
    intro: t('intro'),
    close: t('close'),
    keywords: t('keywords'),
    keywordsHelp: t('keywords-help'),
    keywordsPlaceholder: t('keywords-placeholder'),
    keywordsFull: t('keywords-full'),
    removeKeyword: (word) => t('remove-keyword', { word }),
    note: t('note'),
    noteHelp: t('note-help'),
    tone: t('tone'),
    length: t('length'),
    tones: {
      'clear-friendly': t('tones.clear-friendly'),
      'simple-factual': t('tones.simple-factual'),
      warm: t('tones.warm'),
    },
    lengths: {
      50: t('lengths.words-50'),
      80: t('lengths.words-80'),
      150: t('lengths.words-150'),
    },
    usedHeading: t('used-heading'),
    usedTitle: t('used-title'),
    usedCategory: t('used-category'),
    usedDetails: t('used-details'),
    missing: t('missing'),
    usedNote: t('used-note'),
    blocked: t('blocked'),
    cancel: t('cancel'),
    generate: t('generate'),
    tryAgain: t('try-again'),
    stop: t('stop'),
    writing: t('writing'),
    draftLabel: t('draft-label'),
    existing: t('existing'),
    replace: t('replace'),
    append: t('append'),
    back: t('back'),
    use: t('use'),
    discardTitle: t('discard-title'),
    discardBody: t('discard-body'),
    discardKeep: t('discard-keep'),
    discardConfirm: t('discard-confirm'),
    failedTitle: t('failed-title'),
    failedBody: t('failed-body'),
    throttledTitle: t('throttled-title'),
    throttledBody: t('throttled-body'),
    limitTitle: t('limit-title'),
    limitBody: (zone) => t('limit-body', { zone }),
    withheldTitle: t('withheld-title'),
    withheldBody: t('withheld-body'),
    none: '—',
    leftOut: ({ certification, other }) =>
      t(`left-out.${certification === 0 ? 'other' : other === 0 ? 'certification' : 'both'}`, {
        count: certification + other,
      }),
  };
}
