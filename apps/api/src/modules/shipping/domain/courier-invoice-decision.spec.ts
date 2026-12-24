import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { CourierInvoiceLine, InvoiceStatus } from './courier-invoice';
import {
  actionFits,
  decideLine,
  INVOICE_LINE_ACTIONS,
  type LineDecisionRequest,
} from './courier-invoice-decision';

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BOOKING = id<'CarrierBooking'>(1);
const line = (fields: Partial<CourierInvoiceLine> = {}): CourierInvoiceLine => ({
  id: id(2),
  rowNumber: 2,
  courierReference: 'del_1',
  orderReference: null,
  kind: 'delivery',
  billedMinor: 1500n,
  gstMinor: null,
  chargedOn: null,
  result: 'price-different',
  bookingId: BOOKING,
  sellerOrderId: id(3),
  sellerOrderReference: 'MP-AAAA-AAAA-1',
  estimateMinor: 1340n,
  decision: null,
  decidedAt: null,
  decidedBy: null,
  fileKind: null,
  ...fields,
});
const decide = (
  status: InvoiceStatus,
  fields: Partial<CourierInvoiceLine>,
  request: LineDecisionRequest,
  taken: readonly string[] = [],
) => {
  const result = decideLine(status, line(fields), request, (key) => taken.includes(key));
  return result.ok ? result.value : result.error;
};
const accept = { action: 'accept' } as const;
const dispute = { action: 'dispute' } as const;
const undo = { action: 'undo' } as const;
const close = { action: 'close' } as const;
const waiting = { action: 'set-kind', kind: 'waiting' } as const;
const notFound = { result: 'not-found', bookingId: null, estimateMinor: null } as const;
const repeated = { result: 'already-billed', estimateMinor: null } as const;

describe('deciding on a line of a courier invoice', () => {
  it('knows which action fits which invoice', () => {
    const fitting = (status: InvoiceStatus) =>
      INVOICE_LINE_ACTIONS.filter((action) => actionFits(status, action));
    expect(fitting('open')).toEqual(['accept', 'dispute', 'set-kind', 'undo']);
    expect(fitting('confirmed')).toEqual(['accept', 'close']);
    expect(fitting('voided')).toEqual([]);
  });

  it('accepts a price difference or an extra charge, and disputes any problem', () => {
    expect(decide('open', {}, accept)).toMatchObject({ decision: 'accepted' });
    expect(decide('open', { result: 'extra-charge' }, accept)).toMatchObject({
      decision: 'accepted',
      result: 'extra-charge',
    });
    for (const problem of [{}, notFound, repeated]) {
      expect(decide('open', problem, dispute)).toMatchObject({ decision: 'disputed' });
    }
    expect(decide('open', notFound, accept)).toBe('not-acceptable');
    expect(decide('open', repeated, accept)).toBe('not-acceptable');
  });

  it('leaves a matched line and a decided one alone', () => {
    for (const request of [accept, dispute, undo, waiting]) {
      expect(decide('open', { result: 'matched' }, request)).toBe('matched');
    }
    for (const request of [accept, dispute, waiting]) {
      expect(decide('open', { decision: 'disputed' }, request)).toBe('already-decided');
    }
  });

  it('gives only an already billed line another kind, and undo puts it back step by step', () => {
    expect(decide('open', {}, waiting)).toBe('not-already-billed');
    const renamed = decide('open', repeated, waiting);
    expect(renamed).toEqual({
      kind: 'waiting',
      fileKind: 'delivery',
      result: 'extra-charge',
      decision: null,
    });
    const accepted = decide('open', renamed as Partial<CourierInvoiceLine>, accept);
    expect(accepted).toMatchObject({ kind: 'waiting', decision: 'accepted' });
    const undone = decide('open', accepted as Partial<CourierInvoiceLine>, undo);
    expect(undone).toEqual(renamed);
    const back = decide('open', undone as Partial<CourierInvoiceLine>, undo);
    expect(back).toEqual({
      kind: 'delivery',
      fileKind: null,
      result: 'already-billed',
      decision: null,
    });
    expect(decide('open', back as Partial<CourierInvoiceLine>, undo)).toBe('not-decided');
  });

  it('never takes a charge another line holds meanwhile', () => {
    const held = [`${BOOKING}|delivery`, `${BOOKING}|waiting`];
    expect(decide('open', repeated, waiting, held)).toBe('charge-taken');
    expect(decide('open', repeated, { action: 'set-kind', kind: 'other' }, held)).toMatchObject({
      kind: 'other',
    });
    expect(decide('open', { decision: 'disputed' }, undo, held)).toBe('charge-taken');
    // An accepted line held the charge all along, and these two never did.
    expect(decide('open', { decision: 'accepted' }, undo, held)).toMatchObject({ decision: null });
    for (const holdsNothing of [notFound, repeated]) {
      const disputed = { ...holdsNothing, decision: 'disputed' } as const;
      expect(decide('open', disputed, undo, held)).toMatchObject({ decision: null });
    }
    expect(decide('confirmed', { decision: 'disputed' }, accept, held)).toBe('charge-taken');
  });

  it('settles only a disputed line once the invoice is confirmed', () => {
    const disputed = { decision: 'disputed' } as const;
    expect(decide('confirmed', disputed, accept)).toMatchObject({ decision: 'accepted' });
    expect(decide('confirmed', disputed, close)).toMatchObject({ decision: 'closed' });
    expect(decide('confirmed', { ...notFound, ...disputed }, accept)).toBe('not-acceptable');
    expect(decide('confirmed', { ...notFound, ...disputed }, close)).toMatchObject({
      decision: 'closed',
    });
    for (const decision of ['accepted', 'closed'] as const) {
      expect(decide('confirmed', { decision }, accept)).toBe('already-decided');
      expect(decide('confirmed', { decision }, close)).toBe('already-decided');
    }
  });
});
