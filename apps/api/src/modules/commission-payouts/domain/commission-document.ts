import type { Id, Temporal } from '@mondapac/shared-kernel';
import { isCredit, type LedgerKind } from './ledger';
import { countedRows, type BreakdownEntry } from './payout-breakdown';

// Mondapac's own tax documents to a seller (tax 3.5; ADR-0073, note of 27 Dec 2026): the invoice for the
// commission of one payout, and the adjustment note for commission that a refund gave back afterwards.
// They say what the ledger says and nothing else: every amount is a sum of ledger rows, and each posting
// (the commission of a seller order, or what one refund gave back of it) is on one document only.

export const COMMISSION_DOCUMENT_KINDS = ['invoice', 'adjustment'] as const;
/** Also the number series: each seller has one of each. */
export type CommissionDocumentKind = (typeof COMMISSION_DOCUMENT_KINDS)[number];

/**
 * `payout`: the payout took the order. `outside`: the order brings no money, so no payout ever takes it,
 * but its commission stays (a lost dispute). `earlier`: a refund of an order an earlier invoice holds.
 */
export type CommissionLineBasis = 'payout' | 'outside' | 'earlier';

const PREFIX: Readonly<Record<CommissionDocumentKind, string>> = {
  invoice: 'COM',
  adjustment: 'CMA',
};

/** `COM-7KQ4M-000001`. The database checks the same (`guard_commission_document_number`). */
export const commissionDocumentNumber = (
  kind: CommissionDocumentKind,
  seriesCode: string,
  sequenceNumber: bigint,
): string => `${PREFIX[kind]}-${seriesCode}-${sequenceNumber.toString().padStart(6, '0')}`;

export interface CommissionAmounts {
  /** The commission without its tax, and the tax, each as the ledger rounded it. */
  readonly commission: bigint;
  readonly tax: bigint;
}

export interface CommissionDocumentLine extends CommissionAmounts {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderId: Id<'Order'>;
  /** Null: the commission itself. Set: what this refund gave back of it. */
  readonly refundId: Id<'Refund'> | null;
  readonly basis: CommissionLineBasis;
  /** The goods the commission is worked out on. */
  readonly base: bigint;
  /** Null when the order's lines carry several rates. */
  readonly commissionRateBps: number | null;
  readonly taxRateBps: number;
}

/** Who the document is from and to, sealed once issued. */
export interface CommissionDocumentParties {
  readonly issuer: CommissionDocumentParty;
  /** The seller; a seller with no business number on file has none on the document. */
  readonly recipient: CommissionDocumentParty;
}
export interface CommissionDocumentParty {
  readonly legalName: string;
  readonly businessNumber: { readonly scheme: string; readonly number: string } | null;
}

export interface CommissionDocument {
  readonly id: Id<'CommissionDocument'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly kind: CommissionDocumentKind;
  readonly payoutId: Id<'Payout'> | null;
  readonly refundId: Id<'Refund'> | null;
  readonly invoiceId: Id<'CommissionDocument'> | null;
  readonly ruleVersionId: string | null;
  readonly sequenceNumber: bigint;
  readonly documentNumber: string;
  readonly issuedAt: Temporal.Instant;
  /** The day on the document, in `zone`. */
  readonly issuedOn: Temporal.PlainDate;
  readonly zone: string;
  readonly charged: CommissionAmounts;
  readonly returned: CommissionAmounts;
}

/** A ledger row, as far as a document needs it. */
export type CommissionPosting = BreakdownEntry & {
  readonly baseAmount: bigint | null;
  readonly sourceId: string | null;
};

/** The rows of a posting: the commission, and the tax on it. Always both, once the order froze a tax. */
const COMMISSION_KINDS: readonly LedgerKind[] = ['commission', 'refund-commission'];
export const COMMISSION_TAX_KINDS: readonly LedgerKind[] = [
  'commission-tax',
  'refund-commission-tax',
];

const sumOf = (
  rows: readonly CommissionPosting[],
  value: (row: CommissionPosting) => bigint,
): bigint => rows.reduce((total, row) => total + value(row), 0n);

/** One posting as a line; null when it has no tax row: the order was placed without the tax. */
function lineOf(
  rows: readonly CommissionPosting[],
  basis: CommissionLineBasis,
): CommissionDocumentLine | null {
  const taxes = rows.filter(({ kind }) => COMMISSION_TAX_KINDS.includes(kind));
  const commissions = rows.filter(({ kind }) => COMMISSION_KINDS.includes(kind));
  const [first] = commissions;
  const taxRateBps = taxes[0]?.rateBps ?? null;
  if (first === undefined || taxRateBps === null) return null;
  return {
    sellerOrderId: first.sellerOrderId,
    orderId: first.orderId,
    refundId: first.sourceId as Id<'Refund'> | null,
    basis,
    base: sumOf(commissions, ({ baseAmount }) => baseAmount ?? 0n),
    commission: sumOf(commissions, ({ amountMinor }) => amountMinor),
    tax: sumOf(taxes, ({ amountMinor }) => amountMinor),
    commissionRateBps: commissions.every(({ rateBps }) => rateBps === first.rateBps)
      ? first.rateBps
      : null,
    taxRateBps,
  };
}

const isPosting = ({ kind }: CommissionPosting) =>
  COMMISSION_KINDS.includes(kind) || COMMISSION_TAX_KINDS.includes(kind);
const isCharge = (row: CommissionPosting) => isPosting(row) && !isCredit(row.kind);
const isReturn = (row: CommissionPosting) => isPosting(row) && isCredit(row.kind);

/** What one refund gave back, from the rows of its seller order; null when that carries no tax. */
export const returnLineOf = (
  rows: readonly CommissionPosting[],
  refundId: string,
  basis: CommissionLineBasis,
): CommissionDocumentLine | null =>
  lineOf(
    rows.filter((row) => isReturn(row) && row.sourceId === refundId),
    basis,
  );

export const isNothing = ({ commission, tax }: CommissionAmounts): boolean =>
  commission === 0n && tax === 0n;

export interface TakenOrder {
  readonly lines: readonly CommissionDocumentLine[];
  /** The refunds that need no document: their order's whole commission was given back unbilled. */
  readonly closed: readonly Id<'Refund'>[];
}

/** The lines of one seller order that no document holds yet, from the rows that count. */
export function takeOrder(
  rows: readonly CommissionPosting[],
  basis: CommissionLineBasis,
): TakenOrder {
  const charge = lineOf(rows.filter(isCharge), basis);
  if (charge === null) return { lines: [], closed: [] };
  const refundIds = new Set(rows.filter(isReturn).map(({ sourceId }) => sourceId as Id<'Refund'>));
  const returns = [...refundIds].flatMap((id) => returnLineOf(rows, id, basis) ?? []);
  const given = totalOf(returns);
  return charge.commission === given.commission && charge.tax === given.tax
    ? { lines: [], closed: [...refundIds] }
    : {
        lines: [charge, ...returns.filter((line) => !isNothing(line))],
        closed: returns.filter(isNothing).map(({ refundId }) => refundId!),
      };
}

/**
 * Whether an order with these sums per kind brings the seller no money while taxed commission is left on
 * it: no payout ever takes it, and its commission is owed an invoice all the same.
 */
export function isBilledOutside(sums: ReadonlyMap<LedgerKind, bigint>): boolean {
  if (!COMMISSION_TAX_KINDS.some((kind) => sums.has(kind))) return false;
  let net = 0n;
  let left = 0n;
  for (const [kind, amount] of sums) {
    const signed = isCredit(kind) ? amount : -amount;
    net += signed;
    if (COMMISSION_KINDS.includes(kind) || COMMISSION_TAX_KINDS.includes(kind)) left -= signed;
  }
  return net <= 0n && left > 0n;
}

/** The rows the payout counted when it took `amount` for the order; by the clock when none add up. */
export const countedBy = (
  amount: bigint,
  takenAt: Temporal.Instant,
  rows: readonly CommissionPosting[],
): readonly CommissionPosting[] =>
  countedRows(amount, takenAt, rows) ??
  rows.filter(({ recordedAtMs }) => recordedAtMs <= takenAt.epochMilliseconds);

export const totalOf = (lines: readonly CommissionAmounts[]): CommissionAmounts =>
  lines.reduce<CommissionAmounts>(
    (total, { commission, tax }) => ({
      commission: total.commission + commission,
      tax: total.tax + tax,
    }),
    { commission: 0n, tax: 0n },
  );

export const chargedOf = (lines: readonly CommissionDocumentLine[]): CommissionAmounts =>
  totalOf(lines.filter(({ refundId }) => refundId === null));
export const returnedOf = (lines: readonly CommissionDocumentLine[]): CommissionAmounts =>
  totalOf(lines.filter(({ refundId }) => refundId !== null));

/**
 * Which returns of earlier invoices this invoice takes, in the order given: each whole, and only while
 * neither the commission nor the tax of the invoice falls below zero. The others wait.
 */
export function returnsThatFit(
  lines: readonly CommissionDocumentLine[],
  returns: readonly CommissionDocumentLine[],
): readonly CommissionDocumentLine[] {
  const [charged, returned] = [chargedOf(lines), returnedOf(lines)];
  let commission = charged.commission - returned.commission;
  let tax = charged.tax - returned.tax;
  return returns.filter((line) => {
    if (line.commission > commission || line.tax > tax) return false;
    commission -= line.commission;
    tax -= line.tax;
    return true;
  });
}
