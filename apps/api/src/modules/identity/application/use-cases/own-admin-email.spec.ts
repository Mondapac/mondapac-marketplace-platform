import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { IdentityFakes } from '../../../../../test/support/identity-fakes';
import { openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { AccountState } from '../../domain/account';
import { OwnAdminEmail } from './own-admin-email.use-case';

// `ownAdminEmail` (marketing PR 5.3): where the sample of a campaign email goes.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const NOW = Temporal.Instant.from('2026-12-25T00:00:00Z');

describe.each(TEST_MARKETS)('identity.own-admin-email in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const fakes = new IdentityFakes();
  const query = new OwnAdminEmail(openGate(), {
    unitOfWork: new FakeUnitOfWork(),
    accounts: fakes.accountRepository,
  });
  const account = (population: 'admin' | 'seller' | 'customer'): AccountState => ({
    id: id<'Account'>(0xa9),
    marketId: market.marketId,
    population,
    email: { typed: 'Admin@Example.com', normalized: 'admin@example.com' },
    displayName: 'admin',
    status: 'active',
    emailVerifiedAt: NOW,
    existingAccountNoticeAt: null,
    signedUpAt: NOW,
    createdAt: NOW,
    version: 1,
    credential: undefined as never,
  });
  const ask = (population: 'admin' | 'seller' | 'customer' = 'admin') =>
    query.execute(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: id<'Account'>(0xa9),
          sessionId: id<'Session'>(0x100),
          sellerId: population === 'seller' ? id<'Seller'>(0x200) : null,
        }),
      ),
      {},
    );
  beforeEach(() => fakes.reset());

  it('answers the calling admin’s own confirmed address', async () => {
    fakes.seedAccount(account('admin'));
    expect(await ask()).toEqual({ ok: true, value: 'Admin@Example.com' });
  });

  it('answers null for one that is disabled, not confirmed or gone', async () => {
    expect(await ask()).toEqual({ ok: true, value: null });
    for (const change of [{ status: 'disabled' as const }, { emailVerifiedAt: null }]) {
      fakes.seedAccount({ ...account('admin'), ...change });
      expect(await ask()).toEqual({ ok: true, value: null });
    }
  });

  it.each(['seller', 'customer'] as const)('refuses a %s', async (population) => {
    fakes.seedAccount(account(population));
    expect(await ask(population)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });
});
