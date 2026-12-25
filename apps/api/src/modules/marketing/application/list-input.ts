import { minorUnitExponent } from '@mondapac/shared-kernel';
import type { ExportCell } from '../../../platform/list-export';
import type { FieldIssue } from '../domain/campaign';

// How the super lists of marketing read a query string and write a file; shared by all of them.

/** Rows read and written at a time for a file. */
export const EXPORT_BATCH = 500;
const TEXT_MAX = 100;

export type Query = Readonly<Record<string, unknown>>;

export const absent = (value: unknown): boolean =>
  value === undefined || value === null || value === '';

/** A closed query: only these keys, each once (a repeated key arrives as an array). */
export function closedQuery(
  query: unknown,
  allowed: readonly string[],
  fields: FieldIssue[],
): Query {
  if (query === undefined) return {};
  if (typeof query !== 'object' || query === null || Array.isArray(query)) {
    fields.push({ path: 'query', code: 'type' });
    return {};
  }
  for (const [key, value] of Object.entries(query).slice(0, 50)) {
    if (!allowed.includes(key)) {
      const path = Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�');
      fields.push({ path, code: 'unknown-field' });
    } else if (typeof value !== 'string') {
      fields.push({ path: key, code: 'type' });
    }
  }
  return query as Query;
}

/** The page numbers of a query string are text; the list contract reads whole numbers. */
export function numbered(query: Query): Query {
  const out: Record<string, unknown> = { ...query };
  for (const key of ['page', 'pageSize']) {
    const value = out[key];
    if (typeof value === 'string' && value !== '') {
      out[key] = /^\d{1,4}$/.test(value) ? Number(value) : -1;
    }
  }
  return out;
}

/** A comma-separated list of codes, each once; one unknown code refuses the field. */
export function manyOf<T extends string>(
  query: Query,
  key: string,
  allowed: readonly T[],
  fields: FieldIssue[],
): readonly T[] {
  if (absent(query[key])) return [];
  const parts = new Set(String(query[key]).split(','));
  const found = allowed.filter((one) => parts.has(one));
  if (found.length !== parts.size) fields.push({ path: key, code: 'value' });
  return found;
}

/** The text of the search box, trimmed; null when there is none. */
export function searchText(query: Query, fields: FieldIssue[]): string | null {
  if (absent(query['q'])) return null;
  const text = String(query['q']).trim();
  if (Array.from(text).length > TEXT_MAX) fields.push({ path: 'q', code: 'length' });
  else if (/\p{Cc}/u.test(text)) fields.push({ path: 'q', code: 'format' });
  else return text === '' ? null : text;
  return null;
}

/** An amount as a plain decimal text in its currency's digits (1050 AUD is `10.50`). */
export function amountText(amount: bigint, currency: string): string {
  const exponent = minorUnitExponent(currency);
  const digits = amount.toString().padStart(exponent + 1, '0');
  return exponent === 0 ? digits : `${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
}

export async function* inBatches(
  header: readonly ExportCell[],
  rows: readonly (readonly ExportCell[])[],
): AsyncGenerator<readonly (readonly ExportCell[])[]> {
  yield await Promise.resolve([header]);
  for (let at = 0; at < rows.length; at += EXPORT_BATCH) yield rows.slice(at, at + EXPORT_BATCH);
}
