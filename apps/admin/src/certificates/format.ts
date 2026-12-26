import type { TypeListRow } from './types.ts';
import { localizedEntry } from '../shared/localized.ts';

/** The code to name map of the Market's types, in the panel locale; a code without a name keeps the code. */
export function typeNames(
  types: readonly TypeListRow[],
  locale: string,
): ReadonlyMap<string, string> {
  return new Map(
    types.map((type) => {
      const name = localizedEntry(type.names, locale)?.text;
      return [type.code, name !== undefined && name !== '' ? name : type.code];
    }),
  );
}
