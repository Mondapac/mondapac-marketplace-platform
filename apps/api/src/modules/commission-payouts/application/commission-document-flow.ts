import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import {
  issueDueDocuments,
  type DocumentRun,
  type IssueOutcome,
} from '../../../platform/issued-documents/document-tasks';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  chargedOf,
  commissionDocumentNumber,
  countedBy,
  isNothing,
  returnedOf,
  returnLineOf,
  returnsThatFit,
  takeOrder,
  type CommissionDocumentKind,
  type CommissionDocumentLine,
  type CommissionDocumentParties,
  type CommissionDocumentParty,
} from '../domain/commission-document';
import type {
  CommissionDocumentCipher,
  CommissionDocumentGate,
  CommissionDocumentPeople,
  CommissionDocumentRepository,
  CommissionInvoiceTask,
  CommissionPostingReader,
  CommissionReturnedRule,
  CommissionReturnTask,
} from './ports/commission-documents';
import type { PayoutCursorRepository } from './ports/payout-cursor.repository';
import type { SellerPayoutAccess } from './ports/payout-gateways';
import type { PayoutRepository } from './ports/payout.repository';

// Mondapac's tax invoice to a seller for the commission of each payout, and the note for commission a
// refund gave back after it (tax 3.5; ADR-0073, note of 27 Dec 2026). A payout or a refund never waits for
// one: the unit that makes the money final writes a task, whatever the switch says, and the worker issues
// from the tasks while the Market's switch and the tax adviser's topics are open. Whether Mondapac is
// registered is not asked here: the ledger has the tax only on orders placed while it was, and those stay
// owed a document when the registration ends.

export interface CommissionDocumentDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payouts: Pick<PayoutRepository, 'findWithItems'>;
  readonly cursors: Pick<PayoutCursorRepository, 'hold'>;
  readonly documents: CommissionDocumentRepository;
  readonly postings: CommissionPostingReader;
  readonly gate: CommissionDocumentGate;
  readonly rule: CommissionReturnedRule;
  readonly people: CommissionDocumentPeople;
  readonly cipher: CommissionDocumentCipher;
  readonly access: Pick<SellerPayoutAccess, 'zones'>;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** Why no document could be issued now. A code only: it is logged. */
export type CommissionDocumentRefusal =
  | 'commission-payouts.document.seller-details-missing'
  /** The ledger does not say what the task promised: nothing is guessed. */
  | 'commission-payouts.document.ledger-inconsistent'
  | 'commission-payouts.document.unavailable';

/** One pass of a job. `issuerMissing`: nothing was tried, Business details lack the name or number. */
export type CommissionDocumentIssuing = {
  readonly issued: number;
  readonly issuerMissing: boolean;
  readonly failed: readonly {
    readonly subjectId: string;
    readonly code: CommissionDocumentRefusal;
    readonly fault?: string;
  }[];
  readonly stuck: readonly {
    readonly subjectId: string;
    readonly attempts: number;
    readonly code: CommissionDocumentRefusal;
  }[];
};

/** A payout may hold thousands of orders: its lines are read and written in one unit. */
const INVOICE_TIMEOUT_MS = 30_000;
/** Open returns looked at with one invoice; the next one goes on. */
const MAX_RETURNS = 1000;

type Outcome = IssueOutcome<CommissionDocumentRefusal>;
const UNAVAILABLE = 'commission-payouts.document.unavailable';
const NOTHING_DONE = { issued: 0, failed: [], stuck: [] } as const;

function reported<Task>(
  { issued, failed, stuck }: DocumentRun<Task, CommissionDocumentRefusal>,
  subjectOf: (task: Task) => string,
): CommissionDocumentIssuing {
  const named = <T extends { readonly task: Task }>({ task, ...rest }: T) => ({
    subjectId: subjectOf(task),
    ...rest,
  });
  return { issued, issuerMissing: false, failed: failed.map(named), stuck: stuck.map(named) };
}

/** `issue-commission-invoices`: the invoices of the final payouts. Throws when a rule cannot be read. */
export async function issueCommissionInvoices(
  deps: CommissionDocumentDependencies,
  context: CallContext,
): Promise<Result<CommissionDocumentIssuing, never>> {
  const { market } = context;
  if (!(await deps.gate.invoicesAreOpen(context)))
    return ok({ ...NOTHING_DONE, issuerMissing: false });
  const [rule, issuer, notesOpen] = await Promise.all([
    deps.rule.inForce(context),
    deps.people.issuer(context),
    deps.gate.notesAreOpen(context),
  ]);
  if (issuer === null) return ok({ ...NOTHING_DONE, issuerMissing: true });
  const terms: InvoiceTerms = {
    issuer,
    ruleVersionId: rule.versionId,
    takesReturns: notesOpen && rule.returnedCommission === 'next-invoice',
  };
  const run = await issueDueDocuments<CommissionInvoiceTask, CommissionDocumentRefusal>(
    deps,
    market,
    {
      stillOpen: () => deps.gate.invoicesAreOpen(context),
      findDue: (now, limit) => deps.documents.findDueInvoices(market, now, limit),
      issueOne: (task) => issueInvoice(deps, context, terms, task),
      countRefusal: ({ payoutId }, next) =>
        deps.documents.countInvoiceRefusal(market, payoutId, next),
      unavailable: UNAVAILABLE,
    },
  );
  return run.ok ? ok(reported(run.value, ({ payoutId }) => payoutId)) : run;
}

interface InvoiceTerms {
  readonly issuer: CommissionDocumentParty;
  readonly ruleVersionId: string | null;
  /** Returns of earlier invoices are taken off this one. */
  readonly takesReturns: boolean;
}

interface Addressee {
  readonly zone: string;
  readonly recipient: CommissionDocumentParty;
}

/** Whom the document goes to, and in whose day. Facade reads: never inside a unit. */
async function addresseeOf(
  deps: CommissionDocumentDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  sellerOrderId: Id<'SellerOrder'>,
): Promise<Addressee | CommissionDocumentRefusal> {
  const zones = await deps.access.zones(context, [sellerId]);
  if (zones === 'unavailable') return UNAVAILABLE;
  const zone = zones.get(sellerId)?.zone;
  const recipient = await deps.people.seller(context, sellerId, sellerOrderId);
  return zone === undefined || recipient === null
    ? 'commission-payouts.document.seller-details-missing'
    : { zone, recipient };
}

async function issueInvoice(
  deps: CommissionDocumentDependencies,
  context: CallContext,
  terms: InvoiceTerms,
  { payoutId, sellerId, currency }: CommissionInvoiceTask,
): Promise<Outcome> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        found: await deps.payouts.findWithItems(market, payoutId),
        taxed: await deps.postings.hasTaxedCommission(market, sellerId, currency),
      }),
    { readOnly: true },
  );
  if (!read.ok) return UNAVAILABLE;
  const { found, taxed } = read.value;
  const [first] = found?.items ?? [];
  if (found === null || first === undefined) {
    return 'commission-payouts.document.ledger-inconsistent';
  }
  // Before Mondapac's registration no order carries the tax: no name is read for nothing.
  const addressee = taxed
    ? await addresseeOf(deps, context, sellerId, first.sellerOrderId)
    : 'not-taxed';
  if (typeof addressee === 'string' && addressee !== 'not-taxed') return addressee;
  const amounts = new Map(found.items.map((item) => [item.sellerOrderId, item.amount]));
  const takenAt = found.payout.createdAt;

  const done = await deps.unitOfWork.run<Outcome, never>(
    market,
    async () => {
      // The seller's cursor first, as the payout run does: no payout is made and no other invoice of the
      // seller is written meanwhile, so what is read below is not on another document.
      if (!(await deps.cursors.hold(market, sellerId))) {
        return ok('commission-payouts.document.ledger-inconsistent');
      }
      if (!(await deps.documents.claimInvoice(market, payoutId))) return ok('already-closed');
      if (addressee === 'not-taxed') {
        await deps.documents.dropInvoice(market, payoutId);
        return ok('already-closed');
      }
      const lines: CommissionDocumentLine[] = [];
      const closed: Id<'Refund'>[] = [];
      const take = (order: ReturnType<typeof takeOrder>) => {
        lines.push(...order.lines);
        closed.push(...order.closed);
      };
      const unbilled = async (ids: readonly Id<'SellerOrder'>[]) => {
        const invoices = await deps.documents.invoicesOf(market, ids);
        return ids.filter((id) => !invoices.has(id));
      };
      const inPayout = await unbilled([...amounts.keys()]);
      for await (const chunk of deps.postings.postingsOf(market, sellerId, currency, inPayout)) {
        for (const [id, rows] of chunk) {
          take(
            takeOrder(countedBy(amounts.get(id as Id<'SellerOrder'>)!, takenAt, rows), 'payout'),
          );
        }
      }
      const outside = await unbilled(
        await deps.postings.ordersOutsidePayouts(market, sellerId, currency),
      );
      for await (const chunk of deps.postings.postingsOf(market, sellerId, currency, outside)) {
        for (const rows of chunk.values()) take(takeOrder(rows, 'outside'));
      }
      const earlier = await openReturns(deps, context, { sellerId, currency }, lines);
      closed.push(...earlier.closed);
      if (terms.takesReturns) lines.push(...returnsThatFit(lines, earlier.lines));

      await deps.documents.dropReturns(market, closed);
      if (lines.length === 0) {
        await deps.documents.dropInvoice(market, payoutId);
        return ok('already-closed');
      }
      await issue(deps, context, {
        kind: 'invoice',
        ...{ sellerId, currency, payoutId, refundId: null, invoiceId: null },
        ruleVersionId: terms.ruleVersionId,
        zone: addressee.zone,
        parties: { issuer: terms.issuer, recipient: addressee.recipient },
        lines,
      });
      return ok('issued');
    },
    { timeoutMs: INVOICE_TIMEOUT_MS },
  );
  return done.ok ? done.value : done.error;
}

/**
 * The seller's open returns that this invoice does not hold already. `lines`: those of commission an
 * earlier invoice holds. `closed`: those that will never need a document, because their order's whole
 * commission was given back before any invoice, and no payout holds it.
 */
async function openReturns(
  deps: CommissionDocumentDependencies,
  { market }: CallContext,
  { sellerId, currency }: { readonly sellerId: Id<'Seller'>; readonly currency: string },
  taken: readonly CommissionDocumentLine[],
): Promise<{
  readonly lines: readonly CommissionDocumentLine[];
  readonly closed: readonly Id<'Refund'>[];
}> {
  const here = new Set(taken.map(({ sellerOrderId }) => sellerOrderId));
  const open = (await deps.documents.claimReturns(market, { sellerId }, MAX_RETURNS)).filter(
    ({ sellerOrderId }) => !here.has(sellerOrderId),
  );
  if (open.length === 0) return { lines: [], closed: [] };
  const orders = [...new Set(open.map(({ sellerOrderId }) => sellerOrderId))];
  const invoices = await deps.documents.invoicesOf(market, orders);
  const held = await deps.postings.heldByPayouts(market, orders);
  const rowsOf = new Map<string, Parameters<typeof takeOrder>[0]>();
  for await (const chunk of deps.postings.postingsOf(market, sellerId, currency, orders)) {
    for (const [id, rows] of chunk) rowsOf.set(id, rows);
  }
  const lines: CommissionDocumentLine[] = [];
  const closed: Id<'Refund'>[] = [];
  for (const { refundId, sellerOrderId } of open) {
    const rows = rowsOf.get(sellerOrderId) ?? [];
    if (invoices.has(sellerOrderId)) {
      const line = returnLineOf(rows, refundId, 'earlier');
      if (line === null) continue;
      if (isNothing(line)) closed.push(refundId);
      else lines.push(line);
    } else if (!held.has(sellerOrderId)) {
      const order = takeOrder(rows, 'outside');
      if (order.lines.length === 0 && order.closed.includes(refundId)) closed.push(refundId);
    }
  }
  return { lines, closed };
}

/** `issue-commission-notes`: the notes of the due returns. Throws when a rule cannot be read. */
export async function issueCommissionNotes(
  deps: CommissionDocumentDependencies,
  context: CallContext,
): Promise<Result<CommissionDocumentIssuing, never>> {
  const { market } = context;
  if (!(await deps.gate.notesAreOpen(context)))
    return ok({ ...NOTHING_DONE, issuerMissing: false });
  const [rule, issuer] = await Promise.all([
    deps.rule.inForce(context),
    deps.people.issuer(context),
  ]);
  if (issuer === null) return ok({ ...NOTHING_DONE, issuerMissing: true });
  const waitDays = rule.returnedCommission === 'next-invoice' ? rule.maxWaitDays : 0;
  const run = await issueDueDocuments<CommissionReturnTask, CommissionDocumentRefusal>(
    deps,
    market,
    {
      stillOpen: () => deps.gate.notesAreOpen(context),
      findDue: (now, limit) =>
        deps.documents.findDueReturns(market, {
          ...{ now, limit },
          createdBefore: now.subtract({ hours: waitDays * 24 }),
        }),
      findsInTransaction: true,
      issueOne: (task) => issueNote(deps, context, { issuer, versionId: rule.versionId }, task),
      countRefusal: ({ refundId }, next) =>
        deps.documents.countReturnRefusal(market, refundId, next),
      unavailable: UNAVAILABLE,
    },
  );
  return run.ok ? ok(reported(run.value, ({ refundId }) => refundId)) : run;
}

async function issueNote(
  deps: CommissionDocumentDependencies,
  context: CallContext,
  terms: { readonly issuer: CommissionDocumentParty; readonly versionId: string | null },
  { refundId, sellerId, sellerOrderId }: CommissionReturnTask,
): Promise<Outcome> {
  const { market } = context;
  const addressee = await addresseeOf(deps, context, sellerId, sellerOrderId);
  if (typeof addressee === 'string') return addressee;
  const done = await deps.unitOfWork.run<Outcome, never>(market, async () => {
    const [task] = await deps.documents.claimReturns(market, { refundId }, 1);
    if (task === undefined) return ok('already-closed');
    const invoice = await deps.documents.findInvoiceOf(market, sellerOrderId);
    if (invoice === null) return ok('commission-payouts.document.ledger-inconsistent');
    const { currency, id: invoiceId } = invoice;
    let line: CommissionDocumentLine | null = null;
    const ids = [sellerOrderId];
    for await (const chunk of deps.postings.postingsOf(market, sellerId, currency, ids)) {
      line = returnLineOf(chunk.get(sellerOrderId) ?? [], refundId, 'earlier');
    }
    if (line === null) return ok('commission-payouts.document.ledger-inconsistent');
    if (isNothing(line)) {
      // The refund's share rounded to zero: there is nothing to adjust.
      await deps.documents.dropReturns(market, [refundId]);
      return ok('already-closed');
    }
    await issue(deps, context, {
      kind: 'adjustment',
      ...{ sellerId, currency, payoutId: null, refundId, invoiceId },
      ruleVersionId: terms.versionId,
      zone: addressee.zone,
      parties: { issuer: terms.issuer, recipient: addressee.recipient },
      lines: [line],
    });
    return ok('issued');
  });
  return done.ok ? done.value : done.error;
}

/** Takes the number and writes the document, in the caller's open unit: both or neither. */
async function issue(
  deps: CommissionDocumentDependencies,
  { market }: CallContext,
  wanted: {
    readonly kind: CommissionDocumentKind;
    readonly sellerId: Id<'Seller'>;
    readonly currency: string;
    readonly payoutId: Id<'Payout'> | null;
    readonly refundId: Id<'Refund'> | null;
    readonly invoiceId: Id<'CommissionDocument'> | null;
    readonly ruleVersionId: string | null;
    readonly zone: string;
    readonly parties: CommissionDocumentParties;
    readonly lines: readonly CommissionDocumentLine[];
  },
): Promise<void> {
  const { parties, lines, ...document } = wanted;
  const id = deps.ids.next<'CommissionDocument'>();
  const { sequenceNumber, seriesCode } = await deps.documents.nextNumber(
    market,
    wanted.sellerId,
    wanted.kind,
  );
  const issuedAt = deps.clock.now();
  await deps.documents.issue(
    market,
    {
      ...document,
      id,
      sequenceNumber,
      documentNumber: commissionDocumentNumber(wanted.kind, seriesCode, sequenceNumber),
      issuedAt,
      issuedOn: issuedAt.toZonedDateTimeISO(wanted.zone).toPlainDate(),
      charged: chargedOf(lines),
      returned: returnedOf(lines),
      partiesSealed: await deps.cipher.seal(market, id, parties),
    },
    lines,
  );
}
