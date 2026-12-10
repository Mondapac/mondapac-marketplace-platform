import { netQuantityOfCell } from './net-quantity';

describe('netQuantityOfCell', () => {
  it.each([
    ['500 g', { amount: 500, unit: 'g' }],
    ['500g', { amount: 500, unit: 'g' }],
    ['1.5 L', { amount: 1.5, unit: 'l' }],
    ['1.5 litres', { amount: 1.5, unit: 'l' }],
    ['0.25kg', { amount: 0.25, unit: 'kg' }],
    ['750 ML', { amount: 750, unit: 'ml' }],
    ['6 each', { amount: 6, unit: 'each' }],
    ['12 ea', { amount: 12, unit: 'each' }],
    ['  2 Kilograms ', { amount: 2, unit: 'kg' }],
  ])('reads %p', (cell, expected) => {
    expect(netQuantityOfCell(cell)).toEqual(expected);
  });

  it.each([
    '',
    '500',
    'g',
    '500 lb',
    '0 g',
    '1.2345 kg',
    '1.5 each',
    '2000000 g',
    '-1 g',
    '1,5 kg',
    'five g',
  ])('refuses %p', (cell) => {
    expect(netQuantityOfCell(cell)).toBeNull();
  });
});
