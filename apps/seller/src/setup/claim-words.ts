import { tokensOf } from '../store-profile/claim-terms.ts';

// The Market's claim words ("halal") in a store name and its address, while the seller types. The
// words come from the API's form descriptors; this file holds none. The server reads a name wider
// (look-alike letters) and stays the authority: a store name with one is looked at in the review, and
// an address with one is refused.

/** From this length on a word also counts inside a longer one ("HalalMart"), as in the review. */
export const INSIDE_FROM = 5;

/** The claim words in a store name, as the Market writes them. */
export function claimWordsIn(name: string, words: readonly string[]): readonly string[] {
  const tokens = tokensOf(name);
  const joined = tokens.join('');
  return words.filter(
    (word) => tokens.includes(word) || (word.length >= INSIDE_FROM && joined.includes(word)),
  );
}

/** The claim words that are a whole part of a store address: what the server refuses. */
export function claimWordsInSlug(slug: string, words: readonly string[]): readonly string[] {
  const parts = slug.split('-');
  return words.filter((word) => parts.includes(word));
}
