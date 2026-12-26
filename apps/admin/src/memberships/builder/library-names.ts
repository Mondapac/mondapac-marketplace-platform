import { isEnglish } from '../../shared/intl.ts';
import type { Library, Piece } from './types.ts';

/**
 * The library as a reader of `locale` sees it. The API names its pieces and fields in English, which
 * an English panel shows as they come. Another language takes them from the panel's texts; a piece
 * those do not know yet (a newer API) keeps its English name.
 */
export function libraryIn(
  library: Library,
  locale: string,
  textOf: (key: string) => string | null,
): Library {
  if (isEnglish(locale)) return library;
  const named = (piece: Piece): Piece => ({
    ...piece,
    label: textOf(`${piece.key}.name`) ?? piece.label,
    fields: piece.fields.map((field) => ({
      ...field,
      label: textOf(`${piece.key}.field.${field.name}`) ?? field.label,
    })),
  });
  return {
    ...library,
    conditions: library.conditions.map(named),
    benefits: library.benefits.map(named),
  };
}
