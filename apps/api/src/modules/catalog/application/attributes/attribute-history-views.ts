import type { AttributeChange } from './attribute-admin-views';
import type { HistoryChange, HistoryGroup } from '../history/revision-history-views';

/**
 * The revision-history wording for attributes (revision history design, phase 1): a revision's
 * raw field changes grouped and worded for people. Pure functions, no I/O. The groups, counts and
 * limits are the shared ones (history/revision-history-views.ts), re-exported here.
 */

export {
  BULK_CHANGE_MIN,
  CHANGE_PAGE_DEFAULT,
  CHANGE_PAGE_MAX,
  HISTORY_EXPORT_MAX_ROWS,
  HISTORY_GROUPS,
  HISTORY_SCAN_MAX,
  HISTORY_SEARCH_MAX,
  REVISION_PAGE_DEFAULT,
  REVISION_PAGE_MAX,
  isBulk,
  matchesSearch,
  orderedChanges,
  summaryOfChanges,
  type GroupCount,
  type HistoryChange,
  type HistoryGroup,
} from '../history/revision-history-views';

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
