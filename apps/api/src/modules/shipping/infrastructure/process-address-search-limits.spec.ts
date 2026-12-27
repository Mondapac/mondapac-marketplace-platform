import { Logger } from '@nestjs/common';
import { ADDRESS_SEARCH_CAPS, ProcessAddressSearchLimits } from './process-address-search-limits';

describe('ProcessAddressSearchLimits', () => {
  let now: number;
  let warned: jest.SpyInstance;
  const spend = (limits: ProcessAddressSearchLimits, who: string, times: number) =>
    Array.from({ length: times }, () => limits.take('seller-keep', who)).filter((r) => r === null)
      .length;
  beforeEach(() => {
    now = 0;
    warned = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
  });
  afterEach(() => warned.mockRestore());

  it('counts each account by the minute and the day, and each ask apart', () => {
    const limits = new ProcessAddressSearchLimits(() => now);
    expect(spend(limits, 'a', 7)).toBe(5);
    expect(limits.take('seller-keep', 'a')).toBe(60);
    expect(limits.take('seller-search', 'a')).toBeNull();
    expect(limits.take('buyer-keep', 'a')).toBeNull();
    let day = 5;
    while (day < 40) {
      now += 60_000;
      day += spend(limits, 'a', 5);
    }
    now += 60_000;
    expect(limits.take('seller-keep', 'a')).toBe(3600);
    expect(limits.take('seller-keep', 'b')).toBeNull();
  });

  it('stops everybody once the shared minute is spent, and says so once', () => {
    const limits = new ProcessAddressSearchLimits(() => now);
    const { all, each } = ADDRESS_SEARCH_CAPS['seller-keep'][0]!;
    // What one account may no longer ask does not use up what everybody shares.
    spend(limits, 'greedy', all * 2);
    let sent = each;
    for (let n = 0; sent < all; n += 1) sent += spend(limits, `account-${n}`, each);
    expect(limits.take('seller-keep', 'late')).toBe(60);
    expect(limits.take('seller-keep', 'later')).toBe(60);
    expect(warned).toHaveBeenCalledTimes(1);
    now = 60_000;
    expect(limits.take('seller-keep', 'late')).toBeNull();
  });
});
