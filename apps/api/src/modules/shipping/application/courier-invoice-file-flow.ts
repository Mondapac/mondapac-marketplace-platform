import { csvParser, readImportFile } from '@mondapac/platform-import';
import type { FileRefusal, ImportFormat, ParsedTable } from '@mondapac/platform-import';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { sha256ContentHash } from '../../../platform/hashing/content-hash';
import type {
  CourierChargeKind,
  CourierInvoiceLayout,
  CourierInvoiceMapping,
} from '../domain/courier-invoice';
import {
  COURIER_INVOICE_FILE_LIMITS,
  describeColumns,
  headerKey,
  headerLooksLikeData,
  kindWordsOf,
  type FieldIssue,
  type InvoiceFileColumn,
} from '../domain/courier-invoice-file';
import { isFleetCode, type FleetCode } from '../domain/fleet';
import type { CourierInvoiceDependencies } from './shipping-dependencies';

/** The longest base64 text of a file within the limit. */
export const MAX_INVOICE_BASE64_LENGTH = Math.ceil(COURIER_INVOICE_FILE_LIMITS.fileBytes / 3) * 4;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export type InvoiceFileFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | FileRefusal
  /** The first row holds data, not column names. */
  | { readonly code: 'shipping.courier-invoice-header-missing' };

export type ReadCourierInvoiceFileFailure =
  | { readonly code: 'access.denied' }
  | InvoiceFileFailure
  /** The column asked for does not hold words for a kind of charge; its content is never named. */
  | { readonly code: 'shipping.courier-invoice-kind-column-unsuitable' }
  | { readonly code: 'shipping.unavailable' };

export interface ReadCourierInvoiceFileInput {
  readonly fleet?: unknown;
  /** The file, base64. */
  readonly data?: unknown;
  /** The column whose words are asked for; left out: the remembered layout's. */
  readonly kindColumn?: unknown;
}

export interface CourierInvoiceFileView {
  readonly format: ImportFormat;
  readonly rowCount: number;
  readonly columns: readonly InvoiceFileColumn[];
  /** How this fleet's file with the same header row was mapped last time; null for a new one. */
  readonly layout: CourierInvoiceMapping | null;
  /** The words of the kind column, each with the kind it had in an earlier file of this fleet. */
  readonly kinds: {
    readonly column: number;
    readonly words: readonly { readonly word: string; readonly kind: CourierChargeKind | null }[];
  } | null;
}

/** A fleet the platform can book in this Market; anything else has no invoice to add. */
export function invoiceFleetOf(
  deps: Pick<CourierInvoiceDependencies, 'fleets'>,
  value: unknown,
): FleetCode | null {
  return isFleetCode(value) && deps.fleets.get(value) !== undefined ? value : null;
}

/** The fingerprint a layout is remembered by. */
export const layoutFingerprint = (header: readonly string[]): string =>
  sha256ContentHash(new TextEncoder().encode(headerKey(header))).slice('sha256:'.length);

/**
 * Reads an uploaded invoice file: CSV or XLSX by its content, never by its name, with the shared
 * hardened readers. A formula, a macro workbook or a PDF is refused. The bytes are not kept.
 */
export async function readInvoiceTable(
  deps: Pick<CourierInvoiceDependencies, 'invoiceFileParser'>,
  data: unknown,
): Promise<Result<ParsedTable, InvoiceFileFailure>> {
  const invalid = (code: string) =>
    err({ code: 'validation.failed' as const, fields: [{ path: 'data', code }] });
  if (typeof data !== 'string' || data === '') return invalid('required');
  if (data.length > MAX_INVOICE_BASE64_LENGTH) {
    return err({ code: 'file.too-large', maxBytes: COURIER_INVOICE_FILE_LIMITS.fileBytes });
  }
  if (data.length % 4 !== 0 || !BASE64.test(data)) return invalid('format');
  const table = await readImportFile(
    new Uint8Array(Buffer.from(data, 'base64')),
    COURIER_INVOICE_FILE_LIMITS,
    [csvParser, deps.invoiceFileParser],
  );
  if (!table.ok) return table;
  if (headerLooksLikeData(table.value.header)) {
    return err({ code: 'shipping.courier-invoice-header-missing' });
  }
  return table;
}

/** The kind each word had in the fleet's earlier files; the newest layout wins. */
function knownKinds(layouts: readonly CourierInvoiceLayout[]) {
  const known = new Map<string, CourierChargeKind>();
  for (const { mapping } of layouts) {
    for (const { word, kind } of mapping.kindWords) if (!known.has(word)) known.set(word, kind);
  }
  return known;
}

/**
 * `shipping.read-courier-invoice-file`: the mapping step of a new invoice. Answers the file's column
 * names with a masked look at each, how this fleet's file was mapped last time, and the words of the
 * kind column. Nothing is stored and nothing of the file is logged.
 */
export async function readCourierInvoiceFile(
  deps: Pick<
    CourierInvoiceDependencies,
    'unitOfWork' | 'fleets' | 'invoiceLayouts' | 'invoiceFileParser'
  >,
  context: CallContext,
  input: ReadCourierInvoiceFileInput,
): Promise<Result<CourierInvoiceFileView, ReadCourierInvoiceFileFailure>> {
  const { market } = context;
  const fields: FieldIssue[] = [];
  const fleet = invoiceFleetOf(deps, input?.fleet);
  if (fleet === null) fields.push({ path: 'fleet', code: 'invalid' });
  const asked = input?.kindColumn ?? null;
  if (asked !== null && (typeof asked !== 'number' || !Number.isInteger(asked) || asked < 0)) {
    fields.push({ path: 'kindColumn', code: 'invalid' });
  }
  if (fields.length > 0 || fleet === null) return err({ code: 'validation.failed', fields });

  const read = await readInvoiceTable(deps, input.data);
  if (!read.ok) return read;
  const table = read.value;
  const askedColumn = asked as number | null;
  if (askedColumn !== null && askedColumn >= table.header.length) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'kindColumn', code: 'out-of-range' }],
    });
  }

  const remembered = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.invoiceLayouts.ofFleet(market, fleet)),
    { readOnly: true },
  );
  if (!remembered.ok) return err({ code: 'shipping.unavailable' });
  const fingerprint = layoutFingerprint(table.header);
  const layout =
    remembered.value.find((candidate) => candidate.fingerprint === fingerprint)?.mapping ?? null;

  const column = askedColumn ?? layout?.columns.kind ?? null;
  const words = column === null ? null : kindWordsOf(table, column);
  if (askedColumn !== null && words === null) {
    return err({ code: 'shipping.courier-invoice-kind-column-unsuitable' });
  }
  const known = knownKinds(remembered.value);
  return ok({
    format: table.format,
    rowCount: table.rowCount,
    columns: describeColumns(table),
    layout,
    kinds:
      column === null || words === null
        ? null
        : { column, words: words.map((word) => ({ word, kind: known.get(word) ?? null })) },
  });
}
