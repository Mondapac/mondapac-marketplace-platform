import type { CourierChargeKind, InvoiceLineDecision, InvoiceLineResult } from './courier-invoice';
import type { FleetCode } from './fleet';

// The two super lists of courier invoices (delivery cost report, phase 3): the Invoices tab and the
// lines of one invoice. Vocabulary only; the reads are in application/courier-invoice-list-flow.ts.

export const INVOICE_VIEWS = ['all', 'not-finished', 'confirmed', 'voided'] as const;
export type InvoiceView = (typeof INVOICE_VIEWS)[number];

export const INVOICE_SORTS = ['issued', 'added', 'number', 'total', 'difference'] as const;
export type InvoiceSort = (typeof INVOICE_SORTS)[number];

/** How an invoice compares with the estimate; one with a delivery of unknown cost is still compared. */
export const INVOICE_DIFFERENCES = ['over', 'under', 'none'] as const;
export type InvoiceDifference = (typeof INVOICE_DIFFERENCES)[number];

export interface InvoiceListFilter {
  readonly view: InvoiceView;
  /** Part of the number, or of the courier's name (already resolved to `namedFleets`). */
  readonly text: string | null;
  readonly namedFleets: readonly FleetCode[];
  readonly fleet: FleetCode | null;
  /** The invoice's own day, both ends included. */
  readonly issuedFrom: string | null;
  readonly issuedTo: string | null;
  readonly difference: InvoiceDifference | null;
}

/** `problems` is every line that was not matched, decided or not; then one tab per result. */
export const INVOICE_LINE_VIEWS = [
  'problems',
  'price-different',
  'extra-charge',
  'not-found',
  'already-billed',
  'matched',
  'all',
] as const;
export type InvoiceLineView = (typeof INVOICE_LINE_VIEWS)[number];

export const INVOICE_LINE_SORTS = ['row', 'billed', 'estimate', 'charged'] as const;
export type InvoiceLineSort = (typeof INVOICE_LINE_SORTS)[number];

export const INVOICE_LINE_DECISIONS = ['none', 'accepted', 'disputed', 'closed'] as const;
export type InvoiceLineDecisionFilter = (typeof INVOICE_LINE_DECISIONS)[number];

export interface InvoiceLineFilter {
  readonly view: InvoiceLineView;
  /** Part of the courier's reference, the reference in the file or the platform's own. */
  readonly text: string | null;
  readonly kind: CourierChargeKind | null;
  readonly decision: InvoiceLineDecisionFilter | null;
}

/** How many lines of an invoice have each result, and how many of them were decided. */
export interface InvoiceLineTally {
  readonly result: InvoiceLineResult;
  readonly decision: InvoiceLineDecision | null;
  readonly lines: number;
}

export function lineViewCounts(
  tallies: readonly InvoiceLineTally[],
): Readonly<Record<InvoiceLineView, number>> {
  const sum = (of: (tally: InvoiceLineTally) => boolean) =>
    tallies.filter(of).reduce((total, { lines }) => total + lines, 0);
  return Object.fromEntries(
    INVOICE_LINE_VIEWS.map((view) => [
      view,
      sum(({ result }) =>
        view === 'all' ? true : view === 'problems' ? result !== 'matched' : result === view,
      ),
    ]),
  ) as Record<InvoiceLineView, number>;
}

/** The disputed lines nobody settled yet: after Confirm they wait for the courier's answer. */
export const openDisputes = (tallies: readonly InvoiceLineTally[]): number =>
  tallies
    .filter(({ decision }) => decision === 'disputed')
    .reduce((total, { lines }) => total + lines, 0);

/** The problem lines an admin decided on already. */
export const decidedProblems = (tallies: readonly InvoiceLineTally[]): number =>
  tallies
    .filter(({ result, decision }) => result !== 'matched' && decision !== null)
    .reduce((total, { lines }) => total + lines, 0);

/** The fleets whose code, read as words, holds the text (`uber direct`, `mondapac drive`). */
export const fleetsNamed = (text: string, fleets: readonly FleetCode[]): readonly FleetCode[] =>
  fleets.filter((fleet) => fleet.replaceAll('_', ' ').includes(text.toLowerCase()));
