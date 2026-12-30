import { ok, type Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { LateBoundPurgedApplications } from '../src/modules/identity/infrastructure/sellers/late-bound-purged-applications';
import type { PurgeMarkOfSeller } from '../src/modules/sellers/application/use-cases/purge-mark-of-seller.use-case';
import { SellerPurgeMarkBindingModule } from '../src/modules/sellers/seller-purge-mark-binding.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { TEST_MARKETS } from './support/test-config';

// How the mark of a purged application (sellers) reaches identity. The use case tests fake identity's
// port, so the real binding is checked here.

const SELLER = '01990000-0000-7000-8000-000000000001' as Id<'Seller'>;

describe.each(TEST_MARKETS)('purge mark binding in market %s', (market) => {
  const context = testCallContext(
    testMarketContext(market, PLATFORM_TENANT_ID),
    'anonymous',
    'purge-mark',
  );

  it('throws until sellers binds it', async () => {
    await expect(new LateBoundPurgedApplications().wasPurged(context, SELLER)).rejects.toThrow(
      'not bound',
    );
  });

  it('answers what sellers says, for the seller asked about', async () => {
    const purged = new LateBoundPurgedApplications();
    const execute = jest.fn((_context: unknown, { sellerId }: { sellerId: Id<'Seller'> }) =>
      Promise.resolve(ok(sellerId === SELLER)),
    );
    const mark = { execute } as unknown as PurgeMarkOfSeller;
    new SellerPurgeMarkBindingModule(purged, mark).onModuleInit();
    expect(await purged.wasPurged(context, SELLER)).toBe(true);
    expect(await purged.wasPurged(context, SELLER.replace(/1$/, '2') as Id<'Seller'>)).toBe(false);
  });
});
