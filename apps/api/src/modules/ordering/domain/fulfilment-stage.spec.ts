import { Temporal } from '@mondapac/shared-kernel';
import { shipmentStage } from './admin-shipment-list';
import {
  fulfilmentStage,
  ORDER_STAGE_CHIPS,
  ORDER_STAGE_GROUPS,
  ORDER_STAGES,
} from './fulfilment-stage';
import { money } from '@mondapac/shared-kernel';

const T = Temporal.Instant.from('2026-12-01T10:00:00Z');
const base = {
  fulfilment: 'to-ship',
  acceptedAt: null,
  readyAt: null,
  cancelledAt: null,
  refundedInFull: false,
} as const;

describe('fulfilmentStage', () => {
  it('reads the stage of a part, a cancellation winning over a refund and both over progress', () => {
    expect(fulfilmentStage(base)).toBe('awaiting-acceptance');
    expect(fulfilmentStage({ ...base, acceptedAt: T })).toBe('to-prepare');
    expect(fulfilmentStage({ ...base, acceptedAt: T, readyAt: T })).toBe('ready');
    expect(fulfilmentStage({ ...base, readyAt: T, cancelledAt: T, refundedInFull: true })).toBe(
      'cancelled',
    );
    expect(fulfilmentStage({ ...base, readyAt: T, refundedInFull: true })).toBe('refunded');
    expect(fulfilmentStage({ ...base, fulfilment: 'shipped' })).toBe('shipped');
    expect(fulfilmentStage({ ...base, fulfilment: 'delivered', refundedInFull: true })).toBe(
      'delivered',
    );
  });

  it('is the rule the Shipments list uses, a refund read from its amounts', () => {
    const row = { ...base, total: money(1000n, 'AUD'), refunded: money(0n, 'AUD') };
    expect(shipmentStage(row)).toBe('awaiting-acceptance');
    expect(shipmentStage({ ...row, refunded: money(1000n, 'AUD') })).toBe('refunded');
    expect(shipmentStage({ ...row, refunded: money(400n, 'AUD') })).toBe('awaiting-acceptance');
    // Nothing to refund is not a full refund.
    expect(shipmentStage({ ...row, total: money(0n, 'AUD') })).toBe('awaiting-acceptance');
  });

  it('lists the three groups and eleven chips of the Orders list once each', () => {
    expect(ORDER_STAGE_GROUPS).toEqual(['needs-action', 'in-progress', 'closed']);
    expect(ORDER_STAGE_CHIPS).toHaveLength(11);
    expect(new Set(ORDER_STAGES).size).toBe(14);
  });
});
