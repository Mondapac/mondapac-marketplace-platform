import { localizedEntry } from '@mondapac/ui/format';

/** A product category's name for a reader of `locale`, or its id when it has none. */
export const categoryNameIn = (
  category: {
    readonly id: string;
    readonly names: readonly { readonly locale: string; readonly name: string }[];
  },
  locale: string,
): string =>
  localizedEntry(
    Object.fromEntries(category.names.map((entry) => [entry.locale, entry.name])),
    locale,
  )?.text ?? category.id;
