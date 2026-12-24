import { holdsBlockedTerm } from '@mondapac/shared-kernel';

// The warning of unified blocked words, phase 5 (owner decision Q2): the texts an admin writes for
// the site (pages, popups, slides) may be saved with a blocked word, but the editor warns, naming
// the field. Only a field path leaves this file, never the text or the word.

/** Keys of a module setting that hold an address, a reference or a name for code, not a text. */
const NOT_TEXT = new Set([
  'href',
  'ref',
  'id',
  'ids',
  'key',
  'kind',
  'type',
  'icon',
  'slug',
  'path',
  'source',
  'link',
  'imageRef',
  'categoryId',
  'sellerId',
  'programId',
  'planIds',
  'featuredPlanId',
  'rows',
]);

/** The path of every field of `texts` that holds a blocked word, in the order given. */
export function blockedPaths(
  texts: Readonly<Record<string, string | null | undefined>>,
  terms: readonly string[],
): readonly string[] {
  if (terms.length === 0) return [];
  return Object.entries(texts)
    .filter(([, text]) => typeof text === 'string' && text !== '' && holdsBlockedTerm(text, terms))
    .map(([path]) => path);
}

/** Every text of a module's settings, by path (`faq.0.question`): strings, not addresses. */
export function textsOf(
  value: unknown,
  prefix = '',
  out: Record<string, string> = {},
  depth = 0,
): Record<string, string> {
  if (depth > 8) return out;
  if (typeof value === 'string') {
    if (prefix !== '') out[prefix] = value;
  } else if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      textsOf(entry, `${prefix}${prefix ? '.' : ''}${index}`, out, depth + 1),
    );
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, entry] of Object.entries(value)) {
      if (NOT_TEXT.has(key)) continue;
      textsOf(entry, `${prefix}${prefix ? '.' : ''}${key}`, out, depth + 1);
    }
  }
  return out;
}
