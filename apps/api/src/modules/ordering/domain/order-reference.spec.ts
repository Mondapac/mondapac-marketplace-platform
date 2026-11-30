import {
  formatOrderReference,
  formatSellerOrderReference,
  isOrderReferenceCode,
  newOrderReference,
  ORDER_REFERENCE_ALPHABET,
  parseOrderReference,
  parseOrderReferenceMatch,
  type OrderReferenceCode,
} from './order-reference';

const CODE = '7K3D9QXA' as OrderReferenceCode;

describe('order reference', () => {
  it('draws 8 characters of the alphabet, one random draw each', () => {
    const asked: number[] = [];
    const code = newOrderReference((max) => {
      asked.push(max);
      return asked.length - 1;
    });
    expect(asked).toEqual(Array(8).fill(32));
    expect(code).toBe('01234567');
    expect(newOrderReference(() => 31)).toBe('ZZZZZZZZ');
    expect(isOrderReferenceCode(code)).toBe(true);
  });

  it('uses Crockford base 32: no I, L, O or U', () => {
    expect(ORDER_REFERENCE_ALPHABET).toHaveLength(32);
    expect(new Set(ORDER_REFERENCE_ALPHABET).size).toBe(32);
    expect(ORDER_REFERENCE_ALPHABET).not.toMatch(/[ILOU]/);
  });

  it('refuses a random source that answers outside the alphabet', () => {
    expect(() => newOrderReference(() => 32)).toThrow(RangeError);
    expect(() => newOrderReference(() => -1)).toThrow(RangeError);
    expect(() => newOrderReference(() => 1.5)).toThrow(RangeError);
  });

  it('formats the order and its seller parts', () => {
    expect(formatOrderReference(CODE)).toBe('MP-7K3D-9QXA');
    expect(formatSellerOrderReference(CODE, 2)).toBe('MP-7K3D-9QXA-2');
    expect(() => formatSellerOrderReference(CODE, 0)).toThrow(RangeError);
  });

  it('checks a stored code', () => {
    expect(isOrderReferenceCode('7K3D9QXA')).toBe(true);
    for (const bad of ['7k3d9qxa', '7K3D9QX', '7K3D9QXAB', '7K3D9QXO', 'MP-7K3D-9QXA', 7]) {
      expect(isOrderReferenceCode(bad)).toBe(false);
    }
  });

  it('reads a reference as people type it', () => {
    for (const typed of [
      'MP-7K3D-9QXA',
      'mp-7k3d-9qxa',
      ' 7K3D9QXA ',
      'MP 7K3D 9QXA',
      'mp7k3d9qxa',
    ]) {
      expect(parseOrderReference(typed)).toEqual({ code: CODE, position: null });
    }
    expect(parseOrderReference('MP-7K3D-9QXA-2')).toEqual({ code: CODE, position: 2 });
    expect(parseOrderReference('7k3d9qxa 12')).toEqual({ code: CODE, position: 12 });
    // Letters read as digits: O as 0, I and L as 1.
    expect(parseOrderReference('MP-0K1D-9QXA')?.code).toBe('0K1D9QXA');
    expect(parseOrderReference('MP-OKID-9QXA')?.code).toBe('0K1D9QXA');
    expect(parseOrderReference('MP-OKLD-9QXA')?.code).toBe('0K1D9QXA');
    // A code that starts with the letters M and P is still read without a prefix.
    expect(parseOrderReference('MPAB1234')?.code).toBe('MPAB1234');
  });

  it('reads nothing else as a reference', () => {
    for (const typed of [
      '',
      'MP-7K3D',
      'MP-7K3D-9QXA-0',
      'MP-7K3D-9QXA-1000',
      'MP-7K3D-9QXU',
      'Amina',
      'x'.repeat(41),
      null,
      12345678,
    ]) {
      expect(parseOrderReference(typed)).toBeNull();
    }
  });

  it('tells an id from a reference in a search box', () => {
    const id = '01990000-0000-7000-8000-0000000000d1';
    expect(parseOrderReferenceMatch(` ${id.toUpperCase()} `)).toEqual({ kind: 'id', id });
    expect(parseOrderReferenceMatch('MP-7K3D-9QXA-1')).toEqual({
      kind: 'reference',
      code: CODE,
      position: 1,
    });
    expect(parseOrderReferenceMatch('a customer name')).toBeNull();
    expect(parseOrderReferenceMatch(undefined)).toBeNull();
  });
});
