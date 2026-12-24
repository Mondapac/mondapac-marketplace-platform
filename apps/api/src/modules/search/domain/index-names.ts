import type { Id } from '@mondapac/shared-kernel';
import type { NamedCategory } from './scope-counts';

/** The most characters of `search_text` (the table's CHECK is 2000). */
export const MAX_SEARCH_TEXT_CHARS = 2000;
/**
 * What the store name, the category names, the category keywords and the tag words may take of it
 * together; the attribute words get the rest. Keywords and tag words only take what the names leave
 * free.
 */
export const MAX_NAME_WORDS_CHARS = 700;
/** What the category keywords leave of that room for the words of the product's tags, if it has any. */
export const MIN_TOPIC_WORDS_CHARS = 240;
/** A public store name is at most this long in the index. */
export const MAX_STORE_NAME_CHARS = 200;

/**
 * The names of these categories and of every category above them in the live tree, each once, in
 * the order met (the product's own categories first, then their parents), joined by a space. A
 * category the tree does not hold has no name. Pure.
 */
export function categoryNamesOf(
  categoryIds: readonly Id<'Category'>[],
  tree: readonly NamedCategory[],
): string {
  const byId = new Map(tree.map((node) => [node.id, node]));
  const names: string[] = [];
  const seen = new Set<Id<'Category'>>();
  for (const categoryId of categoryIds) {
    let current = byId.get(categoryId);
    while (current !== undefined && !seen.has(current.id)) {
      seen.add(current.id);
      names.push(current.name);
      current = current.parentId === null ? undefined : byId.get(current.parentId);
    }
  }
  return names.join(' ');
}

/**
 * The admin's search keywords of these categories and of every category above them in the live
 * tree (panel-site links PR 5): the product's own categories first, then their parents, level by
 * level, each keyword once whatever its letter case. A category the tree does not hold gives none,
 * so a hidden category's keywords find nothing. Pure.
 */
export function categoryKeywordsOf(
  categoryIds: readonly Id<'Category'>[],
  tree: readonly NamedCategory[],
  keywords: ReadonlyMap<Id<'Category'>, readonly string[]>,
): readonly string[] {
  if (keywords.size === 0) return [];
  const byId = new Map(tree.map((node) => [node.id, node]));
  const found = new Map<string, string>();
  const seen = new Set<Id<'Category'>>();
  let level: readonly Id<'Category'>[] = categoryIds;
  while (level.length > 0) {
    const above: Id<'Category'>[] = [];
    for (const id of level) {
      const node = byId.get(id);
      if (node === undefined || seen.has(id)) continue;
      seen.add(id);
      for (const keyword of keywords.get(id) ?? []) {
        const word = keyword.trim();
        const key = word.toLowerCase();
        if (word !== '' && !found.has(key)) found.set(key, word);
      }
      if (node.parentId !== null) above.push(node.parentId);
    }
    level = above;
  }
  return [...found.values()];
}

const clipChars = (value: string, max: number): string => [...value].slice(0, max).join('').trim();

/**
 * The `search_text` of a document (weight C, below the product name and short text): the store's
 * public name and the category names first, then the category keywords, then the names and synonyms
 * of the product's tags, then the attribute words, in 2000 characters. Keywords and tag words fill
 * what the names leave of {@link MAX_NAME_WORDS_CHARS}, in their order and never cut (one that does
 * not fit is left out), so they push out neither a name nor the attribute words' own room. The
 * keywords leave the tag words up to {@link MIN_TOPIC_WORDS_CHARS}: a category's long keyword list
 * must not make a product unfindable by its own tag. A tag word equal to a keyword is written once.
 * Null when empty. Pure.
 */
export function composeSearchText(
  attributeText: string,
  storeName: string | null,
  categoryNames: string,
  categoryKeywords: readonly string[] = [],
  topicWords: readonly string[] = [],
): string | null {
  let labels = clipChars(
    [storeName === null ? '' : clipChars(storeName, MAX_STORE_NAME_CHARS), categoryNames]
      .filter((part) => part !== '')
      .join(' '),
    MAX_NAME_WORDS_CHARS,
  );
  let used = [...labels].length;
  const written = new Set<string>();
  const fill = (words: readonly string[], limit: number): void => {
    for (const word of words) {
      const key = word.toLowerCase();
      const size = [...word].length + (labels === '' ? 0 : 1);
      if (word === '' || written.has(key) || used + size > limit) continue;
      written.add(key);
      labels = labels === '' ? word : `${labels} ${word}`;
      used += size;
    }
  };
  const topicChars = topicWords.reduce((sum, word) => sum + [...word].length + 1, 0);
  fill(categoryKeywords, MAX_NAME_WORDS_CHARS - Math.min(topicChars, MIN_TOPIC_WORDS_CHARS));
  fill(topicWords, MAX_NAME_WORDS_CHARS);
  const room = MAX_SEARCH_TEXT_CHARS - used - 1;
  const rest = clipChars(attributeText, Math.max(room, 0));
  const text = [labels, rest].filter((part) => part !== '').join(' ');
  return text === '' ? null : text;
}
