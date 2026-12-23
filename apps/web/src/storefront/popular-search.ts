import type { PopularSearch } from './types.ts';

/** A popular word: it opens the results page of its search. */
export const wordSearch = (word: string): PopularSearch => ({
  label: word,
  href: `/search?${new URLSearchParams({ q: word }).toString()}`,
});
