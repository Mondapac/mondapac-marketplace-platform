import { FOOD_BARCODE_STATUS } from '../src/modules/catalog/presentation/food-barcode.controller';

describe('seller food barcode routes', () => {
  it('maps every refusal of the barcode lookup routes to its status', () => {
    expect(FOOD_BARCODE_STATUS).toEqual({
      'validation.failed': 400,
      'access.denied': 403,
      'access.acting-as-refused': 403,
      'food-barcode.not-found': 404,
      'food-barcode.off': 409,
      'food-barcode.limit-reached': 429,
      'request.throttled': 429,
      'access.unavailable': 503,
      'food-barcode.failed': 503,
    });
  });
});
