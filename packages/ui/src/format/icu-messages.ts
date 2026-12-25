// The panels compile this file with their own tsconfig, which does not include the declaration, and
// an import cannot load a declaration of another module's name.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./use-intl-format-message.d.ts" />
import formatOriginal from 'use-intl-format-message';
import { dateFormat, numberFormat } from './format.ts';

// Numbers and dates inside translated texts ("{count, plural, other {# orders}}", "{at, date}")
// follow the same rules as the ones the panels format themselves. next-intl has no setting for it,
// so each panel's next.config.ts (panel-messages.ts) puts this file in the place of
// `use-intl/format-message` and names the original
// `use-intl-format-message`: it still reads the text, picks the plural form and keeps the cache;
// only the number and date formatters it uses are ours. English texts do not change.

type Options = Parameters<typeof formatOriginal>[3];
type Formatters = Options['formatters'];

const wrapped = new WeakMap<Formatters, Formatters>();

function panelFormatters(formatters: Formatters): Formatters {
  let own = wrapped.get(formatters);
  if (own === undefined) {
    own = {
      ...formatters,
      getNumberFormat: (locale, options) => numberFormat(localeOf(locale), options),
      getDateTimeFormat: (locale, options) => dateFormat(localeOf(locale), options),
    };
    wrapped.set(formatters, own);
  }
  return own;
}

const localeOf = (locale: Intl.LocalesArgument): string =>
  String(Array.isArray(locale) ? (locale as readonly unknown[])[0] : locale);

const formatMessage: typeof formatOriginal = (key, message, values, options) =>
  formatOriginal(key, message, values, {
    ...options,
    formatters: panelFormatters(options.formatters),
  });

// next-intl reads this mark to know that the text arrives as written, not precompiled.
formatMessage.raw = true;

export default formatMessage;
