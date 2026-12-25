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
    ['a unit only one of them names', 'Unit 1, 14 Sample Street', null],
    ['a level on the second line', '14 Sample Street', 'Level 1'],
  ])('reads one address from %s', (_name, line1, line2) => {
    expect(address({ line1, line2 }, {})).toBe('same');
    expect(address({}, { line1, line2 })).toBe('same');
  });

  it.each([
    ['Apartment 2, 14 Sample Street', 'Unit 2, 14 Sample Street'],
    ['Flat 2/14 Sample St', 'Unit 2/14 Sample St'],
    ['Unit 1, 14 Sample', '14 Sample Street'],
    ['Unit 1, 14 Sample St', '14 Sample Street Rear'],
    ['U2 14 Sample St', 'Apt 2, 14 Sample Street'],
  ])('reads one home from "%s" and "%s"', (one, other) => {
    expect(address({ line1: one }, { line1: other })).toBe('same');
    expect(address({ line1: other }, { line1: one })).toBe('same');
  });

  it('still tells two homes apart by the number beside another unit word', () => {
    expect(address({ line1: 'Flat 2/14 Sample St' }, { line1: 'Unit 3/14 Sample St' })).toBe(
      'different',
    );
    // Nothing but unit words on one side: they are compared as written.
    expect(address({ line1: '14 Flat' }, { line1: '14 Sample Street' })).toBe('different');
  });

  it('tells two units of one building apart, and reads a unit written on either line', () => {
    expect(address({ line1: '2/14 Sample St' }, { line1: '3/14 Sample St' })).toBe('different');
    expect(address({ postcode: '94105' }, { postcode: '94105-1234' })).toBe('same');
    expect(address({ line1: '2/14 Sample Rd' }, { line1: '14 Sample Road', line2: 'Unit 2' })).toBe(
      'same',
    );
  });

  it.each([
    ['another number', { line1: '15 Sample Street' }],
    ['another street', { line1: '14 Other Street' }],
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
    expect(phone('+610400000001', '+61400000001')).toBe('same');
    expect(phone('001', '+61400000001')).toBe('unknown');
  });

  it('matches any of several contacts, and knows nothing without one', () => {
    const far = contact({ line1: '1 Elsewhere Lane', phone: '0400000009' });
    expect(matchContacts(contact(), [far, contact()])).toEqual({ address: 'same', phone: 'same' });
    expect(matchContacts(contact(), [far])).toEqual({ address: 'different', phone: 'different' });
    // One that could not be read: a match still counts, and no match proves nothing.
    expect(matchContacts(contact(), [null, contact()]).address).toBe('same');
    expect(matchContacts(contact(), [null, far]).address).toBe('unknown');
    const unknown = { address: 'unknown', phone: 'unknown' };
    expect(matchContacts(contact(), [])).toEqual(unknown);
    expect(matchContacts(null, [contact()])).toEqual(unknown);
  });
});
