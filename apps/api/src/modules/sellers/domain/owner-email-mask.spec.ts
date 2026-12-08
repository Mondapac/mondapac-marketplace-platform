import { maskOwnerEmail } from './owner-email-mask';

describe('maskOwnerEmail', () => {
  it('keeps the first character of the local part and the domain and the top-level domain', () => {
    expect(maskOwnerEmail('sara@gmail.com')).toBe('s***@g***.com');
    expect(maskOwnerEmail('Ib.Osman@Example.Test')).toBe('i***@e***.test');
  });

  it('never shows a character outside a-z and 0-9', () => {
    expect(maskOwnerEmail('_x@ünï.com')).toBe('****@****.com');
  });

  it('masks everything for a value that is not an address', () => {
    expect(maskOwnerEmail('nobody')).toBe('***');
    expect(maskOwnerEmail('@x.com')).toBe('***');
  });
});
