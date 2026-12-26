import { randomUUID } from 'node:crypto';
import { Temporal, ok } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type {
  ListPageQuery,
  ListedSeller,
} from '../../src/modules/sellers/application/ports/seller-list.repository';
import type { FileTab as ListTab, ListCursor } from '../../src/modules/sellers/domain/seller-list';
import type { SellerListOrder } from '../../src/modules/sellers/domain/seller-super-list';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaSellerListRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-list.repository';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { modelCount, modelPage } from '../support/seller-list-model';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sellersListOwnerTestDatabaseUrl, sellersListTestDatabaseUrl } from './test-database';

// The admin seller list on PostgreSQL (sellers data design 7 A3 to A7; slice 6), for both Market
// fixtures, as the application role: the three tabs and their order, keyset paging, the filters,
// the counts, the search ranges, the Market scope, and the partial index of A4 (migration 7).

const T0 = Temporal.Instant.from('2026-10-09T01:00:00Z');
const ACCOUNT = '01928a3c-0000-7000-8000-0000000000a1';
const envelope = (length: number): string => `v1.${'A'.repeat(length - 3)}`;
const at = (seconds: number): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(T0.epochMilliseconds + seconds * 1000);

const BASE: ListPageQuery = {
  kind: null,
  outsideArea: false,
  openAreaCodes: ['open'],
  areaCode: null,
  onlyIds: null,
  after: null,
  take: 50,
};

describe.each(TEST_MARKETS)('the admin seller list in market %s', (code) => {
  const market = marketOf(code);
  const other = otherMarketOf(code);
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let files: PrismaSellerFileRepository;
  let list: PrismaSellerListRepository;

  beforeAll(async () => {
    // Its own copy of the run database (global-setup.ts): the counts are of a whole Market, so a
    // seller file another spec file makes there between two reads would move them.
    db = createPersistence({ databaseUrl: sellersListTestDatabaseUrl() });
    files = new PrismaSellerFileRepository(db.service);
    list = new PrismaSellerListRepository(db.service);
    sql = new Client({ connectionString: sellersListTestDatabaseUrl() });
    owner = new Client({ connectionString: sellersListOwnerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await db.close();
  });

  const read = async <T>(work: () => Promise<T>, marketCode: string = code): Promise<T> => {
    const result = await db.unitOfWork.run(marketOf(marketCode), async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };

  /** A committed file in `marketCode`, created and last changed `seconds` after T0. */
  async function newFile(
    seconds: number,
    patch: {
      storeName?: string;
      complete?: boolean;
      address?: string | null;
      area?: string | null;
      marketCode?: string;
      slug?: string;
    } = {},
  ): Promise<Id<'Seller'>> {
    const marketCode = patch.marketCode ?? code;
    // A new millisecond for each id: a v7 id orders by time only across milliseconds.
    clock.advance(Temporal.Duration.from({ milliseconds: 2 }));
    const sellerId = ids.next<'Seller'>();
    const m = marketOf(marketCode);
    const created = await db.unitOfWork.run(m, async () =>
      ok(
        await files.addWithRoots(
          m,
          SellerFile.create({
            sellerId,
            marketId: m.marketId,
            origin: 'self',
            approvalRequiredAtRegistration: true,
            now: at(seconds),
          }),
        ),
      ),
    );
    if (!created.ok) throw new Error('unreachable');
    if (patch.storeName !== undefined) {
      await owner.query(
        'UPDATE sellers.seller_files SET store_name = $3, store_name_key = lower($3) WHERE market_id = $1 AND seller_id = $2',
        [marketCode, sellerId, patch.storeName],
      );
    }
    if (patch.complete === true) {
      await owner.query(
        'UPDATE sellers.seller_files SET draft_complete = true WHERE market_id = $1 AND seller_id = $2',
        [marketCode, sellerId],
      );
    }
    if (patch.address !== undefined || patch.area !== undefined) {
      await owner.query(
        'UPDATE sellers.seller_files SET address_ciphertext = $3, service_area_code = $4 WHERE market_id = $1 AND seller_id = $2',
        [marketCode, sellerId, patch.address ?? null, patch.area ?? null],
      );
    }
    if (patch.slug !== undefined) {
      await owner.query(
        `INSERT INTO sellers.shop_slugs (id, market_id, tenant_id, slug, seller_id, state, ever_public, held_at, version, created_at)
         VALUES ($1, $2, $3, $4, $5, 'held', false, $6, 1, $6)`,
        [randomUUID(), marketCode, m.tenantId, patch.slug, sellerId, at(seconds).toString()],
      );
    }
    madeHere.push(sellerId);
    return sellerId;
  }

  async function pending(
    sellerId: Id<'Seller'>,
    seconds: number,
    kind: 'onboarding' | 'identity-change' = 'onboarding',
    marketCode: string = code,
    dueSeconds: number | null = null,
  ): Promise<string> {
    const id = ids.next<'BusinessFileRevision'>();
    await owner.query(
      `INSERT INTO sellers.business_file_revisions
        (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
         content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
         register_outcome, register_mismatches, created_at, status_changed_at, review_due_at)
       VALUES ($1, $2, $3, $4, $5, 1, 'pending', 'seller', $6, $7, 1, $8, 'Australia/Brisbane', 'open',
               'not-performed', '{}', $9, $9, $10)`,
      [
        id,
        marketCode,
        marketOf(marketCode).tenantId,
        sellerId,
        kind,
        ACCOUNT,
        envelope(80),
        `hmac-sha256:${'1'.padStart(64, '0')}`,
        at(seconds).toString(),
        dueSeconds === null ? null : at(dueSeconds).toString(),
      ],
    );
    return id;
  }

  async function approve(sellerId: Id<'Seller'>, seconds: number): Promise<void> {
    const id = ids.next<'BusinessFileRevision'>();
    await owner.query(
      `INSERT INTO sellers.business_file_revisions
        (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
         content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
         register_outcome, register_mismatches, created_at, status_changed_at, decided_at)
       VALUES ($1, $2, $3, $4, 'onboarding', 1, 'approved', 'seller', $5, $6, 1, $7, 'Australia/Brisbane', 'open',
               'not-performed', '{}', $8, $8, $8)`,
      [
        id,
        code,
        market.tenantId,
        sellerId,
        ACCOUNT,
        envelope(80),
        `hmac-sha256:${'2'.padStart(64, '0')}`,
        at(seconds).toString(),
      ],
    );
    await owner.query(
      "UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Al Noor Grocer' WHERE market_id = $1 AND seller_id = $2",
      [code, sellerId, id],
    );
  }

  /**
   * The database is shared with the other spec files, so every page read is limited to the
   * sellers this test made (`onlyIds`, the same filter a search uses); the Market is still the
   * query's, so a foreign seller in the list stays out.
   */
  let madeHere: Id<'Seller'>[] = [];
  const q = (over: Partial<ListPageQuery> = {}): ListPageQuery => ({
    ...BASE,
    onlyIds: madeHere,
    ...over,
  });
  /** A name prefix no other file uses, so a search finds only this test's sellers. */
  const tag = `list${randomUUID().slice(0, 8)}`;

  const idsOf = (rows: readonly ListedSeller[]) => rows.map((row) => row.sellerId);

  beforeEach(() => {
    madeHere = [];
  });

  describe('awaiting review', () => {
    it('lists pending submissions oldest first, filters by kind, and pages by keyset', async () => {
      const a = await newFile(1, { storeName: 'Alpha' });
      const b = await newFile(2, { storeName: 'Bravo' });
      const c = await newFile(3, { storeName: 'Charlie' });
      await newFile(4);
      await pending(c, 30);
      const revisionB = await pending(b, 20, 'identity-change');
      await pending(a, 10);

      const all = await read(() => list.awaitingReview(market, q()));
      const changes = await read(() => list.awaitingReview(market, q({ kind: 'identity-change' })));
      const first = await read(() => list.awaitingReview(market, q({ take: 2 })));
      const second = await read(() =>
        list.awaitingReview(market, {
          ...q(),
          after: {
            tab: 'awaiting-review',
            createdAt: first[1]!.pending!.submittedAt,
            revisionId: first[1]!.pending!.revisionId,
          },
        }),
      );

      expect(idsOf(all)).toEqual([a, b, c]);
      expect(all[0]).toMatchObject({
        storeName: 'Alpha',
        origin: 'self',
        hasApprovedRevision: false,
        pending: { kind: 'onboarding', revisionNo: 1, submittedAt: at(10) },
      });
      expect(idsOf(changes)).toEqual([b]);
      expect(changes[0]!.pending!.revisionId).toBe(revisionB);
      expect(idsOf(first)).toEqual([a, b]);
      expect(idsOf(second)).toEqual([c]);
    });

    it('puts the one to be answered soonest first in the super list, and one without a time before it', async () => {
      const [later, sooner, tied, none, older] = [
        await newFile(1),
        await newFile(2),
        await newFile(3),
        await newFile(4),
        await newFile(5),
      ];
      // `sooner` was sent last: an admin made the time shorter meanwhile.
      await pending(later, 10, 'onboarding', code, 500);
      await pending(sooner, 40, 'onboarding', code, 300);
      await pending(tied, 20, 'onboarding', code, 500);
      await pending(none, 50);
      await pending(older, 5);
      const inOrder = (direction: 'asc' | 'desc') =>
        read(() => list.awaitingReview(market, q({ order: { key: 'queue', direction } })));

      const soonest = await inOrder('asc');

      expect(idsOf(soonest)).toEqual([older, none, sooner, later, tied]);
      expect(soonest.map((row) => row.pending!.reviewDueAt?.toString() ?? null)).toEqual(
        [null, null, 300, 500, 500].map((due) => (due === null ? null : at(due).toString())),
      );
      expect(idsOf(await inOrder('desc'))).toEqual([tied, later, sooner, none, older]);
      const paged = [];
      for (const offset of [0, 2, 4]) {
        const order = { key: 'queue', direction: 'asc' } as const;
        paged.push(
          ...(await read(() => list.awaitingReview(market, q({ order, offset, take: 2 })))),
        );
      }
      expect(idsOf(paged)).toEqual(idsOf(soonest));
      const page = await read(() => list.all(market, q()));
      expect(page.find((row) => row.sellerId === sooner)!.pending!.reviewDueAt).toEqual(at(300));
    });

    it('never lists a submission of another Market', async () => {
      const mine = await newFile(1);
      await pending(mine, 10);
      const foreign = await newFile(2, { marketCode: other });
      await pending(foreign, 11, 'onboarding', other);

      const rows = await read(() => list.awaitingReview(market, q()));
      const theirs = await read(() => list.awaitingReview(marketOf(other), q()), other);

      expect(idsOf(rows)).toEqual([mine]);
      expect(idsOf(theirs)).toEqual([foreign]);
    });
  });

  describe('incomplete', () => {
    it('lists never-approved files with an incomplete draft and no pending submission, newest change first', async () => {
      const old = await newFile(1);
      const recent = await newFile(5);
      const complete = await newFile(3, { complete: true });
      const submitted = await newFile(4);
      await pending(submitted, 40);
      const approved = await newFile(6);
      await approve(approved, 60);

      const rows = await read(() => list.incomplete(market, q()));

      expect(idsOf(rows)).toEqual([recent, old]);
      expect(idsOf(rows)).not.toContain(complete);
      expect(idsOf(rows)).not.toContain(submitted);
      expect(idsOf(rows)).not.toContain(approved);
    });

    it('pages by keyset on (last change, seller id) and ties break on the id', async () => {
      const tie1 = await newFile(5);
      const tie2 = await newFile(5);
      const older = await newFile(1);

      const first = await read(() => list.incomplete(market, q({ take: 2 })));
      const second = await read(() =>
        list.incomplete(market, {
          ...q(),
          after: {
            tab: 'incomplete',
            changedAt: first[1]!.lastChangedAt,
            sellerId: first[1]!.sellerId,
          },
        }),
      );

      expect(idsOf(first)).toEqual([tie2, tie1]);
      expect(idsOf(second)).toEqual([older]);
    });

    it('filters on an address outside every area that takes new sellers', async () => {
      const inside = await newFile(1, { address: envelope(60), area: 'open' });
      const closed = await newFile(2, { address: envelope(60), area: 'closed' });
      const noArea = await newFile(3, { address: envelope(60), area: null });
      const noAddress = await newFile(4);

      const outside = await read(() => list.incomplete(market, q({ outsideArea: true })));
      const everyone = await read(() => list.incomplete(market, q()));

      expect(idsOf(outside)).toEqual([noArea, closed]);
      expect(new Set(idsOf(everyone))).toEqual(new Set([inside, closed, noArea, noAddress]));
      expect(everyone.find((row) => row.sellerId === inside)).toMatchObject({
        hasAddress: true,
        serviceAreaCode: 'open',
      });
      expect(everyone.find((row) => row.sellerId === noAddress)?.hasAddress).toBe(false);
    });

    it('filters every file tab by service area', async () => {
      const inOpen = await newFile(1, { address: envelope(60), area: 'open' });
      const inClosed = await newFile(2, { address: envelope(60), area: 'closed' });

      const incomplete = await read(() => list.incomplete(market, q({ areaCode: 'closed' })));
      const all = await read(() => list.all(market, q({ areaCode: 'open' })));
      const none = await read(() => list.all(market, q({ areaCode: 'nowhere' })));

      expect(idsOf(incomplete)).toEqual([inClosed]);
      expect(idsOf(all)).toEqual([inOpen]);
      expect(none).toEqual([]);
    });

    it('filters every file tab by business activity or by none, and reads the main activity', async () => {
      const carrier = await newFile(1, { address: envelope(60), area: 'open' });
      const bare = await newFile(2, { address: envelope(60), area: 'open' });
      const extraOnly = await newFile(3, { address: envelope(60), area: 'open' });
      const [butcher, bakery] = [randomUUID(), randomUUID()];
      const assign = (sellerId: string, activityId: string, isMain: boolean) =>
        owner.query(
          `INSERT INTO sellers.seller_business_activities
             (market_id, tenant_id, seller_id, activity_id, is_main, assigned_by, assigned_at)
           SELECT market_id, tenant_id, seller_id, $3, $4, $5, now()
             FROM sellers.seller_files WHERE market_id = $1 AND seller_id = $2`,
          [code, sellerId, activityId, isMain, ACCOUNT],
        );
      await assign(carrier, butcher, true);
      await assign(carrier, bakery, false);
      await assign(extraOnly, bakery, false);

      const withButcher = await read(() => list.all(market, q({ activityId: butcher })));
      const withBakery = await read(() => list.incomplete(market, q({ activityId: bakery })));
      const none = await read(() => list.all(market, q({ activityId: 'none' })));
      expect(idsOf(withButcher)).toEqual([carrier]);
      expect(withButcher[0]).toMatchObject({ mainActivityId: butcher, activityCount: 2 });
      expect(idsOf(withBakery).sort()).toEqual([carrier, extraOnly].sort());
      expect(withBakery.find((row) => row.sellerId === extraOnly)).toMatchObject({
        mainActivityId: null,
        activityCount: 1,
      });
      expect(idsOf(none)).toEqual([bare]);
      expect(await read(() => list.countMatching(market, 'all', q({ activityId: 'none' })))).toBe(
        1,
      );
      expect(await read(() => list.countMatching(market, 'all', q({ activityId: bakery })))).toBe(
        2,
      );
      madeHere = [];
      await owner.query(
        'DELETE FROM sellers.seller_business_activities WHERE market_id = $1 AND seller_id = ANY($2)',
        [code, [carrier, bare, extraOnly]],
      );
    });

    it('uses the partial index of migration 7 (data design A4)', async () => {
      await newFile(1);
      const plan = await owner.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT seller_id FROM sellers.seller_files
          WHERE market_id = $1 AND approved_revision_id IS NULL AND draft_complete = false
          ORDER BY last_changed_at DESC, seller_id DESC LIMIT 26`,
        [code],
      );

      // A small table prefers a sequential scan or a sort; with both off the only way to read
      // this order is the partial index, backwards, which proves the index serves A4.
      await owner.query('SET enable_seqscan = off');
      await owner.query('SET enable_sort = off');
      const forced = await owner.query<{ 'QUERY PLAN': string }>(
        `EXPLAIN SELECT seller_id FROM sellers.seller_files
          WHERE market_id = $1 AND approved_revision_id IS NULL AND draft_complete = false
          ORDER BY last_changed_at DESC, seller_id DESC LIMIT 26`,
        [code],
      );
      await owner.query('RESET enable_seqscan');
      await owner.query('RESET enable_sort');
      const text = forced.rows.map((row) => row['QUERY PLAN']).join('\n');
      expect(plan.rows.length).toBeGreaterThan(0);
      expect(text).toContain('seller_files_market_id_last_changed_at_seller_id_unapproved_idx');
      expect(text).toContain('Backward');
    });
  });

  /** A reviewer asked for changes on the seller's newest application (ADR-0071 decision 1). */
  async function askChanges(sellerId: Id<'Seller'>, seconds: number): Promise<void> {
    const revisionId = await pending(sellerId, seconds);
    await owner.query(
      "UPDATE sellers.business_file_revisions SET status = 'changes-requested', revision_no = 90 WHERE id = $1",
      [revisionId],
    );
    await owner.query(
      'UPDATE sellers.seller_files SET changes_revision_id = $3 WHERE market_id = $1 AND seller_id = $2',
      [code, sellerId, revisionId],
    );
  }

  describe('changes needed', () => {
    it('lists asked sellers with nothing waiting, newest first, by keyset, and takes them out of incomplete', async () => {
      const before = await read(() => list.counts(market));
      const first = await newFile(1);
      const second = await newFile(2, { complete: true });
      const third = await newFile(3);
      const sentAgain = await newFile(4);
      const draft = await newFile(5);
      for (const seller of [first, second, third, sentAgain]) await askChanges(seller, 10);
      await pending(sentAgain, 20);

      const page1 = await read(() => list.changesNeeded(market, q({ take: 2 })));
      const page2 = await read(() =>
        list.changesNeeded(
          market,
          q({ after: { tab: 'changes-needed', sellerId: page1[1]!.sellerId } }),
        ),
      );
      const incomplete = await read(() => list.incomplete(market, q()));
      const after = await read(() => list.counts(market));

      expect(idsOf(page1)).toEqual([third, second]);
      expect(idsOf(page2)).toEqual([first]);
      expect(page1[0]).toMatchObject({ changesRequested: true, pending: null });
      expect(idsOf(incomplete)).toEqual([draft]);
      expect(after.changesNeeded - before.changesNeeded).toBe(3);
      expect(after.incomplete - before.incomplete).toBe(1);
      expect(idsOf(await read(() => list.changesNeeded(marketOf(other), q()), other))).toEqual([]);
    });
  });

  describe('all', () => {
    it('lists every file newest first, pages by id, and adds the held slug', async () => {
      const first = await newFile(1, { slug: `first-${tag.toLowerCase()}` });
      const second = await newFile(2);
      const third = await newFile(3);
      await newFile(9, { marketCode: other });

      const page1 = await read(() => list.all(market, q({ take: 2 })));
      const page2 = await read(() =>
        list.all(market, q({ after: { tab: 'all', sellerId: page1[1]!.sellerId } })),
      );

      expect(idsOf(page1)).toEqual([third, second]);
      expect(idsOf(page2)).toEqual([first]);
      expect(page2[0]).toMatchObject({ heldSlug: `first-${tag.toLowerCase()}` });
      expect(page1[0]!.heldSlug).toBeNull();
    });

    it('restricts to the ids a search named, still inside the Market', async () => {
      const wanted = await newFile(1);
      await newFile(2);
      const foreign = await newFile(3, { marketCode: other });

      const rows = await read(() => list.all(market, q({ onlyIds: [wanted, foreign] })));

      expect(idsOf(rows)).toEqual([wanted]);
    });
  });

  // Paging to exhaustion with the same rule as the use case: ask for limit + 1, keep limit, and
  // the cursor is the last row kept (AC 17: no row twice, none lost; UX 8.2: stable order).
  const cursorOf = (tab: ListTab, last: ListedSeller): ListCursor =>
    tab === 'all' || tab === 'changes-needed'
      ? { tab, sellerId: last.sellerId }
      : tab === 'incomplete'
        ? { tab, changedAt: last.lastChangedAt, sellerId: last.sellerId }
        : {
            tab,
            createdAt: last.pending!.submittedAt,
            revisionId: last.pending!.revisionId,
          };

  async function walk(
    tab: ListTab,
    limit: number,
    over: Partial<ListPageQuery> = {},
  ): Promise<{ pages: ListedSeller[][]; more: boolean[] }> {
    const pages: ListedSeller[][] = [];
    const more: boolean[] = [];
    let after: ListCursor | null = null;
    for (let guard = 0; guard < 20; guard += 1) {
      const query = q({ ...over, after, take: limit + 1 });
      const rows: readonly ListedSeller[] = await read(() =>
        tab === 'all'
          ? list.all(market, query)
          : tab === 'incomplete'
            ? list.incomplete(market, query)
            : list.awaitingReview(market, query),
      );
      const hasMore = rows.length > limit;
      const kept = rows.slice(0, limit);
      pages.push([...kept]);
      more.push(hasMore);
      if (!hasMore) return { pages, more };
      after = cursorOf(tab, kept[kept.length - 1]!);
    }
    throw new Error('the walk did not end');
  }

  describe('keyset walks (AC 17, UX 8.2)', () => {
    it('awaiting review: submissions at the same instant straddling a page boundary are neither repeated nor lost', async () => {
      const sellers = [] as Id<'Seller'>[];
      for (let n = 0; n < 5; n += 1) sellers.push(await newFile(n + 1));
      // Four submissions at the very same instant, one earlier, one later: the boundary of a
      // page of two falls inside the tie.
      const early = await pending(sellers[0]!, 5);
      const tied = [
        await pending(sellers[1]!, 10),
        await pending(sellers[2]!, 10),
        await pending(sellers[3]!, 10),
      ];
      const late = await pending(sellers[4]!, 20);
      const expected = [early, ...[...tied].sort(), late];

      const { pages, more } = await walk('awaiting-review', 2);

      const seen = pages.flat().map((row) => row.pending!.revisionId as string);
      expect(seen).toEqual(expected);
      expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
      expect(more).toEqual([true, true, false]);
      expect(new Set(seen).size).toBe(seen.length);
    });

    it.each([
      ['all', 7, 3],
      ['incomplete', 7, 3],
      ['awaiting-review', 7, 3],
    ] as const)(
      '%s: %i rows with ties walk in disjoint pages of %i whose union is the whole list',
      async (tab, total, limit) => {
        const made: Id<'Seller'>[] = [];
        for (let n = 0; n < total; n += 1) {
          // Pairs share an instant: the tie-break decides the order inside each pair.
          made.push(await newFile(1 + Math.floor(n / 2)));
        }
        if (tab === 'awaiting-review') {
          for (const [n, seller] of made.entries()) await pending(seller, 10 + Math.floor(n / 3));
        }

        const { pages, more } = await walk(tab, limit);
        const whole = await read(() => {
          const query = q({ take: 50 });
          return tab === 'all'
            ? list.all(market, query)
            : tab === 'incomplete'
              ? list.incomplete(market, query)
              : list.awaitingReview(market, query);
        });

        expect(pages.length).toBeGreaterThan(2);
        const flat = pages.flat().map((row) => row.sellerId);
        // Disjoint pages ...
        expect(new Set(flat).size).toBe(flat.length);
        // ... whose union, in order, is the full list and every seller made.
        expect(flat).toEqual(idsOf(whole));
        expect([...flat].sort()).toEqual([...made].sort());
        expect(more.slice(0, -1).every(Boolean)).toBe(true);
        expect(more[more.length - 1]).toBe(false);
      },
    );

    it('limit + 1: a full last page reports no next, a page with one more row reports one', async () => {
      for (let n = 0; n < 4; n += 1) await newFile(n + 1);

      const exact = await walk('all', 4);
      const one = await walk('all', 1);
      const max = await walk('all', 50);

      expect(exact.pages.map((page) => page.length)).toEqual([4]);
      expect(exact.more).toEqual([false]);
      expect(one.pages.map((page) => page.length)).toEqual([1, 1, 1, 1]);
      expect(one.more).toEqual([true, true, true, false]);
      expect(max.pages.map((page) => page.length)).toEqual([4]);
    });

    it('a search restriction and a cursor together keep the page inside the named sellers', async () => {
      const named: Id<'Seller'>[] = [];
      for (let n = 0; n < 5; n += 1) named.push(await newFile(n + 1));
      await newFile(9);

      const { pages } = await walk('all', 2, { onlyIds: named });

      expect(
        pages
          .flat()
          .map((row) => row.sellerId)
          .sort(),
      ).toEqual([...named].sort());
      expect(pages.map((page) => page.length)).toEqual([2, 2, 1]);
    });
  });

  describe('counts', () => {
    it('counts the tabs of the Market only: the difference this test makes', async () => {
      const before = await read(() => list.counts(market));
      const a = await newFile(1);
      const b = await newFile(2);
      await newFile(3);
      await newFile(4, { complete: true });
      await pending(a, 10);
      await pending(b, 11, 'identity-change');
      await newFile(5, { marketCode: other });

      const after = await read(() => list.counts(market));

      expect({
        onboarding: after.awaitingReview.onboarding - before.awaitingReview.onboarding,
        identityChange: after.awaitingReview.identityChange - before.awaitingReview.identityChange,
        incomplete: after.incomplete - before.incomplete,
        all: after.all - before.all,
      }).toEqual({ onboarding: 1, identityChange: 1, incomplete: 1, all: 4 });
    });
  });

  describe('search candidates', () => {
    const slugTag = tag.toLowerCase();

    it('matches a store-name prefix and a held-slug prefix, only in the Market', async () => {
      const byName = await newFile(1, { storeName: `${slugTag} noor grocer` });
      const bySlug = await newFile(2, { storeName: 'zed', slug: `${slugTag}-amin-foods` });
      await newFile(3, { storeName: 'bravo', slug: 'bravo-shop' });
      await newFile(4, { storeName: `${slugTag} noor other market`, marketCode: other });

      const name = await read(() =>
        list.searchCandidates(market, { nameKey: `${slugTag} no`, slug: null }, 10),
      );
      const both = await read(() =>
        list.searchCandidates(market, { nameKey: `${slugTag}-`, slug: `${slugTag}-` }, 10),
      );
      const none = await read(() =>
        list.searchCandidates(market, { nameKey: `${slugTag}zzz`, slug: `${slugTag}zzz` }, 10),
      );

      expect(name).toEqual({ ids: [byName], overflow: false });
      expect(both).toEqual({ ids: [bySlug], overflow: false });
      expect(none).toEqual({ ids: [], overflow: false });
    });

    it('reports overflow instead of cutting silently when the term names more than the cap', async () => {
      await newFile(1, { storeName: `${slugTag} cap one` });
      await newFile(2, { storeName: `${slugTag} cap two` });
      await newFile(3, { storeName: `${slugTag} cap three` });

      const result = await read(() =>
        list.searchCandidates(market, { nameKey: `${slugTag} cap`, slug: null }, 2),
      );

      expect(result.overflow).toBe(true);
      expect(result.ids).toHaveLength(2);
    });

    it('does not treat LIKE wildcards in the term as wildcards', async () => {
      await newFile(1, { storeName: `${slugTag} abc` });

      const result = await read(() =>
        list.searchCandidates(market, { nameKey: `${slugTag} a%`, slug: null }, 10),
      );

      expect(result.ids).toEqual([]);
    });
  });
  // The super list (list 15): the same tabs read by OFFSET in either order, and the filtered
  // count, against the naive in-memory model of test/support/seller-list-model.ts.
  describe('order, OFFSET and count of the super list (list 15)', () => {
    const ORDERS: readonly SellerListOrder[] = [
      { key: 'queue', direction: 'asc' },
      { key: 'queue', direction: 'desc' },
      { key: 'name', direction: 'asc' },
      { key: 'name', direction: 'desc' },
    ];

    /** Files with ties on every order key, nameless files, pending, approved and complete ones. */
    async function seed(): Promise<void> {
      const twinA = await newFile(3, { storeName: 'Twin', address: envelope(60), area: 'open' });
      const twinB = await newFile(3, { storeName: 'twin', address: envelope(60), area: 'closed' });
      const nameless = await newFile(1);
      const namelessToo = await newFile(1, { address: envelope(60), area: null });
      const alpha = await newFile(2, {
        storeName: 'alpha',
        slug: `alpha-${randomUUID().slice(0, 8)}`,
      });
      const beta = await newFile(5, { storeName: 'Beta', area: 'open' });
      const done = await newFile(4, { storeName: 'Done', complete: true });
      const approved = await newFile(6, { storeName: 'Approved' });
      const zed = await newFile(7, { storeName: 'zed', address: envelope(60), area: 'closed' });
      await approve(approved, 60);
      // Two submissions at the same instant, one earlier, one later; both kinds.
      await pending(alpha, 20);
      await pending(beta, 20, 'identity-change');
      await askChanges(done, 5);
      await pending(done, 10);
      await pending(namelessToo, 30);
      await askChanges(nameless, 15);
      await askChanges(zed, 15);
      void [twinA, twinB];
    }

    const FILTERS: readonly (readonly [ListTab, Partial<ListPageQuery>])[] = [
      ['all', {}],
      ['all', { areaCode: 'open' }],
      ['incomplete', {}],
      ['incomplete', { outsideArea: true }],
      ['incomplete', { areaCode: 'closed' }],
      ['changes-needed', {}],
      ['changes-needed', { areaCode: 'closed' }],
      ['awaiting-review', {}],
      ['awaiting-review', { kind: 'onboarding' }],
      ['awaiting-review', { areaCode: 'open' }],
    ];

    const readTab = (tab: ListTab, query: ListPageQuery) =>
      read(() =>
        tab === 'all'
          ? list.all(market, query)
          : tab === 'incomplete'
            ? list.incomplete(market, query)
            : tab === 'changes-needed'
              ? list.changesNeeded(market, query)
              : list.awaitingReview(market, query),
      );

    it.each(FILTERS)(
      '%s %j: every order, both directions, paged by OFFSET, matches the model; the count too',
      async (tab, filter) => {
        await seed();
        // The model's input: every file this test made, as the list reads it.
        const rows = await read(() => list.all(market, q({ take: 100 })));
        expect(rows).toHaveLength(9);

        const counted = await read(() => list.countMatching(market, tab, q(filter)));
        expect(counted).toBe(modelCount(tab, rows, q(filter)));
        expect(counted).toBeGreaterThan(0);

        for (const order of ORDERS) {
          const expected = modelPage(tab, rows, q({ ...filter, order, offset: 0, take: 100 }));
          const pages: string[][] = [];
          for (let offset = 0; offset <= expected.length; offset += 2) {
            const page = await readTab(tab, q({ ...filter, order, offset, take: 2 }));
            pages.push(idsOf(page));
          }
          expect([order, pages.flat()]).toEqual([order, idsOf(expected)]);
          // The last read past the end is empty, and no page holds more than asked.
          expect(pages[pages.length - 1]).toEqual(
            expected.length % 2 === 0 ? [] : [expected[expected.length - 1]!.sellerId],
          );
          expect(pages.every((page) => page.length <= 2)).toBe(true);
        }
      },
    );

    it('keeps a nameless file after every name A to Z, and before them Z to A', async () => {
      const named = await newFile(1, { storeName: 'middle' });
      const nameless = await newFile(2);
      const first = await newFile(3, { storeName: 'aaa' });

      const asc = await read(() =>
        list.all(market, q({ order: { key: 'name', direction: 'asc' } })),
      );
      const desc = await read(() =>
        list.all(market, q({ order: { key: 'name', direction: 'desc' } })),
      );

      expect(idsOf(asc)).toEqual([first, named, nameless]);
      expect(idsOf(desc)).toEqual([nameless, named, first]);
    });

    it('counts and pages a Market only, whatever the other Market holds', async () => {
      const mine = await newFile(1);
      await pending(mine, 10);
      const foreign = await newFile(2, { marketCode: other });
      await pending(foreign, 11, 'onboarding', other);
      const both = { onlyIds: [mine, foreign] };

      for (const tab of ['all', 'awaiting-review'] as const) {
        expect(await read(() => list.countMatching(market, tab, q(both)))).toBe(1);
        expect(
          idsOf(await readTab(tab, q({ ...both, order: { key: 'queue', direction: 'asc' } }))),
        ).toEqual([mine]);
      }
    });

    it('leaves the keyset reads of the older list as they were when no order is given', async () => {
      const a = await newFile(1);
      const b = await newFile(2);
      // An offset without an order is not read: the keyset list never skips rows.
      const rows = await read(() => list.all(market, q({ offset: 1 })));
      expect(idsOf(rows)).toEqual([b, a]);
    });
  });
});
