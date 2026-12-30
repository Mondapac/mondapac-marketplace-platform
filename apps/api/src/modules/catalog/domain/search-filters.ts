import { pickText } from '@mondapac/shared-kernel';
import { BRAND_FACET, ORIGIN_ATTRIBUTE, type LoadedSearchDefinition } from './search-attributes';
import { countryName, originText } from './iso-countries';

/** How a filter is shown and read: a choice of values, a number range, or a yes switch. */
export type SearchFilterKind = 'choice' | 'range' | 'toggle';

export interface SearchFilterOption {
  /** The option code (lower case); the URL and the index use it, never the label. */
  readonly code: string;
  /** The label in the asked locale, the Market's default language as fallback. */
  readonly label: string;
}

/**
 * One filter of a listing (attributes A7). `choice` offers `options` (several may be picked: values
 * of one attribute are OR-ed, attributes are AND-ed), `range` reads a number between two bounds,
 * `toggle` is "only yes". Merged options are not offered; archived and draft attributes are not
 * offered. The brand and the country of origin are the two global filters (no category).
 */
export interface SearchFilterDefinition {
  readonly code: string;
  readonly name: string;
  readonly kind: SearchFilterKind;
  readonly options: readonly SearchFilterOption[];
  /**
   * Option codes of merged options that now stand for another option: a URL written before the
   * merge still names the old code (attributes A8, read-time mapping).
   */
  readonly redirects: Readonly<Record<string, string>>;
}

/** The most options one filter offers (a definition holds at most 200; the brand list is capped). */
export const MAX_FILTER_OPTIONS = 250;

/** The data types a buyer can filter by (attributes plan, decision ت۸). */
const KIND_OF: Readonly<Record<string, SearchFilterDefinition['kind']>> = {
  select: 'choice',
  'multi-select': 'choice',
  boolean: 'toggle',
  integer: 'range',
  decimal: 'range',
};

/** The text in the locale, else the Market's default language (ADR-0057 decision 4), trimmed. */
function pick(
  texts: Readonly<Record<string, string>>,
  locale: string,
  defaultLocale: string,
): string | null {
  return pickText(texts, locale, defaultLocale)?.trim() ?? null;
}

/**
 * The filters of a category (pure): the codes in the order a buyer sees them, each kept only
 * while its definition is active, allowed as a filter and of a filterable type, with a name in
 * the locale (the Market's default language as fallback). A merged option is not offered; it is
 * listed in `redirects`.
 * An inactive option is not offered either.
 */
export function buildCategoryFilters(input: {
  readonly codes: readonly string[];
  readonly definitions: ReadonlyMap<string, LoadedSearchDefinition>;
  readonly locale: string;
  readonly defaultLocale: string;
}): SearchFilterDefinition[] {
  const out: SearchFilterDefinition[] = [];
  for (const code of input.codes) {
    const definition = input.definitions.get(code);
    if (definition === undefined || definition.status !== 'active' || !definition.canBeFilter) {
      continue;
    }
    const kind = KIND_OF[definition.dataType];
    const name = pick(definition.names, input.locale, input.defaultLocale);
    if (kind === undefined || name === null) continue;
    const options: SearchFilterOption[] = [];
    const redirects: Record<string, string> = {};
    if (kind === 'choice') {
      for (const optionCode of definition.optionOrder) {
        const option = definition.options.get(optionCode);
        if (option === undefined) continue;
        if (option.mergedInto !== null) {
          redirects[optionCode] = option.mergedInto;
          continue;
        }
        const label = pick(option.labels, input.locale, input.defaultLocale);
        if (label === null || !option.active) continue;
        options.push({ code: optionCode, label });
      }
    }
    out.push({ code, name, kind, options, redirects: followChains(redirects) });
  }
  return out;
}

/**
 * A merge into an option that was itself merged leaves a chain: every old code points at the
 * option that stands now (at most 10 hops; a cycle stops where it closes).
 */
function followChains(redirects: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [from, first] of Object.entries(redirects)) {
    let target = first;
    for (let hop = 0; hop < 10; hop += 1) {
      const next = redirects[target];
      if (next === undefined || next === from) break;
      target = next;
    }
    out[from] = target;
  }
  return out;
}

/** The two global filters of the search page: the brand and the country of origin. */
export function buildGlobalFilters(input: {
  readonly brands: readonly { readonly slug: string; readonly name: string }[];
  readonly countryCodes: readonly string[];
  /**
   * The published attributes behind the two filters, for a language other than the default: their
   * names and the country labels come from there, one by one, else in English as without it.
   */
  readonly named?: {
    readonly definitions: ReadonlyMap<string, LoadedSearchDefinition>;
    readonly locale: string;
  };
}): SearchFilterDefinition[] {
  const { named } = input;
  const nameOf = (code: string, english: string): string =>
    named === undefined
      ? english
      : (pick(named.definitions.get(code)?.names ?? {}, named.locale, named.locale) ?? english);
  const countryOptions = named?.definitions.get(ORIGIN_ATTRIBUTE)?.options;
  const brands = [...input.brands]
    .sort((a, b) => a.name.localeCompare(b.name) || a.slug.localeCompare(b.slug))
    .slice(0, MAX_FILTER_OPTIONS)
    .map((brand) => ({ code: brand.slug, label: brand.name }));
  const countries: SearchFilterOption[] = [];
  for (const code of new Set(input.countryCodes)) {
    const english = countryName(code);
    if (english === null) continue;
    if (named === undefined) {
      countries.push({ code, label: english });
      continue;
    }
    // While the attribute is still a text it has no options: the name the product page gives it.
    const option = countryOptions?.get(code);
    const label =
      option === undefined
        ? originText(code, named.locale)
        : (pick(option.labels, named.locale, named.locale) ?? english);
    countries.push({ code, label });
  }
  countries.sort((a, b) => a.label.localeCompare(b.label, named?.locale));
  return [
    {
      code: BRAND_FACET,
      name: nameOf(BRAND_FACET, 'Brand'),
      kind: 'choice',
      options: brands,
      redirects: {},
    },
    {
      code: ORIGIN_ATTRIBUTE,
      name: nameOf(ORIGIN_ATTRIBUTE, 'Country of origin'),
      kind: 'choice',
      options: countries.slice(0, MAX_FILTER_OPTIONS),
      redirects: {},
    },
  ];
}
