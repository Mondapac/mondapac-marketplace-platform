import type { Id, MarketContext } from '@mondapac/shared-kernel';

/** The words of one entry: they are used only while its English is still the English they were written for. */
export interface StartingName {
  /** Null for a country: its code says what it is, whatever its English label. */
  readonly english: string | null;
  readonly text: string;
}

export interface StartingCategoryName extends StartingName {
  /** The short description, for the English description it was written for. */
  readonly description: StartingName | null;
}

/** The names of one language that come with the release, for the entries of the Market's catalog seed. */
export interface StartingNames {
  readonly language: string;
  /** By slug. */
  readonly categories: ReadonlyMap<string, StartingCategoryName>;
  /** By attribute code. */
  readonly attributes: ReadonlyMap<string, StartingName>;
  /** By attribute code, then value code. */
  readonly values: ReadonlyMap<string, ReadonlyMap<string, StartingName>>;
  /** What a specialist human translator should look at later: `category:<slug>`, `attribute:<code>`, `value:<attribute>/<value>`. */
  readonly review: ReadonlySet<string>;
}

/** The checked-in names (`config/catalog-seed/names`); no file, no names. */
export interface StartingNamesSource {
  forMarket(market: Pick<MarketContext, 'marketId'>): readonly StartingNames[];
}

export const STARTING_NAMES_SOURCE = Symbol('STARTING_NAMES_SOURCE');

/** One text of one entry in one language. */
export type NamedEntry =
  | { readonly kind: 'category'; readonly id: Id<'Category'>; readonly language: string }
  | {
      readonly kind: 'attribute';
      readonly id: Id<'AttributeDefinition'>;
      readonly language: string;
    }
  | {
      readonly kind: 'value';
      readonly id: Id<'AttributeDefinition'>;
      readonly value: string;
      readonly language: string;
    };

export const namedEntryKey = (entry: NamedEntry): string =>
  entry.kind === 'value'
    ? `value:${entry.id}:${entry.value}:${entry.language}`
    : `${entry.kind}:${entry.id}:${entry.language}`;

/**
 * Which entries ever had a text in these languages, at any revision. An entry that has none now but
 * had one before lost it to a person, so the release does not write it again.
 */
export interface NamesOnceGiven {
  /** The {@link namedEntryKey} of each. In the open unit of the use case. */
  read(market: MarketContext, languages: readonly string[]): Promise<ReadonlySet<string>>;
}

export const NAMES_ONCE_GIVEN = Symbol('NAMES_ONCE_GIVEN');
