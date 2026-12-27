import { isLiveStripeKey } from './live-stripe-key';

describe('isLiveStripeKey', () => {
  it.each([
    ['sk_test_abcdefgh12345678', false],
    ['rk_test_abcdefgh12345678', false],
    [null, false],
    ['sk_live_abcdefgh12345678', true],
    ['rk_live_abcdefgh12345678', true],
    ['anything-else', true],
  ])('reads %s as live: %s', (key, live) => {
    expect(isLiveStripeKey(key)).toBe(live);
  });
});
