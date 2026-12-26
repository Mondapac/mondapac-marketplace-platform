import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { SellersFacade } from '../../sellers';
import { SellersSellerPayoutAccess } from './sellers-seller-payout-access';

const id = (last: string) => `01990000-0000-7000-8000-0000000000${last}` as Id<'Seller'>;
const [OPEN, CLOSED, SUSPENDED, UNKNOWN] = [id('b1'), id('b2'), id('b3'), id('b4')] as const;

const accessOf = (answer: unknown) =>
  new SellersSellerPayoutAccess({
    sellingEligibility: () => Promise.resolve(answer),
  } as unknown as SellersFacade);

describe('SellersSellerPayoutAccess.eligible', () => {
  it('pays a seller who is only closed for buying (ADR-0073 decision 3.2)', async () => {
    const access = accessOf({
      ok: true,
      value: new Map([
        [OPEN, { eligible: true, approved: true }],
        [CLOSED, { eligible: false, approved: true }],
        [SUSPENDED, { eligible: false, approved: false }],
      ]),
    });
    expect(await access.eligible({} as CallContext, [OPEN, CLOSED, SUSPENDED, UNKNOWN])).toEqual(
      new Map([
        [OPEN, true],
        [CLOSED, true],
        [SUSPENDED, false],
        [UNKNOWN, false],
      ]),
    );
  });

  it('answers unavailable when sellers refuses', async () => {
    const access = accessOf({ ok: false, error: { code: 'sellers.unavailable' } });
    expect(await access.eligible({} as CallContext, [OPEN])).toBe('unavailable');
  });
});
