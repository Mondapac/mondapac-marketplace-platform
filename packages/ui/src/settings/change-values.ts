import type { SettingsChangeRow } from './settings-history.tsx';
import { formatNumber } from '../format/index.ts';

/**
 * Readable before and after values of a settings history (revision history phase 3). The API
 * gives a changed field's values only when they are plain (a text, a number, a switch, a short
 * list, or empty); a field it names without values is shown as "Changed". Wording comes from the
 * page, so this file knows no language.
 */

export type ChangeValueData =
  string | number | boolean | null | readonly (string | number | boolean)[];

/** One field of a change as the API answers it. */
export interface FieldChangeData {
  readonly field: string;
  readonly before: ChangeValueData;
  readonly after: ChangeValueData;
}

export interface ChangeWords {
  readonly locale: string;
  /** "On" and "Off" for a switch. */
  readonly on: string;
  readonly off: string;
  /** The empty value: "—". */
  readonly empty: string;
  /** The `after` of a field whose values are not shown: "Changed". */
  readonly changed: string;
  /** "audiencePercent" as "Audience percent". */
  readonly fieldLabel: (field: string) => string;
  /** A page's own wording of one value; undefined falls back to the plain wording. */
  readonly value?: (field: string, value: ChangeValueData) => string | undefined;
  /** Word a lower-case code ("customers-only") as "Customers only". Default true. */
  readonly humanizeCodes?: boolean;
}

const plain = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';

const isValue = (value: unknown): value is ChangeValueData =>
  value === null || plain(value) || (Array.isArray(value) && value.every(plain));

/** Whether a value read from the API is one field's change. */
export function isFieldChange(value: unknown): value is FieldChangeData {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Partial<Record<keyof FieldChangeData, unknown>>;
  return typeof row.field === 'string' && isValue(row.before) && isValue(row.after);
}

/** "audiencePercent" as "Audience percent": a field name from the API, worded for a reader. */
export function humanField(name: string): string {
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const CODE = /^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/;

/** "customers-only" as "Customers only"; any other text unchanged. */
export function humanCode(text: string): string {
  if (!CODE.test(text)) return text;
  const spaced = text.replace(/[-_]/g, ' ');
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** One value as the history shows it: "On", "1,250", "Customers only", "a, b", "—". */
export function formatChangeValue(
  field: string,
  value: ChangeValueData,
  words: ChangeWords,
): string {
  const own = words.value?.(field, value);
  if (own !== undefined) return own;
  const one = (item: string | number | boolean): string => {
    if (typeof item === 'boolean') return item ? words.on : words.off;
    if (typeof item === 'number') return formatNumber(item, words.locale);
    if (item === '') return words.empty;
    return words.humanizeCodes === false ? item : humanCode(item);
  };
  if (value === null) return words.empty;
  if (Array.isArray(value)) return value.length === 0 ? words.empty : value.map(one).join(', ');
  return one(value as string | number | boolean);
}

/**
 * The rows of one change's card: every named field, in the API's order, with its values when the
 * API gave them, else an empty before and "Changed".
 */
export function settingsChangeRows(
  fields: readonly string[],
  changes: readonly FieldChangeData[] | undefined,
  words: ChangeWords,
): SettingsChangeRow[] {
  const byField = new Map((changes ?? []).map((change) => [change.field, change]));
  return fields.map((field) => {
    const change = byField.get(field);
    return change === undefined
      ? { label: words.fieldLabel(field), before: '', after: words.changed }
      : {
          label: words.fieldLabel(field),
          before: formatChangeValue(field, change.before, words),
          after: formatChangeValue(field, change.after, words),
        };
  });
}
