import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp, StepUpRefusal } from '../../../platform/authz';
import {
  SHIPPING_COURIER_INVOICE_CONFIRM_STEP_UP,
  SHIPPING_COURIER_INVOICE_VOID_STEP_UP,
} from '../contracts/step-up';
import {
  CourierInvoiceConfirmed as ConfirmedAudit,
  CourierInvoiceLinesDecided,
  CourierInvoiceVoided as VoidedAudit,
  MAX_AUDITED_LINE_IDS,
} from '../domain/audit';
import type { CourierInvoice, CourierInvoiceLine, InvoiceStatus } from '../domain/courier-invoice';
import {
  actionFits,
  decideLine,
  INVOICE_LINE_ACTIONS,
  LINE_SKIP_CODES,
  onceKey,
  REASSIGNABLE_KINDS,
  type InvoiceLineAction,
  type LineDecisionRequest,
  type LineSkipCode,
} from '../domain/courier-invoice-decision';
import { COURIER_INVOICE_FILE_LIMITS, type FieldIssue } from '../domain/courier-invoice-file';
import type { InvoiceLineFilter } from '../domain/courier-invoice-list';
import {
  CourierInvoiceConfirmed,
  CourierInvoiceDisputeSettled,
  CourierInvoiceVoided,
} from '../domain/events';
import { INVOICE_LINE_FILTER_KEYS, parseInvoiceLineFilter } from './courier-invoice-list-flow';
import type { DecidedLine } from './ports/courier-invoice.repository';
import type { CourierInvoiceDependencies } from './shipping-dependencies';
import { isActingAs } from './shipping-review';

// Deciding on the lines of a courier's invoice, confirming it and voiding it (delivery cost report,
// phase 3). Nothing here pays anyone or touches the seller ledger. Every write takes the fleet's
// lock first, so two invoices of one fleet are never judged at the same time.

/** Lines one request may name; a filter reaches every line of the invoice. */
export const MAX_DECISION_IDS = 200;
export const MAX_REASON_CHARS = 500;
/** An invoice holds up to 5,000 lines; the default 5 s would be tight under load. */
export const WRITE_TIMEOUT_MS = 20_000;

const NOT_FOUND = { code: 'shipping.courier-invoice-not-found' } as const;

export type CourierInvoiceStateFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | typeof NOT_FOUND
  /** The invoice is not in a state that allows this. */
  | { readonly code: 'shipping.courier-invoice-confirmed' }
  | { readonly code: 'shipping.courier-invoice-not-confirmed' }
  | { readonly code: 'shipping.courier-invoice-voided' };

export type DecideLinesFailure =
  CourierInvoiceStateFailure | { readonly code: 'shipping.courier-invoice-line-not-found' };

export type CourierInvoiceStepUpFailure =
  | {
      readonly code: 'second-factor.required' | 'second-factor.enrolment-required';
      readonly actionKey: string;
    }
  | { readonly code: 'access.unavailable' };

export type VoidInvoiceFailure =
  | CourierInvoiceStateFailure
  | CourierInvoiceStepUpFailure
  /** Someone changed the invoice since the caller read it. */
  | { readonly code: 'shipping.courier-invoice-conflict' };

export type ConfirmInvoiceFailure =
  | VoidInvoiceFailure
  | { readonly code: 'shipping.courier-invoice-undecided'; readonly undecidedCount: number }
  /** The lines do not sum to the total an admin typed. */
  | { readonly code: 'shipping.courier-invoice-total-mismatch' }
  /** Another confirmed invoice counts these charges already (the first rows, and how many). */
  | {
      readonly code: 'shipping.courier-invoice-charge-taken';
      readonly rows: readonly { readonly rowNumber: number; readonly code: 'charge-taken' }[];
      readonly rowCount: number;
    };

export interface CourierInvoiceState {
  readonly id: Id<'CourierInvoice'>;
  readonly status: InvoiceStatus;
  readonly undecidedCount: number;
  readonly version: number;
}

export interface DecidedLines extends CourierInvoiceState {
  readonly changedCount: number;
  /** The lines the action does not fit, by reason; they stay as they were. */
  readonly skipped: readonly { readonly code: LineSkipCode; readonly count: number }[];
}

export const stateOf = ({
  id,
  status,
  undecidedCount,
  version,
}: CourierInvoice): CourierInvoiceState => ({
  id,
  status,
  undecidedCount,
  version,
});

export const invalid = (...fields: FieldIssue[]) =>
  err({ code: 'validation.failed', fields } as const);

/** A signed-in admin who acts as themselves. */
export function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' && !isActingAs(context)
    ? actor.accountId
    : null;
}

/**
 * The invoice of the path, read again under its fleet's lock; another Market's is not found. The
 * fleet of an invoice never changes, so the first read only names the lock.
 */
export async function lockedInvoice(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  invoiceId: unknown,
): Promise<Result<CourierInvoice, typeof NOT_FOUND>> {
  const id = typeof invoiceId === 'string' ? parseId<'CourierInvoice'>(invoiceId) : null;
  if (id === null || !id.ok) return err(NOT_FOUND);
  const [seen] = await deps.invoiceLists.invoicesByIds(market, [id.value]);
  if (seen === undefined) return err(NOT_FOUND);
  await deps.invoices.lockFleet(market, seen.fleet);
  const [invoice] = await deps.invoiceLists.invoicesByIds(market, [id.value]);
  return invoice === undefined ? err(NOT_FOUND) : ok(invoice);
}

/** Writes the new state; the lock is held, so a version that moved is a bug, not a race. */
export async function save(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  before: CourierInvoice,
  change: Partial<CourierInvoice> & Pick<CourierInvoice, 'updatedAt' | 'updatedBy'>,
): Promise<CourierInvoice> {
  const after = { ...before, ...change, version: before.version + 1 };
  if (!(await deps.invoices.saveState(market, after, before.version))) {
    throw new Error('shipping: a courier invoice changed under its lock');
  }
  return after;
}

const eventOf = (invoice: CourierInvoice) => ({
  aggregateId: invoice.id,
  aggregateVersion: invoice.version,
  occurredAt: invoice.updatedAt,
  payload: { invoiceId: invoice.id },
});

// Decisions

export interface DecideLinesInput {
  readonly invoiceId: unknown;
  readonly action?: unknown;
  /** With `set-kind` only. */
  readonly kind?: unknown;
  /** The chosen lines, or … */
  readonly ids?: unknown;
  /** … every line of a tab, search and filters, as the list reads them. */
  readonly filter?: unknown;
}

type LineSelection =
  { readonly ids: readonly Id<'CourierInvoiceLine'>[] } | { readonly filter: InvoiceLineFilter };

function parseAction(input: DecideLinesInput): Result<LineDecisionRequest, FieldIssue> {
  const action = INVOICE_LINE_ACTIONS.find((candidate) => candidate === input.action);
  if (action === undefined) return err({ path: 'action', code: 'value' });
  if (action !== 'set-kind') {
    return input.kind === undefined ? ok({ action }) : err({ path: 'kind', code: 'unknown' });
  }
  const kind = REASSIGNABLE_KINDS.find((candidate) => candidate === input.kind);
  return kind === undefined ? err({ path: 'kind', code: 'value' }) : ok({ action, kind });
}

/** Exactly one of `ids` and `filter`: a missing choice never means every line. */
function parseSelection({
  ids,
  filter,
}: DecideLinesInput): Result<LineSelection, readonly FieldIssue[]> {
  if ((ids === undefined) === (filter === undefined)) return err([{ path: 'ids', code: 'choice' }]);
  if (filter !== undefined) {
    if (typeof filter !== 'object' || filter === null || Array.isArray(filter)) {
      return err([{ path: 'filter', code: 'type' }]);
    }
    const query = filter as Readonly<Record<string, unknown>>;
    const known: readonly string[] = ['view', 'q', ...INVOICE_LINE_FILTER_KEYS];
    // A filter this version does not know would widen the change: refused, never ignored.
    if (Object.keys(query).some((key) => !known.includes(key))) {
      return err([{ path: 'filter', code: 'unknown-field' }]);
    }
    const issues: FieldIssue[] = [];
    if (query['view'] === undefined) issues.push({ path: 'view', code: 'required' });
    const parsed = parseInvoiceLineFilter(query, issues);
    return issues.length > 0
      ? err(issues.map(({ path, code }) => ({ path: `filter.${path}`, code })))
      : ok({ filter: parsed });
  }
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_DECISION_IDS) {
    return err([{ path: 'ids', code: 'range' }]);
  }
  const parsed = (ids as readonly unknown[]).flatMap((raw) => {
    const id = typeof raw === 'string' ? parseId<'CourierInvoiceLine'>(raw) : null;
    return id !== null && id.ok ? [id.value] : [];
  });
  return parsed.length === ids.length
    ? ok({ ids: [...new Set(parsed)] })
    : err([{ path: 'ids', code: 'format' }]);
}

function misfit(status: InvoiceStatus): CourierInvoiceStateFailure {
  if (status === 'voided') return { code: 'shipping.courier-invoice-voided' };
  return status === 'confirmed'
    ? { code: 'shipping.courier-invoice-confirmed' }
    : { code: 'shipping.courier-invoice-not-confirmed' };
}

/**
 * `shipping.decide-courier-invoice-lines`: one action on the chosen lines, or on every line of a
 * filter. A line it does not fit is left alone and counted by reason, so a bulk choice never
 * overwrites a decision. On an open invoice: accept, dispute, set the kind of an already billed line,
 * undo. On a confirmed one only a disputed line moves: accepted (it counts from now on) or closed.
 */
export async function decideInvoiceLines(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: DecideLinesInput,
): Promise<Result<DecidedLines, DecideLinesFailure>> {
  const { market } = context;
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const request = parseAction(input);
  if (!request.ok) return invalid(request.error);
  const selection = parseSelection(input);
  if (!selection.ok) return invalid(...selection.error);
  const { action } = request.value;

  return deps.unitOfWork.run<DecidedLines, DecideLinesFailure>(
    market,
    async () => {
      const found = await lockedInvoice(deps, market, input.invoiceId);
      if (!found.ok) return found;
      const invoice = found.value;
      if (!actionFits(invoice.status, action)) return err(misfit(invoice.status));
      const lines = await selectedLines(deps, market, invoice.id, selection.value);
      if (lines === null) return err({ code: 'shipping.courier-invoice-line-not-found' });

      const now = deps.clock.now();
      const held = await heldCharges(deps, market, invoice.status, action, lines);
      const changed: DecidedLine[] = [];
      const skipped = new Map<LineSkipCode, number>();
      for (const line of lines) {
        const decided = decideLine(invoice.status, line, request.value, (key) => held.has(key));
        if (!decided.ok) {
          skipped.set(decided.error, (skipped.get(decided.error) ?? 0) + 1);
          continue;
        }
        const { kind, result, decision } = decided.value;
        // The next line of this request sees the charge this one now holds.
        const key = onceKey(line, kind);
        if (key !== null && result !== 'already-billed') held.add(key);
        changed.push({
          ...decided.value,
          id: line.id,
          decidedAt: decision === null ? null : now,
          decidedBy: decision === null ? null : admin,
          counts: invoice.status === 'confirmed' && decision === 'accepted',
        });
      }
      const skips = LINE_SKIP_CODES.flatMap((code) => {
        const count = skipped.get(code);
        return count === undefined ? [] : [{ code, count }];
      });
      if (changed.length === 0) return ok({ ...stateOf(invoice), changedCount: 0, skipped: skips });

      await deps.invoices.saveDecisions(market, invoice.id, changed);
      const tallies = await deps.invoiceLists.tally(market, invoice.id);
      const after = await save(deps, market, invoice, {
        undecidedCount: tallies
          .filter(({ result, decision }) => result !== 'matched' && decision === null)
          .reduce((total, tally) => total + tally.lines, 0),
        updatedAt: now,
        updatedBy: admin,
      });
      await deps.audit.record(
        context,
        CourierInvoiceLinesDecided.entry(invoice.id, {
          after: {
            action,
            kind: request.value.action === 'set-kind' ? request.value.kind : null,
            changedCount: changed.length,
            skippedCount: lines.length - changed.length,
            undecidedCount: after.undecidedCount,
            lineIds: changed.slice(0, MAX_AUDITED_LINE_IDS).map(({ id }) => id),
          },
        }),
      );
      if (invoice.status === 'confirmed') {
        await deps.outbox.append(context, [CourierInvoiceDisputeSettled.record(eventOf(after))]);
      }
      return ok({ ...stateOf(after), changedCount: changed.length, skipped: skips });
    },
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}

/** The chosen lines in the order of the file; null when one of the ids is not a line of the invoice. */
async function selectedLines(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  invoiceId: Id<'CourierInvoice'>,
  selection: LineSelection,
): Promise<readonly CourierInvoiceLine[] | null> {
  if ('filter' in selection) {
    return deps.invoiceLists.lines(
      market,
      invoiceId,
      selection.filter,
      { sort: 'row', direction: 'asc' },
      { offset: 0, limit: COURIER_INVOICE_FILE_LIMITS.rows },
    );
  }
  const lines = await deps.invoiceLists.linesByIds(market, invoiceId, selection.ids);
  return lines.length === selection.ids.length ? lines : null;
}

const bookingsOf = (lines: readonly CourierInvoiceLine[]): readonly Id<'CarrierBooking'>[] => [
  ...new Set(lines.flatMap(({ bookingId }) => bookingId ?? [])),
];

/** The charges other lines hold, read only for the actions that take one. */
async function heldCharges(
  deps: CourierInvoiceDependencies,
  market: MarketContext,
  status: InvoiceStatus,
  action: InvoiceLineAction,
  lines: readonly CourierInvoiceLine[],
): Promise<Set<string>> {
  const takes =
    action === 'undo' || action === 'set-kind' || (status === 'confirmed' && action === 'accept');
  return new Set(takes ? await deps.invoices.chargesOf(market, bookingsOf(lines)) : []);
}

// Confirm and Void

export const versionOf = (raw: unknown): number | null =>
  Number.isSafeInteger(raw) && (raw as number) >= 1 ? (raw as number) : null;

/**
 * Spends the admin's code inside the open unit, right before the change it allows; `subject` names
 * the one record an action's code is bound to.
 */
export async function spendStepUp(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  actionKey: string,
  subject?: string,
): Promise<
  Result<ConsumedStepUp, CourierInvoiceStepUpFailure | { readonly code: 'access.denied' }>
> {
  const spent = await deps.stepUp.consume(context, actionKey, subject);
  if (spent.ok) return ok(spent.value);
  const refused: StepUpRefusal = spent.error;
  if (
    refused.code === 'second-factor.required' ||
    refused.code === 'second-factor.enrolment-required'
  ) {
    return err({ code: refused.code, actionKey: refused.actionKey });
  }
  return err({
    code: refused.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied',
  });
}

/** Rows a refused Confirm names. */
const MAX_NAMED_ROWS = 20;

/**
 * `shipping.confirm-courier-invoice`: the matched and accepted charges become the confirmed cost of
 * their deliveries. Only when every line is decided and the lines sum to the typed total, on the
 * version the admin saw, with a fresh two-step code spent in the unit. It pays nothing.
 */
export async function confirmCourierInvoice(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: { readonly invoiceId: unknown; readonly version?: unknown },
): Promise<Result<CourierInvoiceState, ConfirmInvoiceFailure>> {
  const { market } = context;
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const version = versionOf(input.version);
  if (version === null) return invalid({ path: 'version', code: 'format' });

  return deps.unitOfWork.run<CourierInvoiceState, ConfirmInvoiceFailure>(
    market,
    async () => {
      const found = await lockedInvoice(deps, market, input.invoiceId);
      if (!found.ok) return found;
      const invoice = found.value;
      if (invoice.status !== 'open') return err(misfit(invoice.status));
      if (invoice.version !== version) return err({ code: 'shipping.courier-invoice-conflict' });
      const { undecidedCount } = invoice;
      if (undecidedCount > 0) {
        return err({ code: 'shipping.courier-invoice-undecided', undecidedCount });
      }
      if (invoice.totalMinor !== invoice.fileTotalMinor) {
        return err({ code: 'shipping.courier-invoice-total-mismatch' });
      }
      const all = await selectedLines(deps, market, invoice.id, {
        filter: { view: 'all', text: null, kind: null, decision: null },
      });
      const counting = (all ?? []).filter(
        ({ bookingId, result, decision }) =>
          bookingId !== null && (result === 'matched' || decision === 'accepted'),
      );
      const counted = await deps.invoices.countedElsewhere(
        market,
        invoice.id,
        bookingsOf(counting),
      );
      const taken = counting.filter((line) => {
        const key = onceKey(line, line.kind);
        return key !== null && counted.has(key);
      });
      if (taken.length > 0) {
        return err({
          code: 'shipping.courier-invoice-charge-taken',
          rows: taken
            .slice(0, MAX_NAMED_ROWS)
            .map(({ rowNumber }) => ({ rowNumber, code: 'charge-taken' as const })),
          rowCount: taken.length,
        });
      }
      const spent = await spendStepUp(deps, context, SHIPPING_COURIER_INVOICE_CONFIRM_STEP_UP);
      if (!spent.ok) return spent;

      const now = deps.clock.now();
      await deps.invoices.startCounting(market, invoice.id);
      const after = await save(deps, market, invoice, {
        status: 'confirmed',
        confirmedAt: now,
        confirmedBy: admin,
        updatedAt: now,
        updatedBy: admin,
      });
      await deps.audit.record(
        context,
        ConfirmedAudit.entry(invoice.id, {
          after: {
            lineCount: invoice.lineCount,
            countedCount: counting.length,
            disputedCount: (all ?? []).filter(({ decision }) => decision === 'disputed').length,
            version: after.version,
          },
        }),
      );
      await deps.outbox.append(context, [CourierInvoiceConfirmed.record(eventOf(after))]);
      return ok(stateOf(after));
    },
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}

export function reasonOf(raw: unknown): Result<string, FieldIssue> {
  const reason = typeof raw === 'string' ? raw.trim() : '';
  if (reason === '') return err({ path: 'reason', code: 'required' });
  if (reason.length > MAX_REASON_CHARS) return err({ path: 'reason', code: 'too-long' });
  // Line breaks are fine; any other control character is not text.
  if (/\p{C}/u.test(reason.replace(/\r?\n/g, ''))) return err({ path: 'reason', code: 'format' });
  return ok(reason);
}

/**
 * `shipping.void-courier-invoice`: an open or confirmed invoice counts for nothing any more. Every
 * row stays; its number and its charges are free for another invoice, and the deliveries of a
 * confirmed one go back to the estimate, which is why only that asks for a fresh two-step code.
 */
export async function voidCourierInvoice(
  deps: CourierInvoiceDependencies,
  context: CallContext,
  input: { readonly invoiceId: unknown; readonly version?: unknown; readonly reason?: unknown },
): Promise<Result<CourierInvoiceState, VoidInvoiceFailure>> {
  const { market } = context;
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const version = versionOf(input.version);
  const reason = reasonOf(input.reason);
  if (version === null || !reason.ok) {
    return invalid(
      ...(version === null ? [{ path: 'version', code: 'format' }] : []),
      ...(reason.ok ? [] : [reason.error]),
    );
  }

  return deps.unitOfWork.run<CourierInvoiceState, VoidInvoiceFailure>(
    market,
    async () => {
      const found = await lockedInvoice(deps, market, input.invoiceId);
      if (!found.ok) return found;
      const invoice = found.value;
      if (invoice.status === 'voided') return err({ code: 'shipping.courier-invoice-voided' });
      if (invoice.version !== version) return err({ code: 'shipping.courier-invoice-conflict' });
      const wasConfirmed = invoice.status === 'confirmed';
      if (wasConfirmed) {
        const spent = await spendStepUp(deps, context, SHIPPING_COURIER_INVOICE_VOID_STEP_UP);
        if (!spent.ok) return spent;
      }

      const now = deps.clock.now();
      if (wasConfirmed) await deps.invoices.stopCounting(market, invoice.id);
      const after = await save(deps, market, invoice, {
        status: 'voided',
        voidedAt: now,
        voidedBy: admin,
        voidReason: reason.value,
        updatedAt: now,
        updatedBy: admin,
      });
      await deps.audit.record(
        context,
        VoidedAudit.entry(invoice.id, {
          before: { status: invoice.status },
          after: { status: 'voided', version: after.version },
        }),
      );
      // One that never counted changes no cost: there is nothing to tell.
      if (wasConfirmed) {
        await deps.outbox.append(context, [CourierInvoiceVoided.record(eventOf(after))]);
      }
      return ok(stateOf(after));
    },
    { timeoutMs: WRITE_TIMEOUT_MS },
  );
}
