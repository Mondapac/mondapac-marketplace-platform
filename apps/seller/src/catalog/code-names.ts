import { readable } from './format.ts';

// The conditions and product types are codes of the Market's configuration (config/markets). A code
// without a text yet is shown as words made from it; code-names.spec.ts fails when there is one.

/** The panel's texts, from `useTranslations()` or `getTranslations()`. */
interface Texts {
  (key: string): string;
  has(key: string): boolean;
}

const nameIn = (t: Texts, key: string, code: string): string =>
  // messages: by caller
  t.has(key) ? t(key) : readable(code);

/** The name of an offer's condition ("new", "used"). */
export const conditionName = (t: Texts, code: string): string =>
  // messages: catalog.condition-name
  nameIn(t, `catalog.condition-name.${code}`, code);

/** The name of a product type ("simple", "configurable"). */
export const typeName = (t: Texts, code: string): string =>
  // messages: catalog.type-name
  nameIn(t, `catalog.type-name.${code}`, code);
