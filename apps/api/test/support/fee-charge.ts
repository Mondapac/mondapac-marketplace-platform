import { randomUUID } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { FeeCharge } from '../../src/modules/reporting/domain/order-net-revenue';

/** A new Stripe fee as payments reports it, for a test that only cares about its amount. */
export const feeChargeOf = (
  amount: bigint,
  currency: string,
  over: Partial<FeeCharge> = {},
): FeeCharge => ({
  feeChargeId: randomUUID() as FeeCharge['feeChargeId'],
  kind: 'payment-processing',
  amount,
  tax: null,
  currency,
  chargedAt: Temporal.Instant.from('2032-05-01T00:00:00Z'),
  ...over,
});
