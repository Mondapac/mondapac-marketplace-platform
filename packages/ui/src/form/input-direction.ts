/** What these hold is Latin and reads left to right, also half typed ("+61", "Pass12!"). */
const LATIN_TYPES: ReadonlySet<string> = new Set(['email', 'password', 'tel', 'url']);

/**
 * The `dir` of the row that holds an input: left to right for a Latin type, and for one with a
 * prefix (a currency, the start of an address), which reads before what is typed after it. Nothing
 * otherwise: the row follows the page.
 */
export const inputRowDirection = (
  type: string | undefined,
  prefix: string | undefined,
): { readonly dir?: 'ltr' } =>
  prefix || (type !== undefined && LATIN_TYPES.has(type)) ? { dir: 'ltr' } : {};
