import { feeRetrySeconds, orderFeeStateOf } from './fee-charge';

describe('fee charge rules', () => {
  it('waits a minute, then doubles, at most six hours', () => {
    expect([1, 2, 3, 4].map(feeRetrySeconds)).toEqual([60, 120, 240, 480]);
    expect(feeRetrySeconds(10)).toBe(21_600);
    expect(feeRetrySeconds(1_000)).toBe(21_600);
  });

  it.each([
    ['an order payments does not know', null, [], 'waiting'],
    ['a payment still to read', 'pending', [], 'waiting'],
    ['a payment that was read', 'read', [], 'read'],
    ['a payment given up', 'failed', [], 'unreadable'],
    ['a dispute whose fee is not queued', 'read', [null], 'waiting'],
    ['one dispute read, one waiting', 'read', ['read', 'pending'], 'waiting'],
    ['every dispute read', 'read', ['read', 'read'], 'read'],
    ['a dispute given up while the payment waits', 'pending', ['failed'], 'unreadable'],
  ] as const)('%s', (_name, payment, disputes, state) => {
    expect(orderFeeStateOf(payment, disputes)).toBe(state);
  });
});
