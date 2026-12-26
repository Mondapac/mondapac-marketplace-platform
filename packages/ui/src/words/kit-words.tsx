'use client';

import { createContext, useContext, type ReactNode } from 'react';
import type { SearchSelectLabels } from '../select/search-select.tsx';

/**
 * The few words the kit's own components show when the page gives none. The panel passes its
 * translated ones once, around its pages (docs/design/panel-languages.md); without a provider
 * they are English. Bigger texts (Food facts, the AI writer, weekly hours) are a `copy` property.
 */
export interface KitWords {
  /** The state beside a switch. */
  readonly on: string;
  readonly off: string;
  readonly loading: string;
  /** Beside Save in the Columns panel of a list. */
  readonly unsaved: string;
  readonly scrollTabs: Readonly<Record<'left' | 'right', string>>;
  /** What a screen reader hears of the change of a figure. */
  readonly change: Readonly<Record<'good' | 'bad' | 'neutral', string>>;
  /** In the place of a change that has no figure. */
  readonly noFigure: string;
  /** A `SearchSelect` without its own labels. */
  readonly select: SearchSelectLabels;
}

export const ENGLISH_KIT_WORDS: KitWords = {
  on: 'On',
  off: 'Off',
  loading: 'Loading…',
  unsaved: 'Not saved yet',
  scrollTabs: { left: 'Scroll tabs left', right: 'Scroll tabs right' },
  change: { good: 'better', bad: 'worse', neutral: 'no judgement' },
  noFigure: 'n/a',
  select: {
    search: 'Search',
    noResults: 'No results',
    loading: 'Loading…',
    retry: 'Try again',
    remove: (name) => `Remove ${name}`,
    limitReached: (max) => `You can pick up to ${max}`,
    none: 'None',
  },
};

const Words = createContext<KitWords>(ENGLISH_KIT_WORDS);

export const useKitWords = (): KitWords => useContext(Words);

/** Pass words that change only with the language: every kit component reads them. */
export function KitWordsProvider({
  words,
  children,
}: {
  readonly words: KitWords;
  readonly children: ReactNode;
}) {
  return <Words value={words}>{children}</Words>;
}
