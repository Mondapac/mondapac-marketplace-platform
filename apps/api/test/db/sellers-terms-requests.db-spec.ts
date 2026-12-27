import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PrismaSellerAcceptanceRepository } from '../../src/modules/legal/infrastructure/prisma-seller-acceptance.repository';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import type { TermsRequest } from '../../src/modules/sellers/domain/terms-request';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaSellingFactsRepository } from '../../src/modules/sellers/infrastructure/prisma-selling-facts.repository';
import { PrismaTermsRequestRepository } from '../../src/modules/sellers/infrastructure/prisma-terms-request.repository';
import { sha256ContentHash } from '../../src/platform/hashing/content-hash';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The requests to accept the Seller terms (lawyer's answer 10) as the application role, in both Market
// fixtures: one open request per seller under concurrent writes, never read across Markets, what the
// seller was told never changed, and what the may-sell contract reads of it.

const NOW = Temporal.Instant.from('2027-01-01T00:00:00Z');
const DUE = Temporal.Instant.from('2027-01-31T14:00:00Z');

describe.each(TEST_MARKETS)('requests to accept the Seller terms in %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  let requests: PrismaTermsRequestRepository;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    requests = new PrismaTermsRequestRepository(db.service);
    app = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await app.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
    await db.close();
  });

  const inUnit = async <T>(work: () => Promise<T>, where = market): Promise<T> => {
    const result = await db.unitOfWork.run(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };
  async function newSeller(): Promise<Id<'Seller'>> {
    const sellerId = ids.next<'Seller'>();
    const file = SellerFile.create({
      sellerId,
      marketId: market.marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: NOW,
    });
    await inUnit(() => new PrismaSellerFileRepository(db.service).addWithRoots(market, file));
    return sellerId;
  }
  const requestOf = (sellerId: Id<'Seller'>, change: Partial<TermsRequest> = {}): TermsRequest => ({
    id: ids.next<'SellerTermsRequest'>(),
    sellerId,
    versionNo: 4,
    askedAt: NOW,
    dueAt: DUE,
    timeZone: zone,
    stops: true,
    toldAt: NOW,
    remindedAt: null,
    stoppedNoticeAt: null,
    version: 1,
    ...change,
  });
  const openOf = async (sellerId: Id<'Seller'>) =>
    (await inUnit(() => requests.openOf(market, [sellerId]))).get(sellerId) ?? null;

  it('keeps one open request per seller, and only in its own Market', async () => {
    const sellerId = await newSeller();
    const both = await Promise.all(
      [requestOf(sellerId), requestOf(sellerId)].map((request) =>
        inUnit(() => requests.add(market, request)),
      ),
    );
    expect(both.sort()).toEqual([false, true]);
    const open = await openOf(sellerId);
    expect(open).toMatchObject({ versionNo: 4, dueAt: DUE, timeZone: zone, stops: true });
    expect((await inUnit(() => requests.openOf(other, [sellerId]), other)).size).toBe(0);
    expect(await inUnit(() => requests.latestOf(other, sellerId), other)).toBeNull();
    // Another Market cannot end it either.
    await inUnit(() => requests.acceptedUpTo(other, sellerId, 9, DUE), other);
    expect(await inUnit(() => requests.end(other, open!, 'closed', DUE), other)).toBe(false);
    expect(await openOf(sellerId)).toEqual(open);
  });

  it('changes a version once, and nothing after its end; a new request may follow', async () => {
    const sellerId = await newSeller();
    const first = requestOf(sellerId);
    await inUnit(() => requests.add(market, first));
    const reminded = { ...first, remindedAt: DUE.subtract({ hours: 168 }), version: 2 };
    expect(await inUnit(() => requests.change(market, reminded))).toBe(true);
    expect(await inUnit(() => requests.change(market, reminded))).toBe(false);
    expect(await inUnit(() => requests.end(market, first, 'closed', DUE))).toBe(false);
    expect(await inUnit(() => requests.end(market, reminded, 'closed', DUE))).toBe(true);
    expect(
      await inUnit(() => requests.end(market, { ...reminded, version: 3 }, 'accepted', DUE)),
    ).toBe(false);
    expect(await openOf(sellerId)).toBeNull();
    expect(await inUnit(() => requests.latestOf(market, sellerId))).toMatchObject({
      closedAt: DUE,
      acceptedAt: null,
      version: 3,
    });

    // The next one follows a stop: its end lies before it was asked.
    const later = DUE.add({ hours: 24 });
    const next = requestOf(sellerId, { versionNo: 5, askedAt: later, stoppedNoticeAt: later });
    expect(await inUnit(() => requests.add(market, next))).toBe(true);
    // Accepting an older version than the one asked ends nothing.
    await inUnit(() => requests.acceptedUpTo(market, sellerId, 4, later));
    expect(await openOf(sellerId)).toEqual(next);
    await inUnit(() => requests.acceptedUpTo(market, sellerId, 5, later));
    expect(await inUnit(() => requests.latestOf(market, sellerId))).toMatchObject({
      versionNo: 5,
      acceptedAt: later,
    });
  });

  it('finds the request the job put in place while the acceptance waited for it', async () => {
    const sellerId = await newSeller();
    const old = requestOf(sellerId);
    await inUnit(() => requests.add(market, old));
    let replaced!: () => void;
    const inPlace = new Promise<void>((done) => (replaced = done));
    // A second later: two ids of one instant have no order.
    const next = requestOf(sellerId, { versionNo: 5, askedAt: NOW.add({ seconds: 1 }) });
    const job = inUnit(async () => {
      await requests.end(market, old, 'closed', NOW);
      await requests.add(market, next);
      replaced();
      // Held open until the acceptance waits for the old row.
      for (let tries = 0; tries < 200; tries += 1) {
        const { rows } = await owner.query<{ waits: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_locks JOIN pg_stat_activity USING (pid)
             WHERE datname = current_database() AND NOT granted AND locktype = 'transactionid'
           ) AS waits`,
        );
        if (rows[0]!.waits) return;
        await new Promise((done) => setTimeout(done, 25));
      }
      throw new Error('the acceptance did not wait');
    });
    await inPlace;
    await inUnit(() => requests.acceptedUpTo(market, sellerId, 5, NOW));
    await job;
    expect(await openOf(sellerId)).toBeNull();
    expect(await inUnit(() => requests.latestOf(market, sellerId))).toMatchObject({
      versionNo: 5,
      acceptedAt: NOW,
    });
  });

  it('closes the open requests of this Market in steps', async () => {
    // Both Markets start empty: an earlier test left open requests behind.
    await inUnit(() => requests.closeOpen(market, 100, DUE));
    await inUnit(() => requests.closeOpen(other, 100, DUE), other);
    const sellers = [await newSeller(), await newSeller(), await newSeller()];
    for (const sellerId of sellers) {
      await inUnit(() => requests.add(market, requestOf(sellerId)));
    }
    expect(await inUnit(() => requests.closeOpen(other, 100, DUE), other)).toBe(0);
    expect(await inUnit(() => requests.closeOpen(market, 2, DUE))).toBe(2);
    expect(await inUnit(() => requests.closeOpen(market, 2, DUE))).toBe(1);
    expect(await inUnit(() => requests.closeOpen(market, 2, DUE))).toBe(0);
  });

  it('gives the may-sell contract the end of an open request that stops sales, and no other', async () => {
    const facts = new PrismaSellingFactsRepository(db.service);
    const approved = async (): Promise<Id<'Seller'>> => {
      const sellerId = await newSeller();
      const revisionId = ids.next<'BusinessFileRevision'>();
      await owner.query(
        `INSERT INTO sellers.business_file_revisions
          (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
           content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
           register_outcome, register_mismatches, created_at, status_changed_at, decided_at)
         VALUES ($1, $2, $3, $4, 'onboarding', 1, 'approved', 'seller', $5, $6, 1, $7, $8, 'open',
                 'not-performed', '{}', $9, $9, $9)`,
        [
          ...[revisionId, code, market.tenantId, sellerId, ids.next(), `v1.${'A'.repeat(77)}`],
          ...[`hmac-sha256:${'2'.padStart(64, '0')}`, zone, NOW.toString()],
        ],
      );
      await owner.query(
        `UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Shop'
          WHERE market_id = $1 AND seller_id = $2`,
        [code, sellerId, revisionId],
      );
      return sellerId;
    };
    const [stops, reminds, ended, never, untold] = [
      await approved(),
      await approved(),
      await approved(),
      await approved(),
      await approved(),
    ];
    await inUnit(() => requests.add(market, requestOf(stops)));
    await inUnit(() => requests.add(market, requestOf(reminds, { stops: false })));
    await inUnit(() => requests.add(market, requestOf(ended)));
    const waiting = requestOf(untold, { toldAt: null });
    await inUnit(() => requests.add(market, waiting));
    await inUnit(() => requests.acceptedUpTo(market, ended, 4, NOW));
    const read = await inUnit(() =>
      facts.approvedSellingFacts(market, [stops, reminds, ended, never, untold]),
    );
    const due = (sellerId: Id<'Seller'>) => read.get(sellerId)?.termsDueAt;
    expect([stops, reminds, ended, never, untold].map(due)).toEqual([DUE, null, null, null, null]);
    // Told: the first stamp counts, and the version stays for the job.
    await inUnit(() => requests.told(market, waiting, NOW));
    await inUnit(() => requests.told(market, waiting, DUE));
    expect(await openOf(untold)).toEqual({ ...waiting, toldAt: NOW });
    const after = await inUnit(() => facts.approvedSellingFacts(market, [untold]));
    expect(after.get(untold)?.termsDueAt).toEqual(DUE);
  });

  it('lets no role of the application change what a seller was told, or delete it', async () => {
    const sellerId = await newSeller();
    await inUnit(() => requests.add(market, requestOf(sellerId)));
    for (const change of [
      `UPDATE sellers.terms_requests SET due_at = now()`,
      `UPDATE sellers.terms_requests SET version_no = 9`,
      `UPDATE sellers.terms_requests SET asked_at = now()`,
      `DELETE FROM sellers.terms_requests`,
    ]) {
      await expect(app.query(`${change} WHERE seller_id = $1`, [sellerId])).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(app.query('TRUNCATE sellers.terms_requests')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it.each([
    [`due_at = asked_at`, 'terms_requests_due_at_check'],
    [`version_no = 0`, 'terms_requests_version_no_check'],
    [`stopped_notice_at = due_at - interval '1 hour'`, 'terms_requests_stopped_notice_at_check'],
    [`reminded_at = asked_at - interval '1 hour'`, 'terms_requests_reminded_at_check'],
    [`stopped_notice_at = due_at, told_at = NULL`, 'terms_requests_stop_was_told_check'],
    [`accepted_at = due_at, closed_at = due_at`, 'terms_requests_end_check'],
  ])('refuses %s', async (set, constraint) => {
    const sellerId = await newSeller();
    await inUnit(() => requests.add(market, requestOf(sellerId)));
    await expect(
      owner.query(`UPDATE sellers.terms_requests SET ${set} WHERE seller_id = $1`, [sellerId]),
    ).rejects.toMatchObject({ constraint });
  });

  it('answers which sellers accepted one version, in this Market only', async () => {
    const acceptances = new PrismaSellerAcceptanceRepository(db.service);
    const [first, second] = [ids.next<'Seller'>(), ids.next<'Seller'>()];
    const accept = (sellerId: Id<'Seller'>, versionNo: number) =>
      inUnit(() =>
        acceptances.add(market, [
          {
            id: ids.next<'SellerAcceptance'>(),
            sellerId,
            accountId: ids.next<'Account'>(),
            document: 'seller-terms',
            versionNo,
            pageVersionId: ids.next<'StorefrontPageVersion'>(),
            textHash: sha256ContentHash(new TextEncoder().encode(`terms ${versionNo}`)),
            acceptedAt: NOW,
            correlationId: 'terms-db-abcd',
          },
        ]),
      );
    await accept(first, 4);
    await accept(second, 3);
    const by = (where: typeof market) =>
      inUnit(() => acceptances.acceptedBy(where, [first, second], 'seller-terms', 4), where);
    expect(await by(market)).toEqual(new Set([first]));
    expect(await by(other)).toEqual(new Set());
  });
});
