import { isSellerPriceListRequest } from '../src/configure-app';

// Which requests get the larger raw body parser of the seller assistant's price list read (phase 1,
// PR 5): that one route, only as POST, only with a seller session cookie and a CSRF header.

const SELLER = { cookie: '__Host-session-seller-AU=abc123', 'x-csrf-token': 'token' };
const PATH = '/assistant/own/seller-assistant/price-lists';

describe('seller price list body route', () => {
  it('gives the larger body to the price list read of a seller session', () => {
    expect(isSellerPriceListRequest('POST', PATH, SELLER)).toBe(true);
    expect(isSellerPriceListRequest('POST', `${PATH}/`, SELLER)).toBe(true);
    expect(isSellerPriceListRequest('POST', `${PATH}?x=1`, SELLER)).toBe(true);
  });

  it('gives it to the picture and PDF read of phase 4 as well', () => {
    expect(
      isSellerPriceListRequest('POST', '/assistant/own/seller-assistant/price-files', SELLER),
    ).toBe(true);
  });

  it.each([
    ['no cookie and no header', {}],
    ['no CSRF header', { cookie: '__Host-session-seller-AU=abc123' }],
    ['an admin cookie', { cookie: '__Host-session-admin-AU=abc123', 'x-csrf-token': 'token' }],
    ['a customer cookie', { cookie: '__Host-session-customer-AU=abc', 'x-csrf-token': 'token' }],
  ])('keeps it from a request with %s', (_label, headers) => {
    expect(isSellerPriceListRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    ['PUT', PATH],
    [undefined, PATH],
    ['POST', undefined],
    ['POST', '/assistant/own/seller-assistant/messages'],
    ['POST', '/assistant/own/seller-assistant/price-lists/extra'],
    ['POST', '/assistant/own/seller-assistant/change-sets/x'],
  ])('does not give it to %s %s', (method, url) => {
    expect(isSellerPriceListRequest(method, url, SELLER)).toBe(false);
  });
});
