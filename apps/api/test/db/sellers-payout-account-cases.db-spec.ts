import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import type { PayoutAccountCase } from '../../src/modules/sellers/domain/payout-account-case';
import { PrismaPayoutAccountCaseRepository } from '../../src/modules/sellers/infrastructure/prisma-payout-account-case.repository';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaSellingFactsRepository } from '../../src/modules/sellers/infrastructure/prisma-selling-facts.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// Sellers without a payout account (lawyer's answer 8) as the application role, in both Market fixtures:
// one open case per seller under concurrent writes, never read across Markets, what the seller was told
// never changed, and what the may-sell contract reads of it.

const NOW = Temporal.Instant.from('2027-01-01T00:00:00Z');
const DUE = Temporal.Instant.from('2027-01-31T14:00:00Z');
const REVIEW = Temporal.Instant.from('2027-03-02T14:00:00Z');

describe.each(TEST_MARKETS)('payout account cases in %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  let cases: PrismaPayoutAccountCaseRepository;
  let app: Client;
  let owner: Client;

  beforeAll(async () => {
    db = createPersistence();
    cases = new PrismaPayoutAccountCaseRepository(db.service);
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
  const caseOf = (
    sellerId: Id<'Seller'>,
    change: Partial<PayoutAccountCase> = {},
  ): PayoutAccountCase => ({
    ...{ id: ids.next<'SellerPayoutAccountCase'>(), sellerId, openedAt: NOW, dueAt: DUE },
    ...{ reviewAt: REVIEW, timeZone: zone, stops: true, checking: false, toldAt: NOW },
    ...{ remindedAt: null, stoppedNoticeAt: null, reviewNoticeAt: null, version: 1 },
    ...change,
  });
  const openOf = async (sellerId: Id<'Seller'>) =>
    (await inUnit(() => cases.openOf(market, [sellerId]))).get(sellerId) ?? null;

  it('keeps one open case per seller, and only in its own Market', async () => {
    const sellerId = await newSeller();
    const both = await Promise.all(
      [caseOf(sellerId), caseOf(sellerId)].map((opened) => inUnit(() => cases.add(market, opened))),
    );
    expect(both.sort()).toEqual([false, true]);
    const open = await openOf(sellerId);
    expect(open).toEqual(caseOf(sellerId, { id: open!.id }));
    expect((await inUnit(() => cases.openOf(other, [sellerId]), other)).size).toBe(0);
    // Another Market cannot change or end it either.
    expect(await inUnit(() => cases.close(other, open!, DUE), other)).toBe(false);
    expect(await inUnit(() => cases.change(other, { ...open!, version: 2 }), other)).toBe(false);
    await inUnit(() => cases.told(other, open!, DUE), other);
    expect(await openOf(sellerId)).toEqual(open);
  });

  it('changes a version once, and nothing after its end; a new case may follow', async () => {
    const sellerId = await newSeller();
    const first = caseOf(sellerId);
    await inUnit(() => cases.add(market, first));
    const next = { ...first, stoppedNoticeAt: DUE, reviewNoticeAt: REVIEW, version: 2 };
    expect(await inUnit(() => cases.change(market, next))).toBe(true);
    expect(await openOf(sellerId)).toEqual(next);
    expect(await inUnit(() => cases.change(market, next))).toBe(false);
    expect(await inUnit(() => cases.close(market, first, DUE))).toBe(false);
    expect(await inUnit(() => cases.close(market, next, DUE))).toBe(true);
    expect(await inUnit(() => cases.close(market, { ...next, version: 3 }, DUE))).toBe(false);
    expect(await openOf(sellerId)).toBeNull();
    const second = caseOf(sellerId, { toldAt: null, reviewAt: null });
    expect(await inUnit(() => cases.add(market, second))).toBe(true);
    // Told: the first stamp counts, and the version stays for the job.
    await inUnit(() => cases.told(market, second, NOW));
    await inUnit(() => cases.told(market, second, DUE));
    expect(await openOf(sellerId)).toEqual({ ...second, toldAt: NOW });
    // Told since the job read it: it is not replaced.
    expect(await inUnit(() => cases.closeUntold(market, second, DUE))).toBe(false);
    expect(await openOf(sellerId)).not.toBeNull();
  });

  it('closes the open cases of this Market in steps', async () => {
    // Both Markets start empty: an earlier test left open cases behind.
    await inUnit(() => cases.closeOpen(market, 100, DUE));
    await inUnit(() => cases.closeOpen(other, 100, DUE), other);
    const sellers = [await newSeller(), await newSeller(), await newSeller()];
    for (const sellerId of sellers) {
      await inUnit(() => cases.add(market, caseOf(sellerId)));
    }
    expect(await inUnit(() => cases.closeOpen(other, 100, DUE), other)).toBe(0);
    expect(await inUnit(() => cases.closeOpen(market, 2, DUE))).toBe(2);
    expect(await inUnit(() => cases.closeOpen(market, 2, DUE))).toBe(1);
    expect(await inUnit(() => cases.closeOpen(market, 2, DUE))).toBe(0);
  });

  it('gives the may-sell contract the end of an open case that stops sales, and no other', async () => {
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
    const all: Id<'Seller'>[] = [];
    for (let i = 0; i < 6; i += 1) all.push(await approved());
    const [stops, reminds, ended, untold, checked] = all as [Id<'Seller'>, ...Id<'Seller'>[]];
    await inUnit(() => cases.add(market, caseOf(stops)));
    await inUnit(() => cases.add(market, caseOf(reminds!, { stops: false })));
    const over = caseOf(ended!);
    await inUnit(() => cases.add(market, over));
    await inUnit(() => cases.close(market, over, NOW));
    await inUnit(() => cases.add(market, caseOf(untold!, { toldAt: null })));
    await inUnit(() => cases.add(market, caseOf(checked!, { checking: true })));
    const read = await inUnit(() => facts.approvedSellingFacts(market, all));
    expect(all.map((sellerId) => read.get(sellerId)?.payoutAccountDueAt)).toEqual([
      ...[DUE, null, null, null, null, null],
    ]);
  });

  it('lets no role of the application change what a seller was told, or delete it', async () => {
    const sellerId = await newSeller();
    await inUnit(() => cases.add(market, caseOf(sellerId)));
    for (const change of [
      `UPDATE sellers.payout_account_cases SET due_at = now()`,
      `UPDATE sellers.payout_account_cases SET review_at = now()`,
      `UPDATE sellers.payout_account_cases SET opened_at = now()`,
      `DELETE FROM sellers.payout_account_cases`,
    ]) {
      await expect(app.query(`${change} WHERE seller_id = $1`, [sellerId])).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(app.query('TRUNCATE sellers.payout_account_cases')).rejects.toMatchObject({
      code: '42501',
    });
  });

  it.each([
    [`due_at = opened_at`, 'payout_account_cases_due_at_check'],
    [`review_at = due_at`, 'payout_account_cases_review_at_check'],
    [`reminded_at = opened_at - interval '1 hour'`, 'payout_account_cases_reminded_at_check'],
    [`stopped_notice_at = opened_at`, 'payout_account_cases_stopped_notice_at_check'],
    [`stopped_notice_at = due_at, told_at = NULL`, 'payout_account_cases_stop_was_told_check'],
    [`review_notice_at = review_at`, 'payout_account_cases_review_after_stop_check'],
    [
      `stopped_notice_at = due_at, review_notice_at = review_at, review_at = NULL`,
      'payout_account_cases_review_notice_at_check',
    ],
    [
      `stopped_notice_at = due_at, review_notice_at = due_at`,
      'payout_account_cases_review_notice_at_check',
    ],
  ])('refuses %s', async (set, constraint) => {
    const sellerId = await newSeller();
    await inUnit(() => cases.add(market, caseOf(sellerId)));
    await expect(
      owner.query(`UPDATE sellers.payout_account_cases SET ${set} WHERE seller_id = $1`, [
        sellerId,
      ]),
    ).rejects.toMatchObject({ constraint });
  });
});
