// Texts the Market or an admin wrote per locale (a category, an activity, a certificate type), shown
// to a reader: they come with the data, not from the message file.

/** The entry for a reader of `locale`: that locale, its language, English, then any other. */
export function localizedEntry<T>(
  texts: Readonly<Record<string, T>> | undefined,
  locale: string,
): { readonly locale: string; readonly text: T } | null {
  const entries = Object.entries(texts ?? {});
  const languageOf = (tag: string) => tag.split('-')[0];
  const found =
    entries.find(([key]) => key === locale) ??
    entries.find(([key]) => key === languageOf(locale)) ??
    entries.find(([key]) => languageOf(key) === languageOf(locale)) ??
    entries.find(([key]) => key === 'en') ??
    entries.find(([key]) => languageOf(key) === 'en') ??
    entries[0];
  return found === undefined ? null : { locale: found[0], text: found[1] };
}
