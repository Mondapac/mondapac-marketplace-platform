import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { AccountSourceRegistry } from '../../customers';
import {
  earliestOf,
  sameSource,
  type AccountSourceRecord,
  type SellerSourceRecord,
} from '../domain/source';
import type { EarlierSourceOwner, EarlierSources } from './ports/earlier-sources';
import type { SourceRepository } from './ports/source.repository';
import {
  claimOwnAccountSource,
  claimOwnSellerSource,
  MOVE_PAGE,
  moveEarlierSources,
  ownAccountSource,
  type SourceDependencies,
} from './source-flow';

// The one source of an account and of a shop (marketing plan PR 3.2; ADR-0065), the rules that need
// no database: who may claim, that a failure of an older owner refuses the claim, the earliest of
// the older rows, and the paging of their copy. The claims at the same moment are in
// test/db/marketing-account-sources.db-spec.ts.

const T0 = Temporal.Instant.from('2026-12-25T00:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const BUYER = id<'Account'>(1);
const FRIEND = { kind: 'FRIEND', accountId: id<'Account'>(2) } as const;
const SHOP = { kind: 'SELLER', sellerId: id<'Seller'>(3) } as const;

class MemorySources implements SourceRepository {
  readonly accounts = new Map<string, AccountSourceRecord>();
  readonly sellers = new Map<string, SellerSourceRecord>();
  readonly moves: number[] = [];
  findAccount(_market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(this.accounts.get(accountId) ?? null);
  }
  insertAccount(_market: MarketContext, record: AccountSourceRecord) {
    if (this.accounts.has(record.accountId)) return Promise.resolve(false);
    this.accounts.set(record.accountId, record);
    return Promise.resolve(true);
  }
  async moveAccounts(market: MarketContext, records: readonly AccountSourceRecord[]) {
    this.moves.push(records.length);
    let added = 0;
    for (const record of records) if (await this.insertAccount(market, record)) added += 1;
    return { added, corrected: 0 };
  }
  findSeller(_market: MarketContext, sellerId: Id<'Seller'>) {
    return Promise.resolve(this.sellers.get(sellerId) ?? null);
  }
  insertSeller(_market: MarketContext, record: SellerSourceRecord) {
    if (this.sellers.has(record.sellerId)) return Promise.resolve(false);
    this.sellers.set(record.sellerId, record);
    return Promise.resolve(true);
  }
}

class FakeEarlier implements EarlierSources {
  mine: readonly AccountSourceRecord[] = [];
  rows: Partial<Record<EarlierSourceOwner, readonly AccountSourceRecord[]>> = {};
  down: EarlierSourceOwner | null = null;
  own(): Promise<Result<readonly AccountSourceRecord[], 'unavailable'>> {
    return Promise.resolve(
      this.down === null ? ok(this.mine) : { ok: false, error: 'unavailable' },
    );
  }
  page(
    _context: CallContext,
    owner: EarlierSourceOwner,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<Result<readonly AccountSourceRecord[], 'unavailable'>> {
    if (this.down === owner) return Promise.resolve({ ok: false, error: 'unavailable' });
    const rows = this.rows[owner] ?? [];
    return Promise.resolve(
      ok(rows.filter((r) => after === null || r.accountId > after).slice(0, limit)),
    );
  }
}

describe.each(['AU', 'ZZ'] as const)('sources in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let sources: MemorySources;
  let earlier: FakeEarlier;
  let deps: SourceDependencies;
  const as = (population: 'customer' | 'seller' | 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: BUYER,
        sessionId: id<'Session'>(9),
        sellerId: population === 'seller' ? id<'Seller'>(5) : null,
      }),
      'sources-spec-0001',
    );
  /** The same call from a Login-as session. */
  const loginAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: id(7) } },
    }) as unknown as CallContext;
  const system = testCallContext(market, 'system', 'sources-spec-system');

  beforeEach(() => {
    sources = new MemorySources();
    earlier = new FakeEarlier();
    deps = { unitOfWork: new FakeUnitOfWork(), sources, earlier, clock: new FixedClock(T0) };
  });

  it('claims for the signed-in customer only, never for a login-as session or oneself', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await claimOwnAccountSource(deps, as('seller'), FRIEND)).toEqual(denied);
    expect(await claimOwnAccountSource(deps, as('admin'), FRIEND)).toEqual(denied);
    expect(await claimOwnAccountSource(deps, system, FRIEND)).toEqual(denied);
    expect(await claimOwnAccountSource(deps, loginAs(as('customer')), FRIEND)).toEqual(denied);
    expect(await claimOwnSellerSource(deps, loginAs(as('seller')), SHOP.sellerId)).toEqual(denied);
    expect(
      await claimOwnAccountSource(deps, as('customer'), { kind: 'FRIEND', accountId: BUYER }),
    ).toMatchObject({ error: { code: 'validation.failed' } });
    expect(
      await claimOwnAccountSource(deps, as('customer'), {
        kind: 'SELLER',
        sellerId: 'nope' as Id<'Seller'>,
      }),
    ).toMatchObject({ error: { code: 'validation.failed' } });
    expect(sources.accounts.size + sources.sellers.size).toBe(0);
  });

  it('refuses the claim while an older owner cannot be read', async () => {
    earlier.down = 'customers';
    const unavailable = { ok: false, error: { code: 'marketing.unavailable' } };
    expect(await claimOwnAccountSource(deps, as('customer'), FRIEND)).toEqual(unavailable);
    expect(await ownAccountSource(deps, as('customer'))).toEqual(unavailable);
    expect(sources.accounts.size).toBe(0);
    // A stored source needs no older owner.
    earlier.down = null;
    expect(await claimOwnAccountSource(deps, as('customer'), FRIEND)).toEqual(ok('held'));
    earlier.down = 'customers';
    expect(await claimOwnAccountSource(deps, as('customer'), SHOP)).toEqual(ok('taken'));
    expect(await ownAccountSource(deps, as('customer'))).toEqual(ok(FRIEND));
  });

  it('takes the earliest older row before the claim', async () => {
    earlier.mine = [
      { accountId: BUYER, source: FRIEND, claimedAt: T0.subtract({ hours: 1 }) },
      { accountId: BUYER, source: SHOP, claimedAt: T0.subtract({ hours: 2 }) },
    ];
    expect(await ownAccountSource(deps, as('customer'))).toEqual(ok(SHOP));
    expect(await claimOwnAccountSource(deps, as('customer'), FRIEND)).toEqual(ok('taken'));
    expect(sources.accounts.get(BUYER)).toMatchObject({
      source: SHOP,
      claimedAt: T0.subtract({ hours: 2 }),
    });
  });

  it('copies page after page of both owners, and stops on the first failure', async () => {
    earlier.rows = {
      customers: Array.from({ length: MOVE_PAGE + 1 }, (_, n) => ({
        accountId: id<'Account'>(0x1000 + n),
        source: SHOP,
        claimedAt: T0,
      })),
      promotions: [{ accountId: id<'Account'>(0x1000), source: FRIEND, claimedAt: T0 }],
    };
    expect(await moveEarlierSources(deps, system)).toEqual(
      ok({ read: MOVE_PAGE + 2, added: MOVE_PAGE + 1, corrected: 0 }),
    );
    expect(sources.moves).toEqual([MOVE_PAGE, 1, 1]);
    earlier.down = 'promotions';
    expect(await moveEarlierSources(deps, system)).toEqual({
      ok: false,
      error: { code: 'marketing.unavailable' },
    });
  });
});

describe('the rules of a source', () => {
  const at = (hours: number, source: AccountSourceRecord['source']): AccountSourceRecord => ({
    accountId: BUYER,
    source,
    claimedAt: T0.add({ hours }),
  });

  it('compares kind and id, and picks the earliest; a shop on the same instant', () => {
    expect(sameSource(FRIEND, { ...FRIEND })).toBe(true);
    expect(sameSource(FRIEND, SHOP)).toBe(false);
    expect(sameSource(FRIEND, { kind: 'FRIEND', accountId: id<'Account'>(4) })).toBe(false);
    expect(earliestOf([])).toBeNull();
    expect(earliestOf([at(2, SHOP), at(1, FRIEND)])?.source).toBe(FRIEND);
    expect(earliestOf([at(1, FRIEND), at(1, SHOP)])?.source).toBe(SHOP);
    expect(earliestOf([at(1, SHOP), at(1, FRIEND)])?.source).toBe(SHOP);
  });

  it('answers a failure while no owner is registered, or when it throws', async () => {
    const context = testCallContext(testMarketContext('AU', 'default'), 'system', 'registry-0001');
    const failure = { ok: false, error: { code: 'access.unavailable' } };
    const registry = new AccountSourceRegistry();
    expect(await registry.claimOwn(context, FRIEND)).toEqual(failure);
    const throwing = () => Promise.reject(new Error('down'));
    const owner = { ownSource: throwing, claimOwn: throwing, sourceOf: throwing };
    registry.register(owner);
    expect(await registry.ownSource(context)).toEqual(failure);
    expect(await registry.sourceOf(context, BUYER)).toEqual(failure);
    expect(() => registry.register(owner)).toThrow();
  });
});
