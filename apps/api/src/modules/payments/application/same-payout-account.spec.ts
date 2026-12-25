import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ConnectFailure } from './ports/connect-gateway';
import type { ConnectedAccountStore } from './ports/connected-account-store';
import { SamePayoutAccount } from './use-cases/same-payout-account.use-case';

// Whether two shops are paid into one bank account (marketing plan PR 3.5, R16).

const id = (n: number): Id<'Seller'> => {
  const parsed = parseId<'Seller'>(`01990000-0000-7000-8000-${n.toString().padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const gate = createUseCaseGate(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
  { check: () => Promise.resolve({ allowed: true }) },
);
const [A, B, NONE] = [id(1), id(2), id(3)];

describe.each(['AU', 'ZZ'] as const)('same payout account in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system', 'same-account-0001');
  const unitOfWork = new FakeUnitOfWork();
  let shown: Record<string, Result<readonly string[] | null, ConnectFailure>>;
  let asked: string[];
  const useCase = new SamePayoutAccount(gate, {
    unitOfWork,
    accounts: {
      recordsOf: () =>
        Promise.resolve(
          new Map([
            [A, { accountRef: 'acct_a' }],
            [B, { accountRef: 'acct_b' }],
          ]),
        ),
    } as unknown as ConnectedAccountStore,
    fingerprints: {
      fingerprintsOf: (ref) => {
        expect(unitOfWork.open).toBe(0);
        asked.push(ref);
        return Promise.resolve(shown[ref]!);
      },
    },
  });
  const compare = (first: Id<'Seller'>, second: Id<'Seller'>) =>
    useCase.execute(system, { first, second });
  beforeEach(() => {
    asked = [];
    shown = { acct_a: ok(['one', 'two']), acct_b: ok(['three']) };
  });

  it('finds one shared account among several, and tells different ones apart', async () => {
    expect(await compare(A, B)).toEqual(ok('different'));
    shown.acct_b = ok(['three', 'two']);
    expect(await compare(A, B)).toEqual(ok('same'));
    expect(asked).toEqual(['acct_a', 'acct_b', 'acct_a', 'acct_b']);
    expect(await compare(A, A)).toEqual(ok('same'));
  });

  it('is never "different" when something is not shown', async () => {
    expect(await compare(A, NONE)).toEqual(ok('unknown'));
    shown.acct_b = ok(null);
    expect(await compare(A, B)).toEqual(ok('unknown'));
    shown.acct_b = err({ code: 'payment.provider-rejected' } as ConnectFailure);
    expect(await compare(A, B)).toEqual(ok('unknown'));
    shown.acct_b = err({ code: 'payment.provider-unavailable' } as ConnectFailure);
    expect(await compare(A, B)).toEqual(err({ code: 'payments.unavailable' }));
  });

  it('answers the system actor only, and no malformed id', async () => {
    const seller = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: A as unknown as Id<'Account'>,
        sessionId: B as unknown as Id<'Session'>,
        sellerId: A,
      }),
      'same-account-0002',
    );
    expect((await useCase.execute(seller, { first: A, second: B })).ok).toBe(false);
    expect(await compare('x' as Id<'Seller'>, B)).toEqual(err({ code: 'validation.failed' }));
    expect(asked).toEqual([]);
  });
});
