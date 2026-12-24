// The names of the areas open for delivery, from the API's `GET shipping/delivery-area-map` (public
// configuration managed in the admin panel, ADR-0060). An open area without an outline is not in
// that answer, so its name is not shown (the postcode check still knows the area).
import { areasNamed } from './area-outline.ts';

/** An area's name in the buyer's language, else its English name. */
export function areaNameIn(names: Readonly<Record<string, string>>, locale: string): string {
  return names[locale] ?? names[locale.split('-')[0] ?? locale] ?? names['en'] ?? '';
}

/** Names as one phrase in the buyer's language ("Greater Brisbane and Gold Coast"); null for none. */
export function joinedNames(
  areas: readonly { readonly names: Readonly<Record<string, string>> }[],
  locale: string,
): string | null {
  const names = areas.map((area) => areaNameIn(area.names, locale)).filter((name) => name !== '');
  if (names.length === 0) return null;
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);
}

/** The open areas' names in the API's answer as one phrase; null when it names none. */
export function openAreaNames(body: unknown, locale: string): string | null {
  return joinedNames(areasNamed(body), locale);
}
