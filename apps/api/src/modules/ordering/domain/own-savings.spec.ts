import { savedOnDelivery, savedOnLine } from './own-savings';

describe('savedOnLine', () => {
  const line = { quantity: 3, discountMinor: 1000n, refundedUnits: 0 };

  it('is the whole discount while nothing came back, and nothing once all of it did', () => {
    expect(savedOnLine(line)).toBe(1000n);
    expect(savedOnLine({ ...line, refundedUnits: 3 })).toBe(0n);
    expect(savedOnLine({ ...line, refundedUnits: 4 })).toBe(0n);
  });

  it('counts the units kept, and never rounds what was saved up', () => {
    expect(savedOnLine({ ...line, refundedUnits: 1 })).toBe(666n);
    expect(savedOnLine({ ...line, refundedUnits: 2 })).toBe(333n);
  });
});

describe('savedOnDelivery', () => {
  const delivery = { discountMinor: 500n, paidMinor: 300n, refundedMinor: 0n };

  it('takes off the part of the delivery that was refunded, and never rounds it down', () => {
    expect(savedOnDelivery(delivery)).toBe(500n);
    expect(savedOnDelivery({ ...delivery, refundedMinor: 100n })).toBe(333n);
    expect(savedOnDelivery({ ...delivery, refundedMinor: 300n })).toBe(0n);
    expect(savedOnDelivery({ ...delivery, refundedMinor: 400n })).toBe(0n);
  });

  it('is the whole discount when the delivery was free', () => {
    expect(savedOnDelivery({ ...delivery, paidMinor: 0n })).toBe(500n);
  });
});
