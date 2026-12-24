import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import {
  ONCE_PER_DELIVERY,
  type CourierChargeKind,
  type CourierInvoiceLine,
  type InvoiceLineResult,
  type InvoiceStatus,
} from './courier-invoice';

// What an admin may decide on a line of a courier's invoice (delivery cost report, phase 3). Pure.

/**
 * `accept`: the billed amount is right. `dispute`: it is not, the estimate stays. `set-kind`: an
 * already billed line was another kind of charge. `undo`: one step back, until Confirm. `close`:
 * a dispute of a confirmed invoice ended without the platform paying.
 */
export const INVOICE_LINE_ACTIONS = ['accept', 'dispute', 'set-kind', 'undo', 'close'] as const;
export type InvoiceLineAction = (typeof INVOICE_LINE_ACTIONS)[number];

/**
 * The kinds an already billed line may be given. Not `delivery`: a delivery is paid once, and what a
 * second trip charge should have been compared with is not known here.
 */
export const REASSIGNABLE_KINDS = ['waiting', 'return', 'cancel', 'adjustment', 'other'] as const;
export type ReassignableKind = (typeof REASSIGNABLE_KINDS)[number];

export type LineDecisionRequest =
  | { readonly action: Exclude<InvoiceLineAction, 'set-kind'> }
  | { readonly action: 'set-kind'; readonly kind: ReassignableKind };

/** Why a line was left as it was. */
export const LINE_SKIP_CODES = [
  /** It matched: there is nothing to decide. */
  'matched',
  /** It has a decision (undo it first), or its dispute is over. */
  'already-decided',
  /** Undo: there is nothing to undo. Settling: the line is not disputed. */
  'not-decided',
  /** No known delivery, or billed already: it can be disputed, never accepted. */
  'not-acceptable',
  /** Only an already billed line can be given another kind. */
  'not-already-billed',
  /** The same charge of the same delivery stands on another line meanwhile. */
  'charge-taken',
] as const;
export type LineSkipCode = (typeof LINE_SKIP_CODES)[number];

/** Whether an action fits the state of the invoice at all. */
export const actionFits = (status: InvoiceStatus, action: InvoiceLineAction): boolean =>
  status === 'open'
    ? action !== 'close'
    : status === 'confirmed' && (action === 'accept' || action === 'close');

/** The key of a charge a delivery is billed for once; null for any other line. */
export const onceKey = (
  line: Pick<CourierInvoiceLine, 'bookingId'>,
  kind: CourierChargeKind,
): `${string}|${string}` | null =>
  line.bookingId !== null && ONCE_PER_DELIVERY.includes(kind) ? `${line.bookingId}|${kind}` : null;

type Decided = Pick<CourierInvoiceLine, 'kind' | 'fileKind' | 'decision'> & {
  readonly result: InvoiceLineResult;
};

const acceptable = ({ result }: CourierInvoiceLine): boolean =>
  result === 'price-different' || result === 'extra-charge';

/**
 * Applies one action to one line of an invoice whose state {@link actionFits}. `taken` says
 * whether another line holds a charge: a disputed line gave its own up, so taking it back (undo,
 * or accepting it after Confirm) must not count the charge twice.
 */
export function decideLine(
  status: InvoiceStatus,
  line: CourierInvoiceLine,
  request: LineDecisionRequest,
  taken: (key: string) => boolean,
): Result<Decided, LineSkipCode> {
  const { kind, fileKind, result, decision } = line;
  const same: Decided = { kind, fileKind, result, decision };
  const isTaken = (of: CourierChargeKind) => {
    const key = onceKey(line, of);
    return key !== null && taken(key);
  };
  if (result === 'matched') return err('matched');

  if (status === 'confirmed') {
    if (decision !== 'disputed') return err('already-decided');
    if (request.action === 'close') return ok({ ...same, decision: 'closed' });
    if (!acceptable(line)) return err('not-acceptable');
    return isTaken(kind) ? err('charge-taken') : ok({ ...same, decision: 'accepted' });
  }

  if (request.action === 'undo') {
    if (decision !== null) {
      const holdsAgain = decision === 'disputed' && result !== 'already-billed';
      return holdsAgain && isTaken(kind) ? err('charge-taken') : ok({ ...same, decision: null });
    }
    return fileKind === null
      ? err('not-decided')
      : ok({ kind: fileKind, fileKind: null, result: 'already-billed', decision: null });
  }
  if (decision !== null) return err('already-decided');
  if (request.action === 'set-kind') {
    if (result !== 'already-billed') return err('not-already-billed');
    if (isTaken(request.kind)) return err('charge-taken');
    return ok({ kind: request.kind, fileKind: kind, result: 'extra-charge', decision: null });
  }
  if (request.action === 'dispute') return ok({ ...same, decision: 'disputed' });
  return acceptable(line) ? ok({ ...same, decision: 'accepted' }) : err('not-acceptable');
}
