import { isFoodFactsAttribute, type AttributeDataType } from '@mondapac/shared-kernel';
import { countryCodeOf, countryName, ORIGIN_ATTRIBUTE } from './iso-countries';
import { mergedValue } from './published-specifications';

/** The attribute codes the index treats specially: the brand (a product column) and the origin. */
export const BRAND_FACET = 'brand';
export { ORIGIN_ATTRIBUTE };

/** Limits of what one document carries (the column CHECKs in search say the same). */
export const MAX_FACET_CODES = 100;
export const MAX_SEARCH_TEXT = 2000;
export const MAX_SEARCH_TEXT_VALUE = 200;
const MAX_MERGE_HOPS = 5;
const NUMBER = /^-?[0-9]{1,15}(\.[0-9]{1,9})?$/;

export interface SearchOption {
  readonly labels: Readonly<Record<string, string>>;
  /** The option this one was merged into (attributes A8); followed at read time. */
  readonly mergedInto: string | null;
  /** An inactive option is no longer offered to sellers or as a filter; products keep it. */
  readonly active: boolean;
}

/** What the index needs of one attribute definition's published revision. */
export interface SearchDefinition {
  readonly dataType: AttributeDataType;
  readonly localizable: boolean;
  readonly status: 'draft' | 'active' | 'archived';
  /** Its values are searched as text. */
  readonly searchable: boolean;
  /** May be offered as a category filter: its values are indexed as facets. */
  readonly canBeFilter: boolean;
  readonly options: ReadonlyMap<string, SearchOption>;
  /**
   * The attribute this one was merged into (attributes A8): its code, and for a choice attribute
   * where each of its option codes goes. A product's value is indexed as the target's.
   */
  readonly mergedInto?: {
    readonly code: string;
    readonly options: ReadonlyMap<string, string>;
  } | null;
}

/** A definition's PUBLISHED revision as search reads it, with the names a filter list shows. */
export interface LoadedSearchDefinition extends SearchDefinition {
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  /** Option codes in the definition's order. */
  readonly optionOrder: readonly string[];
}

/** What a product brings to the index of its Offers: the active brand, by address and spellings. */
export interface SearchBrand {
  readonly slug: string;
  readonly name: string;
  readonly aliases: readonly string[];
}

/**
 * What the index keeps of a product's attributes (attributes A7). `facets` are `attribute=value`
 * strings: an option code (merged options already followed to their target), `true` for a yes,
 * `brand=<slug>`, `country-of-origin=<iso code>`. `numbers` are the values a range filter reads.
 * `searchText` is words only, weighed below the name and short text.
 */
export interface SearchAttributeFacts {
  readonly searchText: string;
  readonly facets: readonly string[];
  readonly numbers: Readonly<Record<string, number>>;
}

export const NO_SEARCH_ATTRIBUTES: SearchAttributeFacts = {
  searchText: '',
  facets: [],
  numbers: {},
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** The label for the locale, else any English one; never another language's text. */
function labelOf(labels: Readonly<Record<string, string>>, locale: string): string | null {
  const exact = labels[locale];
  if (typeof exact === 'string' && exact.trim() !== '') return exact.trim();
  for (const [key, text] of Object.entries(labels)) {
    if (key.startsWith('en') && typeof text === 'string' && text.trim() !== '') return text.trim();
  }
  return null;
}

/** The option a code stands for after following merges, or null when it cannot be told. */
export function resolveOption(
  definition: Pick<SearchDefinition, 'options'>,
  code: unknown,
): { readonly code: string; readonly option: SearchOption } | null {
  if (typeof code !== 'string') return null;
  let current = code;
  let option = definition.options.get(current);
  for (let hop = 0; option?.mergedInto != null && hop < MAX_MERGE_HOPS; hop += 1) {
    current = option.mergedInto;
    option = definition.options.get(current);
  }
  return option === undefined ? null : { code: current, option };
}

function plain(stored: unknown, definition: SearchDefinition, locale: string): unknown {
  if (!definition.localizable) return stored;
  if (!isRecord(stored)) return null;
  const entry = stored[locale];
  return entry === undefined || entry === '' ? null : entry;
}

/**
 * Builds the index facts of one product (pure). A draft definition contributes nothing; a value
 * the definition cannot read (an option it no longer lists, a wrong type) is left out, never
 * indexed raw. The brand and the country of origin are always searchable and always facets: they
 * are the platform's global filters. A Food facts attribute adds nothing, whatever its display
 * flags (diet and allergen plan, DA2 part 3; Hassan on PR 1991): a raw diet claim may still be under
 * review, so search builds the food facets from `dietFacts` and its words never join the text.
 */
export function buildSearchAttributes(input: {
  readonly values: Readonly<Record<string, unknown>>;
  readonly definitions: ReadonlyMap<string, SearchDefinition>;
  readonly brand: SearchBrand | null;
  readonly locale: string;
}): SearchAttributeFacts {
  const facets = new Set<string>();
  const words: string[] = [];
  const numbers: Record<string, number> = {};
  if (input.brand !== null) {
    facets.add(`${BRAND_FACET}=${input.brand.slug}`);
    words.push(input.brand.name, ...input.brand.aliases);
  }
  for (const [code, stored] of Object.entries(input.values)) {
    if (code === BRAND_FACET || stored === undefined || stored === null) continue;
    const own = input.definitions.get(code);
    if (own === undefined) continue;
    let definition: SearchDefinition = own;
    let value: unknown = stored;
    let at = code;
    // A merged attribute is indexed as its target (attributes A8): the value is mapped, and the
    // target's own value wins when the product has both. A target that is not active adds nothing.
    if (own.mergedInto != null) {
      const target = input.definitions.get(own.mergedInto.code);
      const targetValue = input.values[own.mergedInto.code];
      if (target === undefined || target.status !== 'active') continue;
      if (targetValue !== undefined && targetValue !== null) continue;
      const mapped = mergedValue(own.mergedInto.options, stored);
      if (mapped === null) continue;
      definition = target;
      value = mapped;
      at = own.mergedInto.code;
    } else if (own.status !== 'active') {
      continue;
    }
    if (isFoodFactsAttribute(at) || isFoodFactsAttribute(code)) continue;
    const raw = plain(value, definition, input.locale);
    if (raw === null || raw === undefined) continue;
    if (at === ORIGIN_ATTRIBUTE) {
      const countries = Array.isArray(raw) ? raw : [raw];
      for (const entry of countries as unknown[]) {
        if (typeof entry !== 'string') continue;
        const country = countryCodeOf(entry);
        if (country === null) continue;
        facets.add(`${ORIGIN_ATTRIBUTE}=${country}`);
        const name = countryName(country);
        if (name !== null) words.push(name);
      }
      continue;
    }
    switch (definition.dataType) {
      case 'select':
      case 'multi-select': {
        // A value stored before a select was converted to a multi-select is one code (A8).
        const picked =
          definition.dataType === 'select' || typeof raw === 'string'
            ? [raw]
            : Array.isArray(raw)
              ? raw
              : [];
        for (const entry of picked as unknown[]) {
          const resolved = resolveOption(definition, entry);
          if (resolved === null) continue;
          if (definition.canBeFilter) facets.add(`${at}=${resolved.code}`);
          if (definition.searchable) {
            const label = labelOf(resolved.option.labels, input.locale);
            if (label !== null) words.push(label);
          }
        }
        break;
      }
      case 'boolean':
        if (raw === true && definition.canBeFilter) facets.add(`${at}=true`);
        break;
      case 'integer':
      case 'decimal': {
        if (!definition.canBeFilter) break;
        const text = typeof raw === 'number' && Number.isFinite(raw) ? String(raw) : raw;
        if (typeof text === 'string' && NUMBER.test(text)) numbers[at] = Number(text);
        break;
      }
      case 'text':
        if (definition.searchable && typeof raw === 'string' && raw.trim() !== '') {
          words.push([...raw.trim()].slice(0, MAX_SEARCH_TEXT_VALUE).join(''));
        }
        break;
      default:
        break;
    }
  }
  const searchText = [
    ...new Set(words.map((word) => word.trim()).filter((word) => word !== '')),
  ].join(' ');
  return {
    searchText: [...searchText].slice(0, MAX_SEARCH_TEXT).join(''),
    facets: [...facets].sort().slice(0, MAX_FACET_CODES),
    numbers,
  };
}

/** The most variants of one product the index keeps (Market `maxVariantsPerProduct` is 100). */
export const MAX_INDEXED_VARIANTS = 100;

/**
 * The facets of one variant's axis values (variants V8, pure): `attribute=<option code>`, with a
 * merged attribute or option followed to its target (A8), for active single-choice definitions that
 * can be a filter. A value the definition cannot read is left out, never indexed raw.
 */
export function buildVariantFacets(input: {
  readonly optionValues: Readonly<Record<string, unknown>>;
  readonly definitions: ReadonlyMap<string, SearchDefinition>;
}): string[] {
  const facets = new Set<string>();
  for (const [code, stored] of Object.entries(input.optionValues)) {
    const own = input.definitions.get(code);
    if (own === undefined || stored === undefined || stored === null) continue;
    let definition: SearchDefinition = own;
    let value: unknown = stored;
    let at = code;
    if (own.mergedInto != null) {
      const target = input.definitions.get(own.mergedInto.code);
      if (target === undefined || target.status !== 'active') continue;
      const mapped = mergedValue(own.mergedInto.options, stored);
      if (mapped === null) continue;
      definition = target;
      value = mapped;
      at = own.mergedInto.code;
    } else if (own.status !== 'active') {
      continue;
    }
    if (definition.dataType !== 'select' || !definition.canBeFilter) continue;
    const resolved = resolveOption(definition, value);
    if (resolved !== null) facets.add(`${at}=${resolved.code}`);
  }
  return [...facets].sort();
}

/** A variant's automatic label in the locale, else an English one, else null (pure). */
export function variantLabelOf(labels: unknown, locale: string): string | null {
  if (!isRecord(labels)) return null;
  const texts: Record<string, string> = {};
  for (const [key, text] of Object.entries(labels)) {
    if (typeof text === 'string') texts[key] = text;
  }
  return labelOf(texts, locale);
}

/** Adds variant labels to an attribute search text as extra words, within the limit (pure). */
export function withVariantWords(searchText: string, labels: readonly (string | null)[]): string {
  const words = [searchText, ...labels.flatMap((label) => (label === null ? [] : [label]))]
    .map((word) => word.trim())
    .filter((word) => word !== '');
  return [...[...new Set(words)].join(' ')].slice(0, MAX_SEARCH_TEXT).join('');
}
