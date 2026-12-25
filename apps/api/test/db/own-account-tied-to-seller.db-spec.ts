import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { AccountRepository } from '../../src/modules/identity/application/ports/account.repository';
import { CustomerOwnSellers } from '../../src/modules/identity/application/use-cases/customer-own-sellers.use-case';
import { OwnAccountTiedToSeller } from '../../src/modules/identity/application/use-cases/own-account-tied-to-seller.use-case';
import { PrismaAccountRepository } from '../../src/modules/identity/infrastructure/prisma-account.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { expectSystemOnly, openGate } from '../support/system-only-denial';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// `identity.own-account-tied-to-seller` on PostgreSQL, in both Market fixtures: whether the signed-in
// customer's address is that of a member of a seller's team. Reviews ask for active members;
// checkout asks for members of any state, and gives no promo credit in such a shop (rule R7).

const NOW = Temporal.Instant.from('2026-12-25T03:00:00Z');

describe.each(TEST_MARKETS)('own account tied to a seller in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  let owner: Client;
  let query: OwnAccountTiedToSeller;

  beforeAll(async () => {
    db = createPersistence();
    query = new OwnAccountTiedToSeller(openGate(), {
      unitOfWork: db.unitOfWork,
      accounts: new PrismaAccountRepository(db.service, {} as never), // reads no subject key
    });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await db.close();
    await owner.end();
  });

  const account = async (target: MarketContext, population: string, email: string) => {
    const id = ids.next<'Account'>();
    await owner.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $4, 'Person', 'active', now(), 1, now())`,
      [id, target.marketId, population, email],
    );
    return id;
  };
  const shop = async (target: MarketContext) => {
    const id = ids.next<'Seller'>();
    await owner.query(
      `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
         state_changed_at, reapply_count, registered_at, version, created_at)
       VALUES ($1, $2, 'default', 'self', 'approved', now(), 0, now(), 1, now())`,
      [id, target.marketId],
    );
    return id;
  };
  const join = (
    target: MarketContext,
    accountId: Id<'Account'>,
    sellerId: Id<'Seller'>,
    state: 'active' | 'removed',
  ) =>
    owner.query(
      `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
         state, removed_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $5, CASE WHEN $5 = 'removed' THEN now() END, 1, now())`,
      [ids.next(), target.marketId, accountId, sellerId, state],
    );
  const as = (
    target: MarketContext,
    accountId: Id<'Account'>,
    population: 'customer' | 'seller' = 'customer',
  ): CallContext =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId,
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? ids.next<'Seller'>() : null,
      }),
      'tied-to-seller-0001',
    );
  const address = (name: string) => `${name}-${ids.next()}@shop.example`;

  it('ties the address of a member to that shop only; a removed member only when asked', async () => {
    const [theirs, elsewhere] = [await shop(market), await shop(market)];
    const [activeAt, removedAt] = [address('active'), address('removed')];
    await join(market, await account(market, 'seller', activeAt), theirs, 'active');
    await join(market, await account(market, 'seller', removedAt), theirs, 'removed');
    const active = as(market, await account(market, 'customer', activeAt));
    const removed = as(market, await account(market, 'customer', removedAt));
    const stranger = as(market, await account(market, 'customer', address('buyer')));
    const tied = async (context: CallContext, sellerId: Id<'Seller'>) => [
      await query.execute(context, { sellerId }),
      await query.execute(context, { sellerId, members: 'ever' }),
    ];
    const answers = (now: boolean, ever: boolean) => [
      { ok: true, value: now },
      { ok: true, value: ever },
    ];
    expect(await tied(active, theirs)).toEqual(answers(true, true));
    expect(await tied(removed, theirs)).toEqual(answers(false, true));
    expect(await tied(stranger, theirs)).toEqual(answers(false, false));
    expect(await tied(active, elsewhere)).toEqual(answers(false, false));
    // The same address in the other Market is another person.
    const abroad = as(other, await account(other, 'customer', activeAt));
    expect(await tied(abroad, theirs)).toEqual(answers(false, false));
  });

  it('names the own shops of a customer to the system, a former one too (marketing PR 6.1)', async () => {
    const shops = [await shop(market), await shop(market), await shop(market)];
    const email = address('both');
    const member = await account(market, 'seller', email);
    await join(market, member, shops[0]!, 'active');
    await join(market, member, shops[1]!, 'removed');
    const buyer = await account(market, 'customer', email);
    const own = new CustomerOwnSellers(openGate(), {
      unitOfWork: db.unitOfWork,
      accounts: new PrismaAccountRepository(db.service, {} as never),
    });
    const ask = async (accountId: Id<'Account'>, sellerIds: readonly Id<'Seller'>[], on = market) =>
      own.execute(testCallContext(on, 'system'), { accountId, sellerIds });
    const answer = await ask(buyer, shops);
    expect(answer.ok && [...answer.value].sort()).toEqual([shops[0], shops[1]].sort());
    for (const [accountId, on] of [
      [ids.next<'Account'>(), market],
      [buyer, other],
    ] as const) {
      expect(await ask(accountId, shops, on)).toEqual({ ok: true, value: [] });
    }
    expect(await ask('nope' as Id<'Account'>, shops)).toMatchObject({
      error: { code: 'validation.failed' },
    });
    await expectSystemOnly(code, (context) =>
      own.execute(context, { accountId: buyer, sellerIds: shops }),
    );
  });

  it('refuses a seller, the system and an acting-as session, and is unavailable on a failed read', async () => {
    const buyer = ids.next<'Account'>();
    const input = { sellerId: ids.next<'Seller'>(), members: 'ever' as const };
    const customer = as(market, buyer);
    const actingAs = {
      ...customer,
      actor: { ...customer.actor, actingAs: { adminAccountId: ids.next<'Account'>() } },
    } as unknown as CallContext;
    for (const context of [
      as(market, buyer, 'seller'),
      testCallContext(market, 'system', 'tied-to-seller-0002'),
      actingAs,
    ]) {
      expect(await query.execute(context, input)).toMatchObject({
        error: { code: 'access.denied' },
      });
    }
    const down = new OwnAccountTiedToSeller(openGate(), {
      unitOfWork: db.unitOfWork,
      accounts: {
        customerSharesAddressWithSellerMember: () => Promise.reject(new Error('database down')),
      } as unknown as AccountRepository,
    });
    expect(await down.execute(customer, input)).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });
});
