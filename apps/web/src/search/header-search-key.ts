/**
 * The key of the header search box. The box starts again (and so is empty, or holds the words
 * searched for on the results page) whenever the page or the searched words change. Keyed by the
 * words alone, words typed or picked from the suggestions on one page stayed in the box on every
 * other page (for example "mea" still showing on Home after a suggestion was opened).
 */
export function headerSearchKey(pathname: string | null, query: string): string {
  return `${pathname ?? ''}?${query}`;
}
