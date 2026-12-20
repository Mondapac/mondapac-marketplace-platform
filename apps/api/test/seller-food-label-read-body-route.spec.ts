import { isSellerFoodLabelReadRequest, PRODUCT_IMAGE_BODY_LIMIT } from '../src/configure-app';
import { LABEL_PHOTO_MAX_BYTES } from '../src/modules/catalog/domain/food-label-read';
import { FOOD_LABEL_READ_STATUS } from '../src/modules/catalog/presentation/food-label-read.controller';

// Which requests get the photo body parser of the label photo reading (DA2 part 5): that one route,
// only as POST, only with a seller session cookie and a CSRF header.

const SELLER = { cookie: '__Host-session-seller-AU=abc123', 'x-csrf-token': 'token' };
const PATH = '/catalog/seller/food-facts/label-read';

describe('seller food label read body route', () => {
  it('gives the photo body to the label read of a seller session', () => {
    expect(isSellerFoodLabelReadRequest('POST', PATH, SELLER)).toBe(true);
    expect(isSellerFoodLabelReadRequest('POST', `${PATH}/`, SELLER)).toBe(true);
    expect(isSellerFoodLabelReadRequest('POST', `${PATH}?x=1`, SELLER)).toBe(true);
  });

  it.each([
    ['no cookie and no header', {}],
    ['no CSRF header', { cookie: '__Host-session-seller-AU=abc123' }],
    ['an admin cookie', { cookie: '__Host-session-admin-AU=abc123', 'x-csrf-token': 'token' }],
    ['a customer cookie', { cookie: '__Host-session-customer-AU=abc', 'x-csrf-token': 'token' }],
  ])('keeps it from a request with %s', (_label, headers) => {
    expect(isSellerFoodLabelReadRequest('POST', PATH, headers)).toBe(false);
  });

  it.each([
    ['GET', PATH],
    [undefined, PATH],
    ['POST', undefined],
    ['POST', `${PATH}/extra`],
    ['POST', '/catalog/seller/food-facts'],
  ])('does not give it to %s %s', (method, url) => {
    expect(isSellerFoodLabelReadRequest(method, url, SELLER)).toBe(false);
  });

  it('takes the largest photo the flow accepts within the photo body limit', () => {
    const largest = Math.ceil(LABEL_PHOTO_MAX_BYTES / 3) * 4 + '{"data":""}'.length;
    const limit = /^(\d+)kb$/.exec(PRODUCT_IMAGE_BODY_LIMIT);
    expect(limit).not.toBeNull();
    expect(largest).toBeLessThanOrEqual(Number(limit?.[1]) * 1024);
  });

  it('maps every refusal of the label read routes to its status', () => {
    expect(FOOD_LABEL_READ_STATUS).toEqual({
      'validation.failed': 400,
      'access.denied': 403,
      'access.acting-as-refused': 403,
      'food-label.read-off': 409,
      'food-label.paused': 409,
      'file.too-large': 413,
      'file.unsupported-type': 415,
      'file.too-many-pixels': 422,
      'file.too-small': 422,
      'file.unreadable': 422,
      'food-label.unreadable': 422,
      'food-label.nothing-read': 422,
      'food-label.limit-reached': 429,
      'request.throttled': 429,
      'file.busy': 503,
      'access.unavailable': 503,
      'food-label.failed': 503,
    });
  });
});
