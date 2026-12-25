// The courier invoices of the admin panel (delivery cost report, PR 3.4): the answers of
// `shipping/admin/courier-invoices` and the vocabulary of its two lists. Money is minor units as
// text, GST included.

import type { BadgeTone } from '@mondapac/ui';
import type { ApiFailure } from '../../../api/client.ts';
import type { PagedAnswer } from '../../../shared/paged-list/types.ts';
import { todayIn, type InstantRange } from '../../date-presets.ts';

export const INVOICE_VIEW_PERMISSION = 'shipping.courier-invoice.view';
/** Add, decide, confirm and void; it always comes with the view key. */
export const INVOICE_MANAGE_PERMISSION = 'shipping.courier-invoice.manage';

export const API_INVOICES = 'shipping/admin/courier-invoices';
export const API_FILE_COLUMNS = `${API_INVOICES}/file-columns`;
export const INVOICES_PATH = '/delivery-costs?tab=invoices';
export const NEW_INVOICE_PATH = '/delivery-costs/invoices/new';
export const invoicePath = (id: string): string =>
  `/delivery-costs/invoices/${encodeURIComponent(id)}`;

/** The keys of the saved filters of the two lists. */
export const INVOICES_SAVED_KEY = 'admin.shipping.courier-invoices';
export const LINES_SAVED_KEY = 'admin.shipping.courier-invoice-lines';

export const INVOICE_TABS = ['all', 'not-finished', 'confirmed', 'voided'] as const;
export const DIFFERENCES = ['over', 'under', 'none'] as const;

export const LINE_TABS = [
  'problems',
  'price-different',
  'extra-charge',
  'not-found',
  'already-billed',
  'matched',
  'all',
] as const;
export const CHARGE_KINDS = [
  'delivery',
  'waiting',
  'return',
  'cancel',
  'adjustment',
  'other',
] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];
/** What an already billed line can be named instead: anything but a second delivery. */
export const OTHER_KINDS = CHARGE_KINDS.filter((kind) => kind !== 'delivery');
export const DECISIONS = ['none', 'accepted', 'disputed', 'closed'] as const;
export const SEARCH_MAX = 60;

export type InvoiceStatus = 'open' | 'confirmed' | 'voided';

export interface Invoice {
  readonly id: string;
  readonly fleet: string;
  readonly number: string;
  /** The day on the invoice, YYYY-MM-DD. */
  readonly issuedOn: string;
  readonly status: InvoiceStatus;
  readonly currency: string;
  /** The total an admin typed. */
  readonly totalMinor: string;
  /** The sum of the lines of the file. */
  readonly fileTotalMinor: string;
  readonly estimateMinor: string;
  readonly differenceMinor: string;
  readonly estimatedCount: number;
  /** Deliveries billed with no estimate: said apart, never counted as zero. */
  readonly unknownEstimateCount: number;
  readonly lineCount: number;
  readonly undecidedCount: number;
  readonly periodFrom: string | null;
  readonly periodTo: string | null;
  readonly version: number;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly voidedAt: string | null;
}

export interface InvoiceListAnswer extends PagedAnswer<Invoice> {
  readonly counts: Readonly<Record<string, number>>;
  readonly currency: string;
  readonly fleets: readonly string[];
}

/** What is known about the GST of an invoice. */
export interface InvoiceGst {
  /** The courier charged none, as an admin said when adding it. */
  readonly none: boolean;
  /** The sum of the lines that state it. */
  readonly knownMinor: string;
  /** Lines whose GST the file did not state: said apart, never counted as zero. */
  readonly unknownCount: number;
  /** A GST to enter is `knownMinor`, or lies between these two. */
  readonly fromMinor: string;
  readonly toMinor: string;
  /** The GST of the whole invoice, entered from the paper. */
  readonly entered: {
    readonly minor: string;
    readonly at: string;
    readonly reason: string;
  } | null;
}

export interface InvoiceDetail extends Invoice {
  readonly counts: Readonly<Record<string, number>>;
  readonly decidedCount: number;
  readonly disputedCount: number;
  readonly voidReason: string | null;
  readonly gst: InvoiceGst;
  /** Deliveries of the courier in the days of the invoice that no invoice bills; null: not known. */
  readonly notOnInvoiceCount: number | null;
}

export type LineResult =
  'matched' | 'price-different' | 'extra-charge' | 'not-found' | 'already-billed';

export interface InvoiceLine {
  readonly id: string;
  readonly rowNumber: number;
  readonly courierReference: string | null;
  readonly orderReference: string | null;
  readonly kind: ChargeKind;
  readonly billedMinor: string;
  /** Null: the file did not state it. */
  readonly gstMinor: string | null;
  readonly chargedOn: string | null;
  readonly result: LineResult;
  readonly sellerOrderReference: string | null;
  readonly estimateMinor: string | null;
  readonly decision: 'accepted' | 'disputed' | 'closed' | null;
  /** The kind the file gave, once an admin named another one. */
  readonly fileKind: ChargeKind | null;
}

export type LineAction = 'accept' | 'dispute' | 'set-kind' | 'undo' | 'close';

export interface DecisionAnswer {
  readonly undecidedCount: number;
  readonly changedCount: number;
  readonly skipped: readonly { readonly code: string; readonly count: number }[];
}
export const SKIPPED_CODES = [
  'matched',
  'already-decided',
  'not-decided',
  'not-acceptable',
  'not-already-billed',
  'charge-taken',
] as const;

/** The typed total equals the sum of the file's lines; without that an invoice is never confirmed. */
export const totalMatches = (invoice: Pick<Invoice, 'totalMinor' | 'fileTotalMinor'>): boolean =>
  invoice.totalMinor === invoice.fileTotalMinor;

/** The one word a list or a page title says about an invoice. */
export function statusOf(invoice: Invoice): {
  readonly key: 'to-decide' | 'mismatch' | 'ready' | 'confirmed' | 'voided';
  readonly tone: BadgeTone;
} {
  if (invoice.status === 'confirmed') return { key: 'confirmed', tone: 'success' };
  if (invoice.status === 'voided') return { key: 'voided', tone: 'neutral' };
  if (!totalMatches(invoice)) return { key: 'mismatch', tone: 'critical' };
  if (invoice.undecidedCount > 0) return { key: 'to-decide', tone: 'attention' };
  return { key: 'ready', tone: 'info' };
}

/** The code for the GST of a confirmed invoice: for this invoice at this version only. */
export const gstProofFor = ({ id, version }: Pick<InvoiceDetail, 'id' | 'version'>) => ({
  actionKey: 'shipping.courier-invoice.enter-gst',
  subject: `${id}:${String(version)}`,
});

/** What the lines state, or between that and all that the other lines bill, as the API judges it. */
export const gstFits = (
  gstMinor: string,
  gst: Pick<InvoiceGst, 'knownMinor' | 'fromMinor' | 'toMinor'>,
): boolean =>
  gstMinor === gst.knownMinor ||
  (BigInt(gstMinor) > BigInt(gst.fromMinor) && BigInt(gstMinor) < BigInt(gst.toMinor));

/** Billed less our estimate; a charge nobody expected is all difference, an unknown one has none. */
export function lineDifference(line: InvoiceLine): string | null {
  if (line.estimateMinor === null && estimateMissing(line)) return null;
  return (BigInt(line.billedMinor) - BigInt(line.estimateMinor ?? '0')).toString();
}

/** A delivery we know with no known price: not the same as a charge nobody expected. */
export const estimateMissing = (line: InvoiceLine): boolean =>
  line.estimateMinor === null && (line.result === 'price-different' || line.result === 'matched');

/** What the decision buttons of a line offer, given the invoice and what was decided. */
export function actionsOf(line: InvoiceLine, status: InvoiceStatus): readonly LineAction[] {
  const acceptable = line.result === 'price-different' || line.result === 'extra-charge';
  if (status === 'voided' || line.result === 'matched') return [];
  if (status === 'confirmed') {
    if (line.decision !== 'disputed') return [];
    return acceptable ? ['accept', 'close'] : ['close'];
  }
  if (line.decision !== null) return ['undo'];
  return acceptable ? ['accept', 'dispute'] : ['dispute'];
}

/** An open invoice's undecided line whose kind can be named, or put back to the file's. */
export const canSetKind = (line: InvoiceLine, status: InvoiceStatus): boolean =>
  status === 'open' && line.decision === null && line.result === 'already-billed';
export const canResetKind = (line: InvoiceLine, status: InvoiceStatus): boolean =>
  status === 'open' && line.decision === null && line.fileKind !== null;

/** The invoice's days a date preset means: both ends included, as the API reads them. */
export function daysOf(range: InstantRange | null, zone: string): InstantRange | null {
  if (range === null) return null;
  const from = todayIn(zone, new Date(range.from));
  const to = todayIn(zone, new Date(Date.parse(range.to) - 1));
  return from === null || to === null ? null : { from, to };
}

const CHANGED = new Set([
  'shipping.courier-invoice-conflict',
  'shipping.courier-invoice-confirmed',
  'shipping.courier-invoice-not-confirmed',
  'shipping.courier-invoice-voided',
  'shipping.courier-invoice-undecided',
  'shipping.courier-invoice-not-found',
  'shipping.courier-invoice-gst-known',
  'shipping.courier-invoice-line-not-found',
]);

/** Why a decision, Confirm or Void was refused, in the page's own words (`error.<key>`). */
export type ChangeProblem =
  'changed' | 'total-mismatch' | 'charge-taken' | 'reason' | 'denied' | 'unavailable';

export function problemOf(failure: ApiFailure): ChangeProblem {
  if (CHANGED.has(failure.code)) return 'changed';
  if (failure.code === 'shipping.courier-invoice-total-mismatch') return 'total-mismatch';
  if (failure.code === 'shipping.courier-invoice-charge-taken') return 'charge-taken';
  if (failure.status === 403) return 'denied';
  if (failure.code === 'validation.failed') return 'reason';
  return 'unavailable';
}

/** The rows a refusal names (`details.rows`); empty when it names none. */
export function rowsOf(
  failure: ApiFailure,
): readonly { readonly rowNumber: number; readonly code: string }[] {
  const rows: unknown = failure.details?.rows;
  if (!Array.isArray(rows)) return [];
  return (rows as unknown[]).flatMap((row) => {
    const { rowNumber, code } = (row ?? {}) as { rowNumber?: unknown; code?: unknown };
    return typeof rowNumber === 'number'
      ? [{ rowNumber, code: typeof code === 'string' ? code : '' }]
      : [];
  });
}
