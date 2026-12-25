import { savedOnLine } from './own-savings';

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
