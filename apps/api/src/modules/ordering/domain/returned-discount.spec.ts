import { returnedDiscountOf, type DiscountedLine, type ReturnedUnits } from './returned-discount';

const line = (id: string, quantity: number, seller: bigint, platform = 0n): DiscountedLine => ({
  id,
  quantity,
  sellerShare: seller,
  platformShare: platform,
});
const back = (
  orderLineId: string,
  quantity: number,
  lossBearer: ReturnedUnits['lossBearer'] = 'seller',
): ReturnedUnits => ({ orderLineId, quantity, lossBearer });

describe('returnedDiscountOf', () => {
  it('gives nothing back without a refund', () => {
    expect(returnedDiscountOf([line('a', 2, 300n, 100n)], [])).toEqual({
      sellerShare: 0n,
      platformShare: 0n,
    });
  });

  it('gives each payer its part of the returned units back', () => {
    const lines = [line('a', 4, 400n, 200n), line('b', 1, 90n)];
    expect(returnedDiscountOf(lines, [back('a', 1), back('b', 1)])).toEqual({
      sellerShare: 190n,
      platformShare: 50n,
    });
  });

  it('leaves the discount a cost when the platform bore the refund', () => {
    expect(returnedDiscountOf([line('a', 2, 300n, 100n)], [back('a', 2, 'platform')])).toEqual({
      sellerShare: 0n,
      platformShare: 0n,
    });
  });

  it('rounds once over several refunds of a line, so a line returned whole gives all back', () => {
    const lines = [line('a', 3, 100n)];
    expect(returnedDiscountOf(lines, [back('a', 1)]).sellerShare).toBe(33n);
    expect(returnedDiscountOf(lines, [back('a', 1), back('a', 1)]).sellerShare).toBe(66n);
    expect(returnedDiscountOf(lines, [back('a', 1), back('a', 2)]).sellerShare).toBe(100n);
  });

  it('never gives back more than the discount', () => {
    expect(returnedDiscountOf([line('a', 1, 100n)], [back('a', 1), back('a', 1)])).toEqual({
      sellerShare: 100n,
      platformShare: 0n,
    });
  });
});
