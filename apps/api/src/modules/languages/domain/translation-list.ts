import { hasClaimWord } from '@mondapac/shared-kernel';
import { isLegalKey, type TranslationListStatus } from './translation';

// The Translations super list (ADR-0057; language module design 6.3, build phase 7). Pure: no I/O.
// Keys that hold the same English text, and the same translation, are one row; saving the row
// writes the translation of every key it holds. A key whose translation differs from the others
// leaves the group by itself (design: "Translate separately").

/** The built-in views (tabs). The first is the default of a request that names none. */
export const TRANSLATION_VIEWS = [
  'to-translate',
  'needs-approval',
  'english-changed',
  'all',
  'my-edits',
] as const;
export type TranslationView = (typeof TRANSLATION_VIEWS)[number];

export const TRANSLATION_SORTS = ['area', 'uses', 'updated', 'english'] as const;
export type TranslationSort = (typeof TRANSLATION_SORTS)[number];

/** The filter keys of the list, besides the view, the search text and the language. */
export const TRANSLATION_FILTER_KEYS = ['area', 'status', 'claim', 'placeholders'] as const;

/** The optional columns of the export, besides area, English, translation, uses and status. */
export const TRANSLATION_EXPORT_COLUMNS = ['key', 'updated'] as const;
export type TranslationExportColumn = (typeof TRANSLATION_EXPORT_COLUMNS)[number];

/** One key of a row, with the version the translator saw (0 when nothing is saved yet). */
export interface TranslationGroupKey {
  readonly key: string;
  readonly version: number;
}

/** One row of the list: the keys that share an English text and a translation. */
export interface TranslationGroup {
  /** The first key of the row, in key order: stable while the row's keys stay together. */
  readonly id: string;
  readonly keys: readonly TranslationGroupKey[];
  readonly kind: 'site' | 'email' | 'page';
  /** The distinct areas of the keys, in order. */
  readonly areas: readonly string[];
  readonly english: string;
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  /** How many keys (places on the site or in mails) use this text. */
  readonly uses: number;
  /** The latest save of any key of the row. */
  readonly updatedAtMs: number | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
  /** The English holds a claim word, or a key is a legal page: the row needs a second person. */
  readonly claimWord: boolean;
  /** The English holds a placeholder, a plural or a select, or a rich tag. */
  readonly hasPlaceholders: boolean;
}

/** One key as the list joins it: the key, its English and its translation (or none). */
export interface TranslationKeyRow {
  readonly key: string;
  readonly kind: 'site' | 'email' | 'page';
  readonly area: string;
  readonly english: string;
  readonly status: TranslationListStatus;
  readonly text: string | null;
  readonly sensitive: boolean;
  readonly version: number;
  readonly updatedAtMs: number | null;
  readonly mine: boolean;
  readonly approvableByYou: boolean;
}

const PLACEHOLDER = /[{<]/;

/** Groups the keys; the order of the answer is the order of the first key of each group. */
export function groupTranslationKeys(rows: readonly TranslationKeyRow[]): TranslationGroup[] {
  const ordered = rows.slice().sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const byIdentity = new Map<string, TranslationKeyRow[]>();
  for (const row of ordered) {
    const identity = JSON.stringify([
      row.kind,
      row.english,
      row.status,
      row.text,
      row.sensitive,
      row.mine,
      row.approvableByYou,
    ]);
    const bucket = byIdentity.get(identity);
    if (bucket === undefined) byIdentity.set(identity, [row]);
    else bucket.push(row);
  }
  const groups: TranslationGroup[] = [];
  for (const bucket of byIdentity.values()) {
    const first = bucket[0] as TranslationKeyRow;
    const stamps = bucket.flatMap((row) => (row.updatedAtMs === null ? [] : [row.updatedAtMs]));
    groups.push({
      id: first.key,
      keys: bucket.map((row) => ({ key: row.key, version: row.version })),
      kind: first.kind,
      areas: [...new Set(bucket.map((row) => row.area))],
      english: first.english,
      status: first.status,
      text: first.text,
      sensitive: first.sensitive,
      uses: bucket.length,
      updatedAtMs: stamps.length === 0 ? null : Math.max(...stamps),
      mine: first.mine,
      approvableByYou: first.approvableByYou,
      claimWord: hasClaimWord(first.english) || bucket.some((row) => isLegalKey(row.key)),
      hasPlaceholders: PLACEHOLDER.test(first.english),
    });
  }
  return groups.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** What the filter panel, the search box and the tab of a request select. */
export interface TranslationSelector {
  readonly view: TranslationView;
  readonly q: string | null;
  readonly area: string | null;
  readonly status: TranslationListStatus | null;
  readonly claim: boolean;
  readonly placeholders: boolean;
}

/** Whether a row belongs to a built-in view. */
export function inView(group: TranslationGroup, view: TranslationView): boolean {
  switch (view) {
    case 'to-translate':
      return group.status === 'missing' || group.status === 'draft';
    case 'needs-approval':
      return group.status === 'needs-approval';
    case 'english-changed':
      return group.status === 'changed';
    case 'my-edits':
      return group.mine;
    case 'all':
      return true;
  }
}

/** Every filter of the selector except the view (the tab counts follow these). */
export function matchesFilters(group: TranslationGroup, selector: TranslationSelector): boolean {
  if (selector.area !== null && !group.areas.includes(selector.area)) return false;
  if (selector.status !== null && group.status !== selector.status) return false;
  if (selector.claim && !group.claimWord) return false;
  if (selector.placeholders && !group.hasPlaceholders) return false;
  if (selector.q !== null) {
    const needle = selector.q.toLowerCase();
    const hay = `${group.keys.map((k) => k.key).join('\n')}\n${group.english}\n${group.text ?? ''}`;
    if (!hay.toLowerCase().includes(needle)) return false;
  }
  return true;
}

export function sortTranslationGroups(
  groups: readonly TranslationGroup[],
  sort: TranslationSort,
  direction: 'asc' | 'desc',
): TranslationGroup[] {
  const sign = direction === 'asc' ? 1 : -1;
  const byId = (a: TranslationGroup, b: TranslationGroup) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  return groups.slice().sort((a, b) => {
    let order = 0;
    switch (sort) {
      case 'area':
        order = byId(a, b);
        break;
      case 'uses':
        order = a.uses - b.uses;
        break;
      case 'updated':
        order = (a.updatedAtMs ?? 0) - (b.updatedAtMs ?? 0);
        break;
      case 'english':
        order = a.english.localeCompare(b.english, 'en');
        break;
    }
    return order !== 0 ? sign * order : byId(a, b);
  });
}
