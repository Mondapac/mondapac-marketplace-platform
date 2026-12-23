// The pure rules of the post editor's tag picker: which tags match what is typed, when "Create
// tag" is offered, and which existing tags look like the one about to be made (john, Q2, 23 Dec
// 2026: any writer may create a tag inline, warned about a similar name first). Until the tags API
// of the blog upgrade (PR 1.2) is merged, the list is today's full taxonomy read and matching
// happens here; PR 1.2 moves it to server search.

export interface TagOption {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
}

/** Lower case, accents and marks removed, spaces squeezed: "Café  Spice" → "cafe spice". */
export function normalizeTag(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

/** Letters and digits only, a final plural "s" dropped: "Lamb recipes" → "lambrecipe". */
function stem(text: string): string {
  const bare = normalizeTag(text).replace(/[^\p{L}\p{N}]+/gu, '');
  return bare.length > 3 && bare.endsWith('s') ? bare.slice(0, -1) : bare;
}

/** How many matches the list shows at most. */
export const MATCH_LIMIT = 8;

/**
 * The tags not yet picked whose name or address holds every word typed; those that start with the
 * text first. Empty text lists the first tags by name.
 */
export function matchTags(
  tags: readonly TagOption[],
  picked: readonly string[],
  text: string,
): TagOption[] {
  const query = normalizeTag(text);
  const words = query.split(' ').filter(Boolean);
  const open = tags.filter((tag) => !picked.includes(tag.id));
  const hits = open.filter((tag) => {
    const haystack = `${normalizeTag(tag.name)} ${tag.slug}`;
    return words.every((word) => haystack.includes(word));
  });
  const starts = (tag: TagOption) => (normalizeTag(tag.name).startsWith(query) ? 0 : 1);
  return hits
    .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name))
    .slice(0, MATCH_LIMIT);
}

/** The tag whose name is the text, case and accents ignored; null when none is. */
export function exactTag(tags: readonly TagOption[], text: string): TagOption | null {
  const query = normalizeTag(text);
  return query === '' ? null : (tags.find((tag) => normalizeTag(tag.name) === query) ?? null);
}

/**
 * Tags that look like a new one named `text`: the same letters and digits (plural "s" ignored), or
 * one name contained in the other once both are at least three characters. At most three.
 */
export function similarTags(tags: readonly TagOption[], text: string): TagOption[] {
  const mine = stem(text);
  if (mine.length === 0) return [];
  return tags
    .filter((tag) => {
      const theirs = stem(tag.name);
      if (theirs === mine) return true;
      if (Math.min(theirs.length, mine.length) < 3) return false;
      return theirs.includes(mine) || mine.includes(theirs);
    })
    .slice(0, 3);
}
