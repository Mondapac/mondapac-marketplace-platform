import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { AreaWaitingEntryId } from '../../src/modules/sellers/application/ports/area-waiting';
import type { TaxEvidenceRepository } from '../../src/modules/sellers/application/ports/tax-evidence';
import type { WaitingEmail } from '../../src/modules/sellers/domain/area-waiting';
import {
  HmacAreaWaitingSecrets,
  PrismaAreaWaitingStore,
} from '../../src/modules/sellers/infrastructure/area-waiting-adapters';
import { registerSellerRetentionCounters } from '../../src/modules/sellers/infrastructure/seller-retention-counters';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { RetentionCounters } from '../../src/platform/retention/retention-periods';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The waiting list of closed areas on PostgreSQL (seller sign-up journey PR 1.4), as the application
// role, on both Market fixtures: the sealed address and its key, one confirmed place per address also
// when two are confirmed at once, the clean-up, the claim of a mail, the count of the law rule and the
// checks and grants of the table. The use cases on top: area-waiting.use-cases.spec.ts.

const START = Temporal.Instant.from('2004-03-01T00:00:00Z');
const CHECK = '23514';
const NO_PRIVILEGE = '42501';
const secrets = new HmacAreaWaitingSecrets(new Uint8Array(32).fill(5));

describe.each(TEST_MARKETS)('the waiting list in market %s (database)', (code) => {
  const market = marketOf(code);
  const ids = new UuidV7IdGenerator(new FixedClock(START));
  let db: Persistence;
  let app: Client;
  let owner: Client;
  let store: PrismaAreaWaitingStore;

  beforeAll(async () => {
    db = createPersistence();
    store = new PrismaAreaWaitingStore(
      db.service,
      new NodeSubjectKeyService(
        new PrismaSubjectKeyStore(db.service, db.unitOfWork),
        new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
        new FixedClock(START),
      ),
    );
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await Promise.all([app.connect(), owner.connect()]);
  });
  afterAll(async () => {
    await Promise.all([app.end(), owner.end()]);
    await db.close();
  });
  beforeEach(() =>
    app.query('DELETE FROM sellers.area_waiting_entries WHERE market_id = $1', [code]),
  );

  const unit = async <T>(work: () => Promise<T>, where: MarketContext = market): Promise<T> => {
    const result = await db.unitOfWork.run<T, never>(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const addressOf = (name: string) => `${name}@example.test` as WaitingEmail;
  const add = async (
    name: string,
    options: { postcode?: string; at?: Temporal.Instant } = {},
  ): Promise<AreaWaitingEntryId> => {
    const id = ids.next<'AreaWaitingEntry'>();
    const email = addressOf(name);
    await unit(() =>
      store.add(market, {
        ...{ id, email, emailIndex: secrets.emailIndexOf(market, email) },
        ...{ postcode: options.postcode ?? '4119', consentVersion: 'area-waiting-1' },
        createdAt: options.at ?? START,
      }),
    );
    return id;
  };
  const confirm = (id: AreaWaitingEntryId, now = START.add({ hours: 1 })) =>
    unit(async () => {
      const entry = await store.find(market, id);
      if (entry === null) throw new Error('no such entry');
      return store.confirm(market, entry, { now, madeAfter: now.subtract({ hours: 48 }) });
    });
  const joined = async (name: string, postcode = '4119', at = START) => {
    const id = await add(name, { postcode, at });
    expect(await confirm(id, at)).toBe('confirmed');
    return id;
  };
  const rows = async () => {
    const read = await app.query<{ id: string }>(
      'SELECT id FROM sellers.area_waiting_entries WHERE market_id = $1 ORDER BY created_at, id',
      [code],
    );
    return read.rows.map(({ id }) => id);
  };
  const keyOf = async (id: string) =>
    (
      await owner.query<{ gone: boolean }>(
        'SELECT destroyed_at IS NOT NULL AS gone FROM platform.subject_keys WHERE subject_id = $1',
        [id],
      )
    ).rows;

  it('keeps the address sealed under its own key, and destroys the key with the row', async () => {
    const id = await add('sealed');
    const stored = await app.query<Record<string, unknown>>(
      'SELECT * FROM sellers.area_waiting_entries WHERE id = $1',
      [id],
    );
    expect(JSON.stringify(stored.rows)).not.toContain('sealed');
    expect(await unit(() => store.emailOf(market, id))).toBe('sealed@example.test');
    expect(await keyOf(id)).toEqual([{ gone: false }]);

    // The other Market neither sees nor removes it.
    const other = marketOf(otherMarketOf(code));
    expect(await unit(() => store.find(other, id), other)).toBeNull();
    expect(await unit(() => store.remove(other, id), other)).toBe(false);

    expect(await unit(() => store.remove(market, id))).toBe(true);
    expect(await unit(() => store.remove(market, id))).toBe(false);
    expect(await keyOf(id)).toEqual([{ gone: true }]);
    expect(await unit(() => store.emailOf(market, id))).toBeNull();
  });

  it('keeps one confirmed place per address: the newest', async () => {
    const first = await joined('amina');
    const second = await add('amina', { postcode: '4120' });
    const other = await joined('yusuf');
    expect(await confirm(second)).toBe('confirmed');
    expect((await rows()).sort()).toEqual([second, other].sort());
    expect(await keyOf(first)).toEqual([{ gone: true }]);
    expect(await confirm(second)).toBe('gone');
  });

  it('confirms nothing that is over', async () => {
    const id = await add('late');
    expect(await confirm(id, START.add({ hours: 48 }))).toBe('gone');
    expect(await unit(() => store.find(market, id))).toMatchObject({ confirmedAt: null });
  });

  it('lets one of two confirmations at one moment through, and the other after it', async () => {
    const [one, two] = [await add('race'), await add('race')];
    const attempt = (id: AreaWaitingEntryId, wait: () => Promise<void>) =>
      db.unitOfWork.run<string, 'raced'>(market, async () => {
        const entry = (await store.find(market, id))!;
        await wait();
        const now = START.add({ hours: 1 });
        const outcome = await store.confirm(market, entry, {
          now,
          madeAfter: START.subtract({ hours: 1 }),
        });
        return outcome === 'raced' ? { ok: false, error: 'raced' } : ok(outcome);
      });
    let arrived = 0;
    let go = () => undefined as void;
    const both = new Promise<void>((resolve) => void (go = resolve));
    const meet = () => {
      arrived += 1;
      if (arrived === 2) go();
      return both;
    };
    const outcomes = await Promise.all([attempt(one, meet), attempt(two, meet)]);
    const confirmed = await app.query(
      'SELECT id FROM sellers.area_waiting_entries WHERE market_id = $1 AND confirmed_at IS NOT NULL',
      [code],
    );
    expect(confirmed.rows).toHaveLength(1);
    const lost = outcomes.findIndex((outcome) => !outcome.ok);
    if (lost >= 0) {
      const id = [one, two][lost]!;
      expect(await attempt(id, () => Promise.resolve())).toEqual(ok('confirmed'));
      expect(await rows()).toEqual([id]);
    }
  });

  it('removes what is over, the oldest first, and counts the same rows', async () => {
    const old = [
      await joined('old1', '4119', START.subtract({ hours: 24 * 400 })),
      await joined('old2', '4119', START.subtract({ hours: 24 * 390 })),
    ];
    const kept = await joined('kept');
    const loose = await add('loose', { at: START.subtract({ hours: 24 * 500 }) });
    const over = { confirmedBefore: START.subtract({ hours: 24 * 366 }) };
    expect(await unit(() => store.countOver(market, over, 10))).toBe(2);
    expect(await unit(() => store.countOver(market, over, 1))).toBe(1);
    expect(await unit(() => store.removeOver(market, over, 1))).toBe(1);
    expect(await rows()).toEqual([loose, old[1], kept]);
    expect(await unit(() => store.removeOver(market, over, 10))).toBe(1);
    const unconfirmed = { unconfirmedBefore: START.subtract({ hours: 48 }) };
    expect(await unit(() => store.removeOver(market, unconfirmed, 10))).toBe(1);
    expect(await rows()).toEqual([kept]);
    for (const id of [...old, loose]) expect(await keyOf(id)).toEqual([{ gone: true }]);
  });

  it('tells the law rules page how many addresses a shorter time deletes', async () => {
    for (const months of [2, 5, 8, 14])
      await joined(
        `m${months}`,
        '4119',
        START.toZonedDateTimeISO('UTC').subtract({ months, days: 1 }).toInstant(),
      );
    await add('loose', { at: START.subtract({ hours: 24 * 500 }) });
    const counters = new RetentionCounters();
    registerSellerRetentionCounters({
      markets: {} as MarketRegistry,
      unitOfWork: db.unitOfWork,
      evidence: {} as TaxEvidenceRepository,
      waiting: store,
      counters,
    });
    const count = (before: number | null, after: number, limit = 100) =>
      counters.get('area-waiting-list')!(
        testCallContext(market, 'system', 'retention-count'),
        {
          before: before === null ? null : { months: before },
          after: { months: after },
          at: START,
        },
        limit,
      );
    expect(await count(12, 4)).toBe(2);
    expect(await count(12, 6)).toBe(1);
    expect(await count(12, 24)).toBe(0);
    expect(await count(null, 4)).toBe(3);
    expect(await count(12, 1, 2)).toBe(2);
  });

  it('counts who waits by postcode, and gives a mail to one run only', async () => {
    const [a, b] = [
      await joined('a', '4119', START),
      await joined('b', '4120', START.add({ hours: 1 })),
    ];
    await joined('c', '4119', START.add({ hours: 2 }));
    await add('unconfirmed');
    expect(await unit(() => store.waitingByPostcode(market))).toEqual(
      new Map([
        ['4119', 2],
        ['4120', 1],
      ]),
    );
    const now = START.add({ hours: 24 });
    const due = (at = now) => unit(() => store.dueForMail(market, ['4119', '4120'], at, 2));
    expect((await due()).map(({ id }) => id)).toEqual([a, b]);
    const later = now.add({ minutes: 15 });
    const claims = await Promise.all(
      [1, 2].map(() => unit(() => store.claimMail(market, { id: a, mailAttempts: 0 }, later))),
    );
    expect(claims.sort()).toEqual([false, true]);
    expect((await due()).map(({ id }) => id)).not.toContain(a);
    expect(await due(later)).toContainEqual({ id: a, mailAttempts: 1 });
    expect(await unit(() => store.dueForMail(market, ['9999'], now, 10))).toEqual([]);
  });

  it('refuses rows the rules do not allow, and never lets a request be rewritten', async () => {
    const insert = (patch: Record<string, unknown>) => {
      const values = {
        ...{ id: randomUUID(), market_id: code, tenant_id: market.tenantId },
        ...{ email_ciphertext: 'v1.sealed', email_index: Buffer.alloc(32), postcode: '4119' },
        ...{ consent_version: 'area-waiting-1', created_at: START.toString(), confirmed_at: null },
        ...{ mail_attempts: 0, next_mail_at: null },
        ...patch,
      };
      return app.query(
        `INSERT INTO sellers.area_waiting_entries (${Object.keys(values).join(', ')})
         VALUES (${Object.keys(values)
           .map((_, n) => `$${n + 1}`)
           .join(', ')})`,
        Object.values(values),
      );
    };
    for (const patch of [
      { email_ciphertext: 'amina@example.test' },
      { email_index: Buffer.alloc(31) },
      { postcode: '' },
      { postcode: '1'.repeat(17) },
      { consent_version: 'Any text' },
      { confirmed_at: START.subtract({ hours: 1 }).toString() },
      { mail_attempts: 1, next_mail_at: START.toString() },
      { mail_attempts: 1, confirmed_at: START.toString() },
      { next_mail_at: START.toString(), confirmed_at: START.toString() },
    ])
      await expect(insert(patch)).rejects.toMatchObject({ code: CHECK });
    await insert({});
    for (const column of ['email_ciphertext', 'email_index', 'postcode', 'consent_version'])
      await expect(
        app.query(`UPDATE sellers.area_waiting_entries SET ${column} = ${column}`),
      ).rejects.toMatchObject({ code: NO_PRIVILEGE });
  });
});
