import { ok, parseContentHash, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { BuyerTermsRecord } from '../../src/modules/legal/application/ports/buyer-terms.repository';
import { PrismaBuyerTermsRepository } from '../../src/modules/legal/infrastructure/prisma-buyer-terms.repository';
import { PrismaTermsNoticeRepository } from '../../src/modules/notifications/infrastructure/prisma-terms-notice.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The accepted Terms of use and who was told about a new version, as the application role, in both
// Market fixtures: one row under concurrent writes, never changed, never read across Markets.

const T0 = Temporal.Instant.from('2027-01-10T09:00:00Z');
const NEXT = T0.add({ hours: 1 });
const DENIED = '42501';
const CHECK = '23514';
const FORBIDDEN = '23001';
const parsedHash = parseContentHash(`sha256:${'a'.repeat(64)}`);
if (!parsedHash.ok) throw new Error('bad hash');
const textHash = parsedHash.value;

describe.each(TEST_MARKETS)('buyer terms in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const ids = new UuidV7IdGenerator(new FixedClock(T0));
  let db: Persistence;
  let terms: PrismaBuyerTermsRepository;
  let notices: PrismaTermsNoticeRepository;
  let owner: Client;
  let app: Client;
  let accountId: Id<'Account'>;

  beforeAll(async () => {
    db = createPersistence();
    terms = new PrismaBuyerTermsRepository(db.service);
    notices = new PrismaTermsNoticeRepository(db.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    app = new Client({ connectionString: testDatabaseUrl() });
    await Promise.all([owner.connect(), app.connect()]);
  });
  afterAll(async () => {
    await db.close();
    await Promise.all([owner.end(), app.end()]);
  });
  beforeEach(() => {
    accountId = ids.next<'Account'>();
  });

  const run = async <T>(work: () => Promise<T>, target: MarketContext = market): Promise<T> => {
    const done = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!done.ok) throw new Error('unit failed');
    return done.value;
  };
  const record = (over: Partial<BuyerTermsRecord> = {}): BuyerTermsRecord => ({
    id: ids.next<'BuyerTermsAcceptance'>(),
    accountId,
    act: 'sign-up',
    orderId: null,
    versionNo: 1,
    pageVersionId: ids.next<'StorefrontPageVersion'>(),
    textHash,
    acceptedAt: T0,
    correlationId: 'buyer-terms-db',
    ...over,
  });
  const add = (over: Partial<BuyerTermsRecord> = {}) => run(() => terms.add(market, record(over)));

  it('keeps one row per customer and version, whoever writes first', async () => {
    const wrote = await Promise.all([1, 2, 3].map(() => add()));
    expect(wrote.filter(Boolean)).toHaveLength(1);
    const orderId = ids.next<'Order'>();
    expect(await add({ act: 'order', orderId, versionNo: 2, acceptedAt: NEXT })).toBe(true);
    expect(await run(() => terms.latestOf(market, accountId))).toMatchObject({
      act: 'order',
      orderId,
      versionNo: 2,
      acceptedAt: NEXT,
      textHash,
    });
    expect(await run(() => terms.latestOf(other, accountId), other)).toBeNull();
  });

  it('lets no role change a row, and the app delete none', async () => {
    await add();
    const update = `UPDATE legal.buyer_terms_acceptances SET version_no = 9 WHERE account_id = $1`;
    await expect(owner.query(update, [accountId])).rejects.toMatchObject({ code: FORBIDDEN });
    await expect(app.query(update, [accountId])).rejects.toMatchObject({ code: DENIED });
    await expect(owner.query('TRUNCATE legal.buyer_terms_acceptances')).rejects.toMatchObject({
      code: FORBIDDEN,
    });
    await expect(
      app.query('DELETE FROM legal.buyer_terms_acceptances WHERE account_id = $1', [accountId]),
    ).rejects.toMatchObject({ code: DENIED });
  });

  it('refuses an order without its id, an id without an order and an unknown act', async () => {
    await expect(add({ act: 'order' })).rejects.toThrow();
    await expect(add({ orderId: ids.next<'Order'>() })).rejects.toThrow();
    await expect(add({ act: 'popup' as 'order' })).rejects.toThrow();
    await expect(add({ versionNo: 0 })).rejects.toThrow();
  });

  it('gives the attempt of a mail to one of several runs, and closes it once it left', async () => {
    const take = (attempts: number, versionNo = 2) =>
      run(() =>
        notices.take(market, { versionNo, accountId }, attempts, {
          now: T0,
          nextTryAt: NEXT,
          appliesFrom: Temporal.PlainDate.from('2027-03-18'),
        }),
      );
    const read = async (versionNo = 2, target = market) =>
      (await run(() => notices.recordsOf(target, versionNo, [accountId]), target)).get(accountId);
    for (const attempts of [0, 1]) {
      const wins = await Promise.all([1, 2, 3].map(() => take(attempts)));
      expect(wins.filter(Boolean)).toHaveLength(1);
    }
    expect(await read()).toEqual({ attempts: 2, nextTryAt: NEXT, sentAt: null });
    expect(await take(0, 3)).toBe(true);
    expect(await read(2, other)).toBeUndefined();
    await run(() => notices.markSent(market, { versionNo: 2, accountId }, T0));
    await run(() => notices.markSent(market, { versionNo: 2, accountId }, NEXT));
    expect(await read()).toMatchObject({ sentAt: T0 });
    expect(await take(2)).toBe(false);
    const [told] = (
      await owner.query<{ day: string }>(
        'SELECT applies_from::text AS day FROM notifications.terms_notices WHERE account_id = $1',
        [accountId],
      )
    ).rows;
    expect(told).toEqual({ day: '2027-03-18' });
    const change = (set: string) =>
      app.query(`UPDATE notifications.terms_notices SET ${set} WHERE account_id = $1`, [accountId]);
    await expect(change('attempts = 0')).rejects.toMatchObject({ code: CHECK });
    await expect(change('version_no = 9')).rejects.toMatchObject({ code: DENIED });
  });
});
