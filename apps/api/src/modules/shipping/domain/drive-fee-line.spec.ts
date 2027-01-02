import { money, Temporal } from '@mondapac/shared-kernel';
import { parseDriveFeeLine, parseDriveWebhook } from './drive-webhook-event';

// Drive's fee line, as the webhook `delivery.fee-line-recorded` and `GET /billing/fee-lines` tell it
// (Drive's docs/delivery/carrier-api.md): signed minor units as text, the tax inside the amount.

const NOW = Temporal.Instant.from('2026-10-24T10:00:00Z');
const LINE = '01990000-0000-7000-8000-0000000000f1';
const DELIVERY = '01990000-0000-7000-8000-0000000000d1';
const ORDER = '01990000-0000-7000-8000-00000000005a';
const line = (over: Record<string, unknown> = {}) => ({
  id: LINE,
  kind: 'delivery-fee',
  amount: '1250',
  tax: '114',
  currency: 'AUD',
  occurredAt: '2026-10-24T09:58:00Z',
  recordedAt: '2026-10-24T09:59:00Z',
  capped: false,
  deliveryId: DELIVERY,
  externalReference: ORDER,
  ...over,
});
const webhook = (data: Record<string, unknown>) =>
  parseDriveWebhook(
    new TextEncoder().encode(
      JSON.stringify({
        id: '01990000-0000-7000-8000-0000000000e1',
        type: 'delivery.fee-line-recorded',
        occurredAt: NOW.toString(),
        marketId: 'AU',
        data: { deliveryId: DELIVERY, externalReference: ORDER, ...data },
      }),
    ),
    NOW,
  );

describe("Drive's fee line", () => {
  it('is read with its money, its tax and its times', () => {
    expect(parseDriveFeeLine(line(), NOW)).toEqual({
      externalRef: LINE,
      kind: 'delivery-fee',
      amount: money(1250n, 'AUD'),
      tax: money(114n, 'AUD'),
      capped: false,
      occurredAt: Temporal.Instant.from('2026-10-24T09:58:00Z'),
      recordedAt: Temporal.Instant.from('2026-10-24T09:59:00Z'),
      deliveryId: DELIVERY,
      externalReference: ORDER,
    });
  });

  it('is below zero for a credit only, with the tax inside it', () => {
    const credit = { kind: 'credit', amount: '-500', tax: '-45', capped: true };
    expect(parseDriveFeeLine(line(credit), NOW)).toMatchObject({
      amount: money(-500n, 'AUD'),
      capped: true,
    });
    for (const over of [
      { ...credit, amount: '500', tax: '45' },
      { ...credit, tax: '-501' },
      { ...credit, tax: '45' },
      { amount: '-1250', tax: '-114' },
      { tax: '1251' },
      { tax: '-1' },
    ]) {
      expect(parseDriveFeeLine(line(over), NOW)).toBeNull();
    }
  });

  it.each([
    [{ amount: 1250 }],
    [{ amount: '12.50' }],
    [{ amount: '-0' }],
    [{ amount: '01' }],
    [{ amount: '12345678901234567' }],
    [{ currency: 'aud' }],
    [{ id: 'abc' }],
    [{ kind: 'Delivery Fee' }],
    [{ recordedAt: 'yesterday' }],
    [{ recordedAt: '2030-10-24T09:59:00Z' }],
    [{ deliveryId: '../x' }],
    [{ externalReference: null }],
  ])('is refused malformed: %j', (over) => {
    expect(parseDriveFeeLine(line(over), NOW)).toBeNull();
  });

  it('of a later kind is told apart from a malformed one', () => {
    expect(parseDriveFeeLine(line({ kind: 'toll-fee' }), NOW)).toBe('unknown-kind');
    expect(webhook({ feeLine: line({ kind: 'toll-fee' }) })).toEqual({
      kind: 'unknown-charge',
      deliveryId: DELIVERY,
    });
  });

  it('arrives by webhook with the total after it; a total that cannot be read is left out', () => {
    const total = { amount: '1250', tax: '114', currency: 'AUD', lines: 1 };
    expect(webhook({ feeLine: line(), deliveryTotal: total })).toMatchObject({
      kind: 'charged',
      event: {
        deliveryId: DELIVERY,
        charge: { externalRef: LINE },
        total: { minor: 1250n, lines: 1 },
      },
    });
    for (const deliveryTotal of [null, { ...total, currency: 'JPY' }, { ...total, amount: 1 }]) {
      expect(webhook({ feeLine: line(), deliveryTotal })).toMatchObject({
        kind: 'charged',
        event: { total: null },
      });
    }
    expect(webhook({ feeLine: line({ amount: 'x' }) })).toEqual({ kind: 'invalid' });
    expect(webhook({})).toEqual({ kind: 'invalid' });
  });
});
