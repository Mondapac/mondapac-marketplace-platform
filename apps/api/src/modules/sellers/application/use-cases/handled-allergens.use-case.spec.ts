import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { InMemoryStoreProfiles } from '../testing/in-memory-store-profiles';
import { handledAllergensFor } from './handled-allergens.use-case';

// The query behind SellersFacade.handledAllergensOf (diet and allergen plan, decision P2), on
// both Market fixtures: approved sellers only, the id limit, and a read error that never reads
// as "nothing handled". PostgreSQL: test/db/sellers-handled-allergens.db-spec.ts.

const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
const seller = (n: number) =>
  `0199aaaa-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Seller'>;

describe.each(['AU', 'ZZ'])('handled allergens of sellers in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(market, 'system', 'handled-allergens-0001');

  it('answers approved sellers only; an unknown or unapproved seller is absent', async () => {
    const profiles = new InMemoryStoreProfiles();
    profiles.put(market, seller(1), { handledAllergens: ['milk', 'sesame'] });
    profiles.put(market, seller(2), { approved: false, handledAllergens: ['egg'] });

    const result = await handledAllergensFor({ unitOfWork, storeProfiles: profiles }, context, [
      seller(1),
      seller(2),
      seller(3),
    ]);

    expect(result.ok && [...result.value.entries()]).toEqual([[seller(1), ['milk', 'sesame']]]);
  });

  it('refuses more than 100 ids or a malformed id, and reads nothing for none', async () => {
    const profiles = new InMemoryStoreProfiles();
    const deps = { unitOfWork, storeProfiles: profiles };
    const many = Array.from({ length: 101 }, (_, n) => seller(n + 1));

    expect(await handledAllergensFor(deps, context, many)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'length' }] },
    });
    expect(await handledAllergensFor(deps, context, ['not-an-id'])).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'sellerIds', code: 'format' }] },
    });
    expect(await handledAllergensFor(deps, context, [])).toEqual({ ok: true, value: new Map() });
  });

  it('answers a read error as sellers.unavailable, never as an empty list', async () => {
    const profiles = new InMemoryStoreProfiles();
    profiles.approvedHandledAllergens = () => Promise.reject(new Error('down'));

    const result = await handledAllergensFor({ unitOfWork, storeProfiles: profiles }, context, [
      seller(1),
    ]);

    expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
  });
});
