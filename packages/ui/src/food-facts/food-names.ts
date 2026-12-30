import { localizedEntry } from '../format/index.ts';
import { FOOD_FIELDS } from './food-facts-codes.ts';

const languageOf = (tag: string) => tag.split('-')[0]!;

const NAMED: ReadonlySet<string> = new Set([
  FOOD_FIELDS.diet,
  FOOD_FIELDS.contains,
  FOOD_FIELDS.mayContain,
]);

/**
 * The Food facts fields with the default-locale name behind every translated allergen and diet
 * ("شیر / Milk"), as the API names them for buyers (catalog `food-vocabulary.ts`). A person ticks
 * these from the words on the pack, and a wrong translation of one can hurt somebody, so a
 * translated name never stands alone. Other fields stay as they are.
 */
export function withOriginalFoodNames<
  T extends {
    readonly code: string;
    readonly options: readonly {
      readonly code: string;
      readonly labels: Readonly<Record<string, string>>;
    }[];
  },
>(fields: readonly T[], defaultLocale: string): T[] {
  return fields.map((field) =>
    NAMED.has(field.code)
      ? {
          ...field,
          options: field.options.map((option) => {
            // As the API: the default locale, else English, else the code; never a third language.
            const found = localizedEntry(option.labels, defaultLocale);
            const original =
              found !== null && [languageOf(defaultLocale), 'en'].includes(languageOf(found.locale))
                ? found.text
                : option.code;
            return {
              ...option,
              labels: Object.fromEntries(
                Object.entries(option.labels).map(([locale, label]) => [
                  locale,
                  label === original ? label : `${label} / ${original}`,
                ]),
              ),
            };
          }),
        }
      : field,
  );
}
