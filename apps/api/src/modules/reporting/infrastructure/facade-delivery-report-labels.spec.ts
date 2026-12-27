import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../test/support/test-config';
import type { OrderingReportingFacade } from '../../ordering';
import { FacadeDeliveryReportLabels } from './facade-delivery-report-labels';

const APPROVED = '01990000-0000-7000-8000-0000000000c1' as Id<'Seller'>;
const WAITING = '01990000-0000-7000-8000-0000000000c2' as Id<'Seller'>;

describe.each(TEST_MARKETS)('every store name, for a search, in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-0000000000b1' as Id<'Session'>,
      sellerId: null,
    }),
    'store-names-abcd',
  );
  let sellers: Record<
    'adminSellerNames' | 'sellerSummaries' | 'searchStoreNames' | 'approvedStoreNames',
    jest.Mock
  >;
  const names = () =>
    new FacadeDeliveryReportLabels(sellers, {} as OrderingReportingFacade).everyStoreName(admin, [
      APPROVED,
      WAITING,
    ]);

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    sellers = {
      approvedStoreNames: jest.fn().mockResolvedValue(ok(new Map([[APPROVED, 'Noor Meats']]))),
      adminSellerNames: jest
        .fn()
        .mockResolvedValue(ok([{ sellerId: WAITING, storeName: 'Name on the file' }])),
      sellerSummaries: jest.fn(),
      searchStoreNames: jest.fn(),
    };
  });
  afterEach(() => jest.restoreAllMocks());

  it('adds the name on the file of a store not approved yet, asking for that one alone', async () => {
    expect(await names()).toEqual(
      new Map([
        [APPROVED, 'Noor Meats'],
        [WAITING, 'Name on the file'],
      ]),
    );
    expect(sellers.adminSellerNames).toHaveBeenCalledWith(admin, [WAITING]);
  });

  it('is nothing at all when either read fails: a store would be missed', async () => {
    const down = err({ code: 'sellers.unavailable' });
    sellers.adminSellerNames.mockResolvedValue(down);
    expect(await names()).toBeNull();
    sellers.adminSellerNames.mockRejectedValue(new Error('down'));
    expect(await names()).toBeNull();
    sellers.approvedStoreNames.mockResolvedValue(down);
    expect(await names()).toBeNull();
  });
});
