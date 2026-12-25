import { looksLikeOneOwner, type OwnerContact } from './owner-match';

const contact = (over: Partial<OwnerContact> = {}): OwnerContact => ({
  phone: '+61412345678',
  contactEmail: 'amina@example.com',
  address: { line1: '12 King St', suburb: 'Moorooka', postcode: '4105' },
  registeredAddress: null,
  ...over,
});
const other = (over: Partial<OwnerContact> = {}): OwnerContact => ({
  phone: '+61733334444',
  contactEmail: 'yusuf@example.com',
  address: { line1: '9 Queen Rd', suburb: 'Kuraby', postcode: '4112' },
  registeredAddress: null,
  ...over,
});

describe('looksLikeOneOwner', () => {
  it('sees two owners when nothing is shared', () => {
    expect(looksLikeOneOwner(contact(), other())).toBe(false);
    expect(looksLikeOneOwner(contact({ contactEmail: null }), other({ contactEmail: null }))).toBe(
      false,
    );
  });

  it('knows one phone, email or address in another spelling', () => {
    expect(looksLikeOneOwner(contact(), other({ phone: '0412345678' }))).toBe(true);
    expect(looksLikeOneOwner(contact(), other({ contactEmail: ' Amina@Example.com' }))).toBe(true);
    expect(looksLikeOneOwner(contact(), other({ contactEmail: 'amina+shop@example.com' }))).toBe(
      true,
    );
    for (const line1 of ['12, KING ST.', '12 King Street']) {
      const address = { postcode: '4105', line1, suburb: 'moorooka', line2: '' };
      expect(looksLikeOneOwner(contact(), other({ address }))).toBe(true);
    }
  });

  it('compares the registered address with the operating one too', () => {
    const { address } = contact();
    expect(looksLikeOneOwner(contact(), other({ registeredAddress: address }))).toBe(true);
    const unit = { ...address, line1: '2/12 King St' };
    expect(looksLikeOneOwner(contact(), other({ registeredAddress: unit }))).toBe(false);
  });

  it('does not take short or empty values for a match', () => {
    const empty = { phone: '1300', contactEmail: '', address: {}, registeredAddress: {} };
    expect(looksLikeOneOwner(contact(empty), other(empty))).toBe(false);
  });
});
