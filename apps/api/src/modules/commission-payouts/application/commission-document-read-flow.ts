import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { CommissionAmounts, CommissionDocumentParties } from '../domain/commission-document';
import { findReadablePayout, type PayoutOrdersFailure, type Reader } from './payout-orders-flow';
import type {
  CommissionDocumentCipher,
  CommissionDocumentRepository,
  CommissionLineGroup,
  StoredCommissionDocument,
  StoredCommissionNote,
} from './ports/commission-documents';
import type { OrderLabels } from './ports/order-labels';
import type { PayoutRepository } from './ports/payout.repository';

// Mondapac's tax invoice for the commission of one payout, with the notes that adjust it (tax 3.5): an
// admin reads any payout's of the Market, a seller its own. Read only.

export interface CommissionDocumentReadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly payouts: Pick<PayoutRepository, 'find'>;
  readonly documents: Pick<CommissionDocumentRepository, 'findOfPayout' | 'groupsOf' | 'notesOf'>;
  readonly cipher: Pick<CommissionDocumentCipher, 'open'>;
  readonly orderLabels: OrderLabels;
}

export type CommissionInvoiceFailure =
  | PayoutOrdersFailure
  /** The reader may see the payout, and it has no invoice: none was needed, or it is not issued yet. */
  | { readonly code: 'commission-payouts.commission-invoice-not-found' };

interface DocumentView {
  readonly documentId: Id<'CommissionDocument'>;
  readonly documentNumber: string;
  readonly issuedAt: Temporal.Instant;
  readonly issuedOn: Temporal.PlainDate;
  readonly charged: CommissionAmounts;
  readonly returned: CommissionAmounts;
  /** As they were on the day of issue. Null once the names were erased at the end of the retention. */
  readonly parties: CommissionDocumentParties | null;
}

export interface CommissionNoteView extends DocumentView {
  /** Null when the reader may not see orders, or it cannot be read. */
  readonly orderReference: string | null;
}

export interface CommissionInvoiceView extends DocumentView {
  readonly payoutId: Id<'Payout'>;
  readonly currency: string;
  readonly lines: readonly CommissionLineGroup[];
  /** The newest {@link MAX_NOTES}, newest first. */
  readonly notes: readonly CommissionNoteView[];
  readonly noteCount: number;
}

/** Notes on one page; a payout with more refunds than that says how many there are. */
export const MAX_NOTES = 50;

const viewOf = (
  document: StoredCommissionDocument,
  parties: CommissionDocumentParties | null,
): DocumentView => ({
  documentId: document.id,
  documentNumber: document.documentNumber,
  issuedAt: document.issuedAt,
  issuedOn: document.issuedOn,
  charged: document.charged,
  returned: document.returned,
  parties,
});

export async function viewCommissionInvoice(
  deps: CommissionDocumentReadDependencies,
  context: CallContext,
  audience: Reader['kind'],
  input: { readonly payoutId: unknown },
): Promise<Result<CommissionInvoiceView, CommissionInvoiceFailure>> {
  const { market } = context;
  const read = await deps.unitOfWork.run<
    {
      readonly invoice: StoredCommissionDocument;
      readonly parties: CommissionDocumentParties | null;
      readonly lines: readonly CommissionLineGroup[];
      readonly notes: readonly {
        readonly note: StoredCommissionNote;
        readonly parties: CommissionDocumentParties | null;
      }[];
      readonly count: number;
    },
    CommissionInvoiceFailure
  >(
    market,
    async () => {
      const payout = await findReadablePayout(deps, context, audience, input?.payoutId);
      if (!payout.ok) return payout;
      const invoice = await deps.documents.findOfPayout(market, payout.value);
      if (invoice === null) {
        return err({ code: 'commission-payouts.commission-invoice-not-found' });
      }
      const partiesOf = ({ id, partiesSealed }: StoredCommissionDocument) =>
        deps.cipher.open(market, id, partiesSealed);
      const found = await deps.documents.notesOf(market, invoice.id, MAX_NOTES);
      const notes = [];
      for (const note of found.notes) notes.push({ note, parties: await partiesOf(note) });
      return ok({
        invoice,
        parties: await partiesOf(invoice),
        lines: await deps.documents.groupsOf(market, invoice.id),
        notes,
        count: found.count,
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { invoice, parties, lines, notes, count } = read.value;
  const labels = await deps.orderLabels.labelsOf(context, {
    sellerOrderIds: notes.map(({ note }) => note.sellerOrderId),
  });
  return ok({
    ...viewOf(invoice, parties),
    payoutId: invoice.payoutId!,
    currency: invoice.currency,
    lines,
    notes: notes.map(({ note, parties: named }) => ({
      ...viewOf(note, named),
      orderReference: labels.sellerOrders.get(note.sellerOrderId)?.reference ?? null,
    })),
    noteCount: count,
  });
}
