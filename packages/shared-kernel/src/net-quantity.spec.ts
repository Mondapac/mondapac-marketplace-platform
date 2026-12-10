import {
  NET_QUANTITY_UNITS,
  isNetQuantityAmount,
  isNetQuantityUnit,
  netQuantityOf,
} from './net-quantity';

describe('net quantity vocabulary', () => {
  it('lists the five units', () => {
    expect(NET_QUANTITY_UNITS).toEqual(['g', 'kg', 'ml', 'l', 'each']);
  });

  it.each(['g', 'kg', 'ml', 'l', 'each'])('accepts the unit %s', (unit) => {
    expect(isNetQuantityUnit(unit)).toBe(true);
  });

  it.each(['L', 'G', 'lb', '', 'litre', 7, null])('refuses the unit %p', (unit) => {
    expect(isNetQuantityUnit(unit)).toBe(false);
  });

  it.each([
    [500, 'g'],
    [1.5, 'l'],
    [0.125, 'kg'],
    [1_000_000, 'ml'],
    [6, 'each'],
  ] as const)('accepts %p %s', (amount, unit) => {
    expect(isNetQuantityAmount(amount, unit)).toBe(true);
  });

  it.each([
    [0, 'g'],
    [-1, 'g'],
    [1_000_000.5, 'g'],
    [1.2345, 'kg'],
    [Number.NaN, 'g'],
    [Number.POSITIVE_INFINITY, 'g'],
    [1e-7, 'g'],
    [1.5, 'each'],
    ['500', 'g'],
  ] as const)('refuses %p %s', (amount, unit) => {
    expect(isNetQuantityAmount(amount, unit)).toBe(false);
  });

  it('reads a value of the closed shape and nothing else', () => {
    expect(netQuantityOf({ amount: 500, unit: 'g' })).toEqual({ amount: 500, unit: 'g' });
    expect(netQuantityOf({ amount: 500, unit: 'g', note: 'x' })).toBeNull();
    expect(netQuantityOf({ amount: 500 })).toBeNull();
    expect(netQuantityOf([500, 'g'])).toBeNull();
    expect(netQuantityOf(null)).toBeNull();
  });
});
