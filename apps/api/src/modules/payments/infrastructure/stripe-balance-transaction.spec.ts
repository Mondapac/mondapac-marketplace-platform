import { Temporal } from '@mondapac/shared-kernel';
import { balanceTransactionFee } from './stripe-balance-transaction';

// The fee on a balance transaction, with the shape Stripe's test mode returned for an Australian
// account (F-1, 24 Dec 2026): 8.50 AUD charged, 59 cents taken, 5 of them GST.

const CREATED = 1_766_590_000;
const TXN = {
  id: 'txn_test_1',
  object: 'balance_transaction',
  type: 'charge',
  amount: 850,
  currency: 'aud',
  created: CREATED,
  fee: 59,
  fee_details: [
    { amount: 54, currency: 'aud', description: 'Stripe processing fees', type: 'stripe_fee' },
    { amount: 5, currency: 'aud', description: 'GST', type: 'tax' },
  ],
};

describe('balanceTransactionFee', () => {
  it('keeps the fee, the tax Stripe lists in it, the currency and the instant', () => {
    expect(balanceTransactionFee(TXN)).toEqual({
      ref: 'txn_test_1',
      amount: 59n,
      tax: 5n,
      currency: 'aud',
      createdAt: Temporal.Instant.fromEpochMilliseconds(CREATED * 1000),
    });
  });

  it('answers no tax, not zero, when Stripe lists none', () => {
    const jpy = {
      ...TXN,
      currency: 'jpy',
      fee: 36,
      fee_details: [{ amount: 36, currency: 'jpy', type: 'stripe_fee' }],
    };
    expect(balanceTransactionFee(jpy)).toMatchObject({ amount: 36n, tax: null, currency: 'jpy' });
  });

  it('answers a fee of zero as zero', () => {
    expect(balanceTransactionFee({ ...TXN, fee: 0, fee_details: [] })).toMatchObject({
      amount: 0n,
      tax: null,
    });
  });

  it.each<[string, unknown]>([
    ['a fee given back', { ...TXN, fee: -59 }],
    ['a fraction', { ...TXN, fee: 59.5 }],
    ['lines that do not add up', { ...TXN, fee: 60 }],
    ['no lines', { ...TXN, fee_details: null }],
    [
      'a line in another currency',
      { ...TXN, fee_details: [{ amount: 59, currency: 'usd', type: 'stripe_fee' }] },
    ],
    ['no instant', { ...TXN, created: undefined }],
    ['a malformed id', { ...TXN, id: 'ch_test_1' }],
    ['another object', { ...TXN, object: 'charge' }],
    ['an id only', 'txn_test_1'],
  ])('refuses %s', (_name, value) => {
    expect(balanceTransactionFee(value)).toBeNull();
  });
});
