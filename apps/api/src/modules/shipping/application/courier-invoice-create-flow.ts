import { Logger } from '@nestjs/common';
import { err, ok, parseMinorUnits } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { auditCode, CourierInvoiceAdded } from '../domain/audit';
import type { CourierInvoice, CourierInvoiceMapping, KindWord } from '../domain/courier-invoice';
import {
  isCalendarDay,
  MAX_KIND_WORDS,
  parseInvoiceMapping,
  readInvoiceLines,
  type CourierInvoiceFileLines,
  type FieldIssue,
  type InvoiceRowsRefusal,
} from '../domain/courier-invoice-file';
import { matchInvoiceLines, type MatchOutcome } from '../domain/courier-invoice-match';
import {
  invoiceFleetOf,
  layoutFingerprint,
  readInvoiceTable,
  type InvoiceFileFailure,
} from './courier-invoice-file-flow';
import type { InvoiceOrderFactsAnswer } from './ports/invoice-order-facts';
import type { CourierInvoiceDependencies } from './shipping-dependencies';

const logger = new Logger('CourierInvoices');

export const MAX_INVOICE_NUMBER_CHARS = 60;
/** The digits of an invoice total in minor units. */
const MAX_TOTAL_DIGITS = 12;
/** A file of 5,000 lines is about thirty statements; the default 5 s would be tight under load. */
const CREATE_TIMEOUT_MS = 20_000;

export interface AddCourierInvoiceInput {
  readonly fleet?: unknown;
  /** The number the fleet printed. */
  readonly number?: unknown;
  /** The day on the invoice, `YYYY-MM-DD`. */
  readonly issuedOn?: unknown;
  /** The invoice total, GST included: a string of minor units, `-` in front for a credit note. */
  readonly totalMinor?: unknown;
  readonly data?: unknown;
  readonly mapping?: unknown;
}

export interface AddedCourierInvoice {
  readonly id: Id<'CourierInvoice'>;
  readonly lineCount: number;
  readonly undecidedCount: number;
  /** Rows of the file that are not charges: its total row and empty rows. */
  readonly skipped: CourierInvoiceFileLines['skipped'];
}

export type AddCourierInvoiceFailure =
  | { readonly code: 'access.denied' }
  | InvoiceFileFailure
  | InvoiceRowsRefusal
  | { readonly code: 'shipping.courier-invoice-number-taken' }
  | { readonly code: 'shipping.unavailable' };

/** An amount an admin typed: minor units as a string, `-` in front below zero; null when it is none. */
export function parseSignedMinor(raw: unknown): bigint | null {
  const text = typeof raw === 'string' ? raw : '';
  const digits = parseMinorUnits(text.replace(/^-(?=[1-9])/, ''), MAX_TOTAL_DIGITS);
  if (!digits.ok) return null;
  return text.startsWith('-') ? -digits.value : digits.value;
}

interface Head {
  readonly fleet: CourierInvoice['fleet'];
  readonly number: string;
  readonly issuedOn: string;
  readonly totalMinor: bigint;
}

function parseHead(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: AddCourierInvoiceInput,
): Result<Head, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  const fleet = invoiceFleetOf(deps, input?.fleet);
  if (fleet === null) issues.push({ path: 'fleet', code: 'invalid' });

  const number = typeof input?.number === 'string' ? input.number.trim() : '';
  if (number === '') issues.push({ path: 'number', code: 'required' });
  else if (number.length > MAX_INVOICE_NUMBER_CHARS) {
    issues.push({ path: 'number', code: 'too-long' });
  } else if (/\p{C}/u.test(number)) issues.push({ path: 'number', code: 'format' });

  const issuedOn = typeof input?.issuedOn === 'string' ? input.issuedOn : '';
  const today = deps.clock
    .now()
    .toZonedDateTimeISO(deps.policy.timeZone(context.market))
    .toPlainDate()
    .toString();
  if (!isCalendarDay(issuedOn) || issuedOn < '2000-01-01') {
    issues.push({ path: 'issuedOn', code: 'format' });
  } else if (issuedOn > today) issues.push({ path: 'issuedOn', code: 'future' });

  const totalMinor = parseSignedMinor(input?.totalMinor);
  if (totalMinor === null) issues.push({ path: 'totalMinor', code: 'format' });

  if (issues.length > 0 || fleet === null || totalMinor === null) return err(issues);
  return ok({ fleet, number, issuedOn, totalMinor });
}

/** The mapping's words first, then the ones this layout knew that this file did not use. */
function withKnownWords(
  mapping: CourierInvoiceMapping,
  known: readonly KindWord[],
): CourierInvoiceMapping {
  if (mapping.columns.kind === null) return mapping;
  const used = new Set(mapping.kindWords.map(({ word }) => word));
  const kindWords = [...mapping.kindWords, ...known.filter(({ word }) => !used.has(word))];
  return { ...mapping, kindWords: kindWords.slice(0, MAX_KIND_WORDS) };
}

/** The first and last day of the deliveries: the file's dates, else the days they were booked. */
function periodOf(days: readonly string[]): Pick<CourierInvoice, 'periodFrom' | 'periodTo'> {
  const sorted = [...days].sort();
  return { periodFrom: sorted[0] ?? null, periodTo: sorted[sorted.length - 1] ?? null };
}

const unique = <T>(items: readonly (T | null)[]): readonly T[] => [
  ...new Set(items.filter((item): item is T => item !== null)),
];

/**
 * `shipping.add-courier-invoice`: reads a fleet's file with the admin's mapping, checks every line
 * against the fleet's own bookings and stores the invoice with its lines, open for decisions. It
 * pays nothing and changes no order. The references are resolved by ordering first, outside the
 * unit; the write unit then holds the fleet's lock, so two files of one fleet cannot both take the
 * same charge for the first. The mapping is remembered for the next file with this header row. The
 * file itself is dropped here.
 */
export async function addCourierInvoice(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: AddCourierInvoiceInput,
): Promise<Result<AddedCourierInvoice, AddCourierInvoiceFailure>> {
  const { market, actor } = context;
  if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const head = parseHead(deps, context, input);
  if (!head.ok) return err({ code: 'validation.failed', fields: head.error });
  const { fleet, number, issuedOn, totalMinor } = head.value;
  const currency = deps.policy.currency(market);

  const table = await readInvoiceTable(deps, input.data);
  if (!table.ok) return table;
  const mapping = parseInvoiceMapping(input.mapping, table.value.header.length);
  if (!mapping.ok) return err({ code: 'validation.failed', fields: mapping.error });
  const file = readInvoiceLines(table.value, mapping.value, currency);
  if (!file.ok) return file;
  const { lines } = file.value;

  const carrierReferences = unique(lines.map((line) => line.courierReference));
  const named = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.invoices.bookingsOf(market, fleet, { carrierReferences })),
    { readOnly: true },
  );
  if (!named.ok) return err({ code: 'shipping.unavailable' });
  let orders: InvoiceOrderFactsAnswer;
  try {
    orders = await deps.orderFacts.read(
      context,
      unique(lines.map((line) => line.orderReference)),
      unique(named.value.map((booking) => booking.sellerOrderId)),
    );
  } catch {
    // The error may name a reference of the file: only the fact is logged.
    logger.warn({
      msg: 'shipping.courier-invoice.order-facts-failed',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'shipping.unavailable' });
  }

  const now = deps.clock.now();
  const zone = deps.policy.timeZone(market);
  return deps.unitOfWork.run<AddedCourierInvoice, AddCourierInvoiceFailure>(
    market,
    async () => {
      await deps.invoices.lockFleet(market, fleet);
      if (await deps.invoices.numberTaken(market, fleet, number)) {
        return err({ code: 'shipping.courier-invoice-number-taken' });
      }
      const bookings = await deps.invoices.bookingsOf(market, fleet, {
        carrierReferences,
        sellerOrderIds: unique([...orders.byReference.values()].flat()),
      });
      const fallbacks = await deps.invoices.fallbacksOf(
        market,
        unique(bookings.map((booking) => booking.sellerOrderId)),
      );
      const charged = await deps.invoices.chargesOf(
        market,
        bookings.map((booking) => booking.id),
      );
      const checked: MatchOutcome = matchInvoiceLines({
        fleet,
        currency,
        lines,
        bookings,
        byReference: orders.byReference,
        orders: orders.facts,
        fallbacks,
        charged,
      });

      const dated = unique(lines.map((line) => line.chargedOn));
      const matched = new Set(checked.lines.map((line) => line.booking?.id));
      const booked = bookings
        .filter((booking) => matched.has(booking.id))
        .map((booking) => booking.bookedAt.toZonedDateTimeISO(zone).toPlainDate().toString());
      const invoice: CourierInvoice = {
        id: deps.ids.next<'CourierInvoice'>(),
        fleet,
        number,
        issuedOn,
        status: 'open',
        currency,
        totalMinor,
        fileTotalMinor: file.value.totalMinor,
        estimateMinor: checked.estimateMinor,
        estimatedCount: checked.estimatedCount,
        unknownEstimateCount: checked.unknownEstimateCount,
        lineCount: lines.length,
        undecidedCount: checked.undecidedCount,
        ...periodOf(dated.length > 0 ? dated : booked),
        amountsIncludedGst: mapping.value.amountsIncludeGst,
        noGst: mapping.value.noGst,
        enteredGst: null,
        version: 1,
        createdAt: now,
        createdBy: actor.accountId,
        updatedAt: now,
        updatedBy: actor.accountId,
        confirmedAt: null,
        confirmedBy: null,
        voidedAt: null,
        voidedBy: null,
        voidReason: null,
      };
      await deps.invoices.insert(
        market,
        invoice,
        checked.lines.map(({ booking, ...line }) => ({
          ...line,
          id: deps.ids.next<'CourierInvoiceLine'>(),
          bookingId: booking?.id ?? null,
          sellerOrderId: booking?.sellerOrderId ?? null,
          decision: null,
          decidedAt: null,
          decidedBy: null,
          fileKind: null,
        })),
      );

      const fingerprint = layoutFingerprint(table.value.header);
      const layouts = await deps.invoiceLayouts.ofFleet(market, fleet);
      const before = layouts.find((layout) => layout.fingerprint === fingerprint);
      await deps.invoiceLayouts.save(market, {
        fleet,
        fingerprint,
        mapping: withKnownWords(mapping.value, before?.mapping.kindWords ?? []),
        updatedAt: now,
        updatedBy: actor.accountId,
      });
      await deps.audit.record(
        context,
        CourierInvoiceAdded.entry(invoice.id, {
          after: {
            fleet: auditCode(fleet),
            lineCount: invoice.lineCount,
            undecidedCount: invoice.undecidedCount,
            noGst: invoice.noGst,
          },
        }),
      );
      return ok({
        id: invoice.id,
        lineCount: invoice.lineCount,
        undecidedCount: invoice.undecidedCount,
        skipped: file.value.skipped,
      });
    },
    { timeoutMs: CREATE_TIMEOUT_MS },
  );
}
