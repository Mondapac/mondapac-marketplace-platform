import { INSIDE_FROM } from './claim-words.ts';

// The shop slug rules the page shows. The API checks them again; its descriptors do not carry them
// yet (apps/api sellers domain shop-slug.ts: 3 to 50 characters), so the numbers live here.
export const SLUG_MIN = 3;
export const SLUG_MAX = 50;

/**
 * A slug suggested from the store name, by code (not AI): lowercase, hyphens, no edges. The Market's
 * claim words are left out, because an address with one is refused; so is a part that holds a long
 * one ("halalmart"), which the server takes but the name is asked to leave out.
 */
export function suggestSlug(storeName: string, claimWords: readonly string[] = []): string {
  return storeName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(
      (part) =>
        part !== '' &&
        !claimWords.some(
          (word) => part === word || (word.length >= INSIDE_FROM && part.includes(word)),
        ),
    )
    .join('-')
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, '');
}

/** The local format check, so an invalid slug is never sent for an availability check. */
export function slugFormatOk(slug: string): boolean {
  return (
    slug.length >= SLUG_MIN && slug.length <= SLUG_MAX && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
  );
}
