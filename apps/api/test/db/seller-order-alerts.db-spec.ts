import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaOrderAlertsRepository } from '../../src/modules/sellers/infrastructure/prisma-order-alerts.repository';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// A shop's own Order alerts on PostgreSQL (panel sound, phase 1), for both Market fixtures: the first
// save, a stale one, two first saves at once, isolation by seller and Market, and the CHECKs. As the
// application role; the rows are removed as the owner at the end.

const AT = Temporal.Instant.from('2026-12-23T09:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)("a shop's Order alerts in market %s (database)", (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const by = uuid7() as Id<'Account'>;
  const created: string[] = [];
  let persistence: Persistence;
  let alerts: PrismaOrderAlertsRepository;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    alerts = new PrismaOrderAlertsRepository(persistence.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([sql.connect(), owner.connect()]);
  });
  afterAll(async () => {
    for (const table of ['seller_order_alerts', 'seller_files']) {
      await owner.query(`DELETE FROM sellers.${table} WHERE seller_id = ANY($1::uuid[])`, [
        created,
      ]);
    }
    await Promise.all([sql.end(), owner.end(), persistence.close()]);
  });

  const inUnit = async <T>(work: () => Promise<T>, target = market): Promise<T> => {
    const result = await persistence.unitOfWork.run(target, async () => ({
      ok: true as const,
      value: await work(),
    }));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function insertSeller(): Promise<Id<'Seller'>> {
    const sellerId = uuid7();
    created.push(sellerId);
    await sql.query(
      `INSERT INTO sellers.seller_files
         (seller_id, market_id, tenant_id, origin, approval_required_at_registration,
          draft_complete, last_changed_at, version, created_at)
       VALUES ($1, $2, $3, 'self', true, false, now(), 1, now())`,
      [sellerId, market.marketId, market.tenantId],
    );
    return sellerId as Id<'Seller'>;
  }

  const save = (
    sellerId: Id<'Seller'>,
    expectedVersion: number,
    tone: 'bell' | 'phone' | null,
    repeat: boolean | null = null,
    phoneNotifications = true,
  ) =>
    inUnit(() =>
      alerts.save(market, sellerId, {
        tone,
        volume: 'loud',
        repeat,
        phoneNotifications,
        expectedVersion,
        by,
        at: AT,
      }),
    );
  const find = (sellerId: Id<'Seller'>) => inUnit(() => alerts.find(market, sellerId));

  it('keeps the first save and a later one, and refuses a stale one', async () => {
    const seller = await insertSeller();
    expect(await find(seller)).toBeNull();
    expect(await save(seller, 0, 'bell', false)).toBe(1);
    expect(await find(seller)).toEqual({
      tone: 'bell',
      volume: 'loud',
      repeat: false,
      phoneNotifications: true,
      version: 1,
    });
    expect(await save(seller, 1, null)).toBe(2);
    expect(await save(seller, 1, 'phone')).toBeNull();
    expect(await save(seller, 0, 'phone')).toBeNull();
    expect(await find(seller)).toMatchObject({ tone: null, repeat: null, version: 2 });
  });

  it('keeps one of two first saves at once', async () => {
    const seller = await insertSeller();
    const answers = await Promise.all([save(seller, 0, 'bell'), save(seller, 0, 'phone')]);
    expect([...answers].sort()).toEqual([1, null]);
  });

  it('never reads or changes another shop, or the same shop from another Market', async () => {
    const [mine, theirs] = [await insertSeller(), await insertSeller()];
    await save(mine, 0, 'bell');
    await save(theirs, 0, 'phone');
    expect(await save(mine, 1, null)).toBe(2);
    expect(await find(theirs)).toMatchObject({ tone: 'phone', version: 1 });
    expect(await inUnit(() => alerts.find(other, mine), other)).toBeNull();
    const change = {
      tone: 'phone',
      volume: null,
      repeat: null,
      phoneNotifications: true,
      by,
      at: AT,
    } as const;
    expect(
      await inUnit(() => alerts.save(other, mine, { ...change, expectedVersion: 2 }), other),
    ).toBeNull();
  });

  it('names the shops that turned phone notifications off, of those asked and this Market', async () => {
    const [off, on, never, notAsked] = [
      await insertSeller(),
      await insertSeller(),
      await insertSeller(),
      await insertSeller(),
    ];
    await save(off, 0, null, null, false);
    await save(on, 0, null, null, false);
    await save(on, 1, null, null, true);
    await save(notAsked, 0, null, null, false);
    const asked = [off, on, never];
    expect(await inUnit(() => alerts.phoneNotificationsOff(market, asked))).toEqual(new Set([off]));
    expect(await inUnit(() => alerts.phoneNotificationsOff(other, asked), other)).toEqual(
      new Set(),
    );
  });

  it.each([
    ['a tone outside the list', "'siren', NULL, 1", 'tone_check'],
    ['a volume outside the list', "NULL, '11', 1", 'volume_check'],
    ['a version below 1', 'NULL, NULL, 0', 'version_check'],
  ])('refuses %s', async (_name, values, constraint) => {
    const seller = await insertSeller();
    await expect(
      sql.query(
        `INSERT INTO sellers.seller_order_alerts
           (market_id, tenant_id, seller_id, tone, volume, version, updated_at, updated_by_account_id)
         VALUES ($1, $2, $3, ${values}, now(), $4)`,
        [market.marketId, market.tenantId, seller, by],
      ),
    ).rejects.toMatchObject({ constraint: `seller_order_alerts_${constraint}` });
  });
});
