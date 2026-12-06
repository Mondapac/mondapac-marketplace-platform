/**
 * The languages of a Market's area names: the languages the Market lets texts be written in (its
 * default first, then every Draft and Published language; the languages module answers them),
 * plus any language its configuration already uses, so a configured name is never hidden.
 * Writing a name does not publish a language: the storefront serves one only once the Market has
 * published it.
 */
export function languagesOf(
  writable: readonly string[],
  configuredNames: readonly Readonly<Record<string, string>>[],
): string[] {
  const all = new Set<string>(writable);
  for (const names of configuredNames) for (const language of Object.keys(names)) all.add(language);
  return [...all];
}
