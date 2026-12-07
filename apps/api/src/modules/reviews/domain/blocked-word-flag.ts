// The category of a blocked word that held a review (unified blocked words phase 4; design section
// 2-1): the review flag reads "Blocked word · Political" so a moderator knows why it was held. A
// category is kept beside the `profanity` signal as its own signal code, `bwc-<category id>`;
// never the word, never the text.

const PREFIX = 'bwc-';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The signal code of a category (40 characters, inside the signals' code CHECK), or null. */
export function blockedWordCategorySignal(categoryId: string): string | null {
  const id = categoryId.toLowerCase();
  return UUID.test(id) ? `${PREFIX}${id}` : null;
}

/** The category id a signal code names, or null for every other signal. */
export function categoryOfSignal(code: string): string | null {
  if (!code.startsWith(PREFIX)) return null;
  const id = code.slice(PREFIX.length);
  return UUID.test(id) ? id : null;
}
