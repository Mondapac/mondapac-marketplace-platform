// The Add invoice page (delivery cost report, PR 3.4): what the file step answers, the mapping an
// admin builds from it, and the words for a refusal. Text of the file is never here, only the names
// of its columns, a masked look at each and the words of its "type of charge" column.

import type { ApiFailure } from '../../../api/client.ts';
import { minorOf } from '../../../shipping/money.ts';
import type { ChargeKind } from './invoice-types.ts';

/** The API reads at most 5 MiB; a larger file is refused before it is sent. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const NUMBER_MAX = 60;

/** What a column can be used as; each at most once. */
export const ROLES = [
  'courierReference',
  'orderReference',
  'kind',
  'amount',
  'date',
  'gst',
] as const;
export type Role = (typeof ROLES)[number];
export const DATE_FORMATS = ['dmy', 'mdy', 'ymd'] as const;
export type DateFormat = (typeof DATE_FORMATS)[number];

export interface FileColumn {
  readonly index: number;
  readonly name: string;
  readonly sample: 'empty' | 'amount' | 'date' | 'number' | 'code' | 'text';
  /** An amount, or the letters before a code; null for anything else. */
  readonly hint: string | null;
}

export interface FileMapping {
  readonly columns: Readonly<Record<Role, number | null>>;
  readonly dateFormat: DateFormat | null;
  readonly amountsIncludeGst: boolean;
  readonly noGst: boolean;
  readonly kindWords: readonly { readonly word: string; readonly kind: ChargeKind }[];
}

export interface FileAnswer {
  readonly format: 'csv' | 'xlsx';
  readonly rowCount: number;
  readonly columns: readonly FileColumn[];
  /** How this courier's file with the same columns was matched last time. */
  readonly layout: FileMapping | null;
  readonly kinds: {
    readonly column: number;
    readonly words: readonly { readonly word: string; readonly kind: ChargeKind | null }[];
  } | null;
}

export interface AddedInvoice {
  readonly id: string;
  readonly lineCount: number;
  readonly undecidedCount: number;
  readonly skipped: readonly { readonly rowNumber: number; readonly reason: 'total' | 'blank' }[];
}

/** Where the GST of the file is: in the amounts, in its own column on top of them, or nowhere. */
export const GST_CHOICES = ['included', 'added', 'none'] as const;
export type GstChoice = (typeof GST_CHOICES)[number];

/** The choices on the page: a role for each column (by index), and what the roles need. */
export interface Draft {
  readonly roles: Readonly<Record<number, Role>>;
  readonly dateFormat: DateFormat | null;
  /** Null until an admin says: "no GST" is asked again for every file. */
  readonly gst: GstChoice | null;
  /** The kind of each word of the "type of charge" column; a word without one is missing here. */
  readonly kinds: Readonly<Record<string, ChargeKind>>;
}

export const columnOf = (draft: Draft, role: Role): number | null => {
  const found = Object.entries(draft.roles).find(([, value]) => value === role);
  return found === undefined ? null : Number(found[0]);
};

export const kindsOf = (answer: FileAnswer): Draft['kinds'] =>
  Object.fromEntries(
    (answer.kinds?.words ?? []).flatMap(({ word, kind }) => (kind === null ? [] : [[word, kind]])),
  );

/** The choices a file opens with: the remembered ones, or nothing. */
export function draftOf(answer: FileAnswer): Draft {
  const { layout } = answer;
  const roles: Record<number, Role> = {};
  for (const role of ROLES) {
    const index = layout?.columns[role] ?? null;
    // Without its words (the column changed) the remembered type column is chosen again by hand.
    if (index !== null && (role !== 'kind' || answer.kinds !== null)) roles[index] = role;
  }
  return {
    roles,
    dateFormat: layout?.dateFormat ?? null,
    // "No GST" is never remembered: it would store a zero for a courier that charges GST by now.
    gst: layout?.noGst === true ? null : layout?.amountsIncludeGst === false ? 'added' : 'included',
    kinds: kindsOf(answer),
  };
}

/** One role per column and one column per role: the last choice wins. */
export function withRole(draft: Draft, index: number, role: Role | null): Draft {
  const roles = Object.fromEntries(
    Object.entries(draft.roles).filter(([key, value]) => Number(key) !== index && value !== role),
  );
  return { ...draft, roles: role === null ? roles : { ...roles, [index]: role } };
}

/** An invoice without GST has no GST column, and the API refuses one. */
export const withGst = (draft: Draft, gst: GstChoice): Draft => {
  const index = columnOf(draft, 'gst');
  const next = gst === 'none' && index !== null ? withRole(draft, index, null) : draft;
  return { ...next, gst };
};

/** The file will not say how much GST the amounts hold: it stays unknown until an admin enters it. */
export const gstNotStated = (draft: Draft): boolean =>
  draft.gst === 'included' && columnOf(draft, 'gst') === null;

/** What still has to be chosen before the file can be checked (`missing.<key>`). */
export type Missing = 'amount' | 'reference' | 'gst-choice' | 'gst' | 'date-format' | 'kinds';

export function missingOf(draft: Draft, answer: FileAnswer): readonly Missing[] {
  const has = (role: Role) => columnOf(draft, role) !== null;
  const words = has('kind') ? (answer.kinds?.words ?? []) : [];
  return [
    ...(has('amount') ? [] : ['amount' as const]),
    ...(has('courierReference') || has('orderReference') ? [] : ['reference' as const]),
    ...(draft.gst === null ? ['gst-choice' as const] : []),
    ...(draft.gst !== 'added' || has('gst') ? [] : ['gst' as const]),
    ...(has('date') && draft.dateFormat === null ? ['date-format' as const] : []),
    ...(words.some(({ word }) => draft.kinds[word] === undefined) ? ['kinds' as const] : []),
  ];
}

/** The mapping the API is sent; asked only when nothing is missing. */
export function mappingOf(draft: Draft, answer: FileAnswer): FileMapping {
  const columns = Object.fromEntries(
    ROLES.map((role) => [role, columnOf(draft, role)]),
  ) as FileMapping['columns'];
  return {
    columns,
    dateFormat: columns.date === null ? null : draft.dateFormat,
    amountsIncludeGst: draft.gst === 'included',
    noGst: draft.gst === 'none',
    kindWords:
      columns.kind === null
        ? []
        : (answer.kinds?.words ?? []).flatMap(({ word }) => {
            const kind = draft.kinds[word];
            return kind === undefined ? [] : [{ word, kind }];
          }),
  };
}

/** A typed total ("1,926.20", "-18.50" for a credit note) as minor units; null when it is none. */
export function totalMinorOf(text: string, currency: string): string | null {
  const match = /^([-\u2212]?)([\d,]+(?:\.\d+)?)$/.exec(text.trim());
  if (match === null) return null;
  const minor = minorOf((match[2] ?? '').replaceAll(',', ''), currency);
  if (minor === null) return null;
  return match[1] === '' || minor === 0 ? String(minor) : `-${String(minor)}`;
}

/** The fields of the first step, as the API names them. */
export const HEAD_FIELDS = ['fleet', 'number', 'issuedOn', 'totalMinor'] as const;
export type HeadField = (typeof HEAD_FIELDS)[number];

const FILE_CODES = new Set([
  'empty',
  'too-large',
  'unpacked-too-large',
  'unsupported-type',
  'unreadable',
  'too-many-columns',
  'cell-too-long',
  'too-many-rows',
  'formula-cell',
  'no-rows',
  'too-complex',
  'sheet-not-found',
]);

/** Why the file or the invoice was refused: a field of the first step, or a line of its own. */
export type AddProblem =
  | { readonly kind: 'fields'; readonly fields: Readonly<Partial<Record<HeadField, string>>> }
  | {
      readonly kind: 'rows';
      readonly rows: readonly { readonly rowNumber: number; readonly code: string }[];
      readonly count: number;
    }
  | { readonly kind: 'file'; readonly code: string }
  | {
      readonly kind:
        | 'no-lines'
        | 'header-missing'
        | 'kind-column'
        | 'mapping'
        | 'busy'
        | 'denied'
        | 'unavailable';
    };

export function addProblemOf(
  failure: ApiFailure,
  rows: readonly { readonly rowNumber: number; readonly code: string }[],
): AddProblem {
  const { code, details, status } = failure;
  if (code === 'shipping.courier-invoice-number-taken') {
    return { kind: 'fields', fields: { number: 'taken' } };
  }
  if (code === 'validation.failed') {
    const refused = (details?.fields ?? []).flatMap(({ path, code: why }) => {
      const field = HEAD_FIELDS.find((name) => name === path);
      return field === undefined ? [] : [[field, why] as const];
    });
    return refused.length > 0
      ? { kind: 'fields', fields: Object.fromEntries(refused) }
      : { kind: 'mapping' };
  }
  if (code === 'shipping.courier-invoice-rows-invalid') {
    return { kind: 'rows', rows, count: details?.rowCount ?? rows.length };
  }
  if (code === 'shipping.courier-invoice-no-lines') return { kind: 'no-lines' };
  if (code === 'shipping.courier-invoice-header-missing') return { kind: 'header-missing' };
  if (code === 'shipping.courier-invoice-kind-column-unsuitable') return { kind: 'kind-column' };
  if (code === 'file.busy') return { kind: 'busy' };
  if (code === 'request.too-large') return { kind: 'file', code: 'too-large' };
  if (code.startsWith('file.')) {
    const known = code.slice('file.'.length);
    return { kind: 'file', code: FILE_CODES.has(known) ? known : 'unreadable' };
  }
  return { kind: status === 403 ? 'denied' : 'unavailable' };
}
