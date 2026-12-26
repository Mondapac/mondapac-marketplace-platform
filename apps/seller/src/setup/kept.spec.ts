import { describe, expect, it } from 'vitest';
import { sameAddress, sameNumber, samePhone, sameText } from './kept.ts';

describe('what the file kept of a typed value', () => {
  it('reads texts as the server tidies them', () => {
    expect(sameText('  Café  Noor ', 'Café Noor')).toBe(true);
    // Typed as letter and accent apart, kept as one character.
    expect(sameText('Cafe\u0301', 'Caf\u00e9')).toBe(true);
    expect(sameText('', null)).toBe(true);
    expect(sameText('Noor', 'Noora')).toBe(false);
    expect(sameText('Noor', null)).toBe(false);
  });

  it('reads numbers without what stands between the digits', () => {
    for (const typed of ['51 824 753 556', '51.824.753.556', '51-824-753-556', '５１824753556']) {
      expect(sameNumber(typed, '51824753556')).toBe(true);
    }
    expect(sameNumber('51 824 753 557', '51824753556')).toBe(false);
    expect(sameNumber('', null)).toBe(true);
    expect(samePhone('+61 (7) 3000-0000', '+61730000000')).toBe(true);
    expect(samePhone('0400 000 001', '0400000000')).toBe(false);
  });

  it('reads an address by its fields', () => {
    expect(sameAddress({ line1: '1 Queen St ', line2: '' }, { line1: '1 Queen St' })).toBe(true);
    expect(sameAddress({}, null)).toBe(true);
    expect(sameAddress({ line1: '1 Queen St' }, { line1: '1 Queen St', line2: 'Unit 2' })).toBe(
      false,
    );
    expect(sameAddress({ line1: '1 Queen St' }, null)).toBe(false);
  });
});
