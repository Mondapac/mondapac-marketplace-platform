import { describe, expect, it } from 'vitest';
import { NO_VARIANT_FIELDS } from './draft-content.ts';
import { netQuantityProblem, netQuantityValue, problemsOf } from './variant-fields.ts';

describe('net quantity checks (core group phase 2)', () => {
  it('accepts both empty, an amount with up to three places, and whole items for each', () => {
    expect(netQuantityProblem('', '')).toBeNull();
    expect(netQuantityProblem('500', 'g')).toBeNull();
    expect(netQuantityProblem(' 1.125 ', 'kg')).toBeNull();
    expect(netQuantityProblem('1000000', 'ml')).toBeNull();
    expect(netQuantityProblem('6', 'each')).toBeNull();
  });

  it('asks for the other half when only the amount or only the unit is given', () => {
    expect(netQuantityProblem('500', '')).toBe('required');
    expect(netQuantityProblem('', 'g')).toBe('required');
  });

  it.each([
    ['0', 'g'],
    ['1.2345', 'kg'],
    ['1000001', 'g'],
    ['1.5', 'each'],
    ['1,5', 'kg'],
    ['-2', 'g'],
    ['500', 'lb'],
  ])('refuses %s %s', (amount, unit) => {
    expect(netQuantityProblem(amount, unit)).toBe('invalid');
  });

  it('gives the draft value only when the field is filled and valid', () => {
    expect(netQuantityValue('1.5', 'l')).toEqual({ amount: 1.5, unit: 'l' });
    expect(netQuantityValue('', '')).toBeNull();
    expect(netQuantityValue('0', 'g')).toBeNull();
  });

  it('names the problem of a variant row', () => {
    expect(problemsOf({ ...NO_VARIANT_FIELDS, netAmount: '2', netUnit: '' }, [])).toEqual({
      netQuantity: 'required',
    });
  });
});
