// The "/" menu of a paragraph (blog upgrade spec, section 6): typing "/" at the start of an empty
// paragraph offers the block types, filtered by what follows the slash ("/ti" offers Tip). The
// paragraph's field is the combobox and the menu its listbox: Up and Down move, Enter chooses, and
// Esc closes the menu and keeps the typed text.

import { NEW_BLOCK_TYPES, type NewBlockType } from './editor-model.ts';

/** What follows the slash, or null when the text is not a slash command. */
export function slashQuery(text: string): string | null {
  const match = /^\/([\p{L}\p{N} -]{0,20})$/u.exec(text);
  return match === null ? null : (match[1] ?? '').trim().toLowerCase();
}

/** The block types whose name (as shown) or type starts with, or has a word starting with, the query. */
export function slashMatches(
  query: string,
  nameOf: (type: NewBlockType) => string,
): NewBlockType[] {
  if (query === '') return [...NEW_BLOCK_TYPES];
  return NEW_BLOCK_TYPES.filter((type) => {
    const name = nameOf(type).toLowerCase();
    return (
      name.startsWith(query) ||
      name.split(/\s+/u).some((word) => word.startsWith(query)) ||
      type.replace('_', ' ').startsWith(query)
    );
  });
}
