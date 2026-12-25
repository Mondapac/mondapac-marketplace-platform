import { matchContacts } from './contact-match';
import type { ShipTo } from './order';

const contact = (fields: Partial<ShipTo> = {}): ShipTo => ({
  recipientFirstName: 'Sample',
  recipientLastName: 'Buyer',
  phone: '0400 000 001',
  line1: '14 Sample Street',
  line2: null,
  suburb: 'Sampleton',
  region: 'QLD',
  postcode: '4000',
  deliveryNotes: null,
  countryCode: 'AU',
  ...fields,
});

describe('matchContacts', () => {
  const address = (a: Partial<ShipTo>, b: Partial<ShipTo>) =>
    matchContacts(contact(a), [contact(b)]).address;

  it.each([
    ['the same text', '14 Sample Street', null],
    ['an abbreviation and other case', '14 SAMPLE st.', null],
    ['no street type', '14 Sample', null],
  ])('reads one address from %s', (_name, line1, line2) => {
    expect(address({ line1, line2 }, {})).toBe('same');
    expect(address({}, { line1, line2 })).toBe('same');
  });

  it('reads a unit written on either line', () => {
    expect(address({ line1: '2/14 Sample Rd' }, { line1: '14 Sample Road', line2: 'Unit 2' })).toBe(
      'same',
    );
  });

  it.each([
    ['another number', { line1: '15 Sample Street' }],
    ['another street', { line1: '14 Other Street' }],
    ['another unit', { line1: '3/14 Sample Street' }],
    ['another postcode', { postcode: '4001' }],
    ['another country', { countryCode: 'ZZ' }],
  ])('tells %s apart', (_name, other) => {
    expect(address({}, other)).toBe('different');
  });

  it('reads one number with and without its country code, and tells others apart', () => {
    const phone = (a: string, b: string) =>
      matchContacts(contact({ phone: a }), [contact({ phone: b })]).phone;
    expect(phone('0400 000 001', '+61400000001')).toBe('same');
    expect(phone('0400000001', '0400000002')).toBe('different');
    expect(phone('001', '+61400000001')).toBe('different');
  });

  it('matches any of several contacts, and knows nothing without one', () => {
    const far = contact({ line1: '1 Elsewhere Lane', phone: '0400000009' });
    expect(matchContacts(contact(), [far, contact()])).toEqual({ address: 'same', phone: 'same' });
    expect(matchContacts(contact(), [far])).toEqual({ address: 'different', phone: 'different' });
    const unknown = { address: 'unknown', phone: 'unknown' };
    expect(matchContacts(contact(), [])).toEqual(unknown);
    expect(matchContacts(null, [contact()])).toEqual(unknown);
  });
});
