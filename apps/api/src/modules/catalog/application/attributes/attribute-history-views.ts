import type { AttributeChange } from './attribute-admin-views';

/**
 * The shared revision-history pattern for attributes (revision history design, phase 1): a
 * revision's raw field changes grouped and worded for people. Pure functions, no I/O.
 */

/** The groups of one revision's changes, in the order the History tab shows them. */
export const HISTORY_GROUPS = ['settings', 'added', 'removed', 'changed', 'translations'] as const;
export type HistoryGroup = (typeof HISTORY_GROUPS)[number];

/** A revision with more changes than this is labelled "Bulk change". */
export const BULK_CHANGE_MIN = 20;
/** Revisions per page of the list (default and largest). */
export const REVISION_PAGE_DEFAULT = 20;
export const REVISION_PAGE_MAX = 50;
/** Changes per page of the per-revision and cross-revision lists (default and largest). */
export const CHANGE_PAGE_DEFAULT = 50;
export const CHANGE_PAGE_MAX = 200;
/** Revisions one request reads at most while it looks for a full page; the answer then resumes. */
export const HISTORY_SCAN_MAX = 200;
/** The rows an export holds at most; a larger history is refused whole, never cut. */
export const HISTORY_EXPORT_MAX_ROWS = 20000;
/** The longest search text. */
export const HISTORY_SEARCH_MAX = 120;

/** One change, worded for the History tab and the Changes table. */
export interface HistoryChange {
  readonly group: HistoryGroup;
  /** The raw field key (`bounds.maxLength`, `option.IN.added`). */
  readonly field: string;
  /** What changed in words: "Longest text", "Value added". */
  readonly label: string;
  /** The value code the change belongs to, or null for a setting. */
  readonly item: string | null;
  readonly locale: string | null;
  /** Readable values: "—" for empty, Yes / No, "No limit". */
  readonly before: string;
  readonly after: string;
}

const EMPTY = '—';

const SETTING_LABELS: Readonly<Record<string, string>> = {
  material: 'Material',
  isVariantOption: 'Variant option',
  'bounds.maxLength': 'Longest text',
  'bounds.min': 'Smallest number',
  'bounds.max': 'Largest number',
  'measure.dimension': 'Measure type',
  'measure.units': 'Units',
  'measure.defaultUnit': 'Default unit',
  'measure.decimals': 'Decimals',
  showOnProductPage: 'Shown on the product page',
  searchable: 'Searchable',
  canBeFilter: 'Can be a filter',
  position: 'Position',
  internalNote: 'Internal note',
};
const NO_LIMIT = new Set(['bounds.maxLength', 'bounds.min', 'bounds.max']);

const words = (field: string, value: AttributeChange['before']): string => {
  if (value === null) return NO_LIMIT.has(field) ? 'No limit' : EMPTY;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && value === '') return EMPTY;
  return String(value);
};

/** Words one raw change. A field the table does not know keeps its key as its label. */
export function wordChange(change: AttributeChange): HistoryChange {
  const { field } = change;
  const localized = /^(name|help)\.(.+)$/.exec(field);
  if (localized !== null) {
    return {
      group: 'translations',
      field,
      label: localized[1] === 'name' ? 'Name' : 'Help text',
      item: null,
      locale: localized[2] ?? null,
      before: words(field, change.before),
      after: words(field, change.after),
    };
  }
  const option = /^option\.([^.]+)\.(.+)$/.exec(field);
  if (option !== null) {
    const code = option[1] ?? '';
    const part = option[2] ?? '';
    if (part === 'added') {
      return base('added', field, 'Value added', code, EMPTY, 'Added');
    }
    if (part === 'removed') {
      return base('removed', field, 'Value removed', code, 'Present', 'Removed');
    }
    const label = /^label\.(.+)$/.exec(part);
    if (label !== null) {
      return {
        group: 'translations',
        field,
        label: 'Value label',
        item: code,
        locale: label[1] ?? null,
        before: words(field, change.before),
        after: words(field, change.after),
      };
    }
    return base(
      'changed',
      field,
      part === 'active' ? 'Value active' : part === 'position' ? 'Value position' : part,
      code,
      words(field, change.before),
      words(field, change.after),
    );
  }
  if (field === 'internalNote')
    return base('settings', field, 'Internal note', null, EMPTY, 'Changed');
  return base(
    'settings',
    field,
    SETTING_LABELS[field] ?? field,
    null,
    words(field, change.before),
    words(field, change.after),
  );
}

function base(
  group: HistoryGroup,
  field: string,
  label: string,
  item: string | null,
  before: string,
  after: string,
): HistoryChange {
  return { group, field, label, item, locale: null, before, after };
}

export interface GroupCount {
  readonly group: HistoryGroup;
  readonly count: number;
}

/** The count of each non-empty group, in the display order. */
export function summaryOfChanges(changes: readonly HistoryChange[]): readonly GroupCount[] {
  return HISTORY_GROUPS.flatMap((group) => {
    const count = changes.filter((change) => change.group === group).length;
    return count === 0 ? [] : [{ group, count }];
  });
}

/** Groups first (display order), then the order the diff gave. */
export function orderedChanges(changes: readonly HistoryChange[]): readonly HistoryChange[] {
  return HISTORY_GROUPS.flatMap((group) => changes.filter((change) => change.group === group));
}

export const isBulk = (changes: readonly HistoryChange[]): boolean =>
  changes.length > BULK_CHANGE_MIN;

/** Search over what a person reads: label, item, locale and both values, case ignored. */
export function matchesSearch(change: HistoryChange, needle: string): boolean {
  const text = needle.toLowerCase();
  return [change.label, change.item ?? '', change.locale ?? '', change.before, change.after].some(
    (part) => part.toLowerCase().includes(text),
  );
}
