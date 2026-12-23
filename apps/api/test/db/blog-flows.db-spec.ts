import { randomBytes, randomUUID } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { BLOG_EVENTS } from '../../src/modules/blog/domain/events';
import { PrismaBlogRepository } from '../../src/modules/blog/infrastructure/prisma-blog.repository';
import { PrismaAdminPostListReader } from '../../src/modules/blog/infrastructure/prisma-admin-post-list.reader';
import { EventCatalogue } from '../../src/platform/events/event-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { SystemClock } from '../../src/platform/clock/system-clock';
import { PrismaOutboxWriterFactory } from '../../src/platform/persistence/outbox/prisma-outbox-writer';
import {
  aCategory,
  approvedNews,
  content,
  createNews,
  eventDetails,
  EVERYTHING,
  liveNews,
  PUBLISHER,
  refusal,
  REVIEWER,
  SELLER_KEYS,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../support/blog-fixtures';
import { blogHarness, BRAND_A, PRODUCT_A, quietLogs } from '../support/blog-harness';
import type { AdminCategoryView } from '../../src/modules/blog/application/taxonomy-flow';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, modelMap, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The blog use cases behind the real gate against the real tables, the real unit of work and the
// real outbox, in both Market fixtures: the lifecycle with its version pointers and partial
// uniques, a live post replaced by a newer version, the redirect of a renamed slug, pause and
// 410, the scheduled publish (once, idempotent), the seller quota under parallel submits, the
// live event status, the numbering of the outbox events and the wall between Markets. The rules
// themselves are in the in-memory specs under src/modules/blog; this is what only a database shows.

quietLogs();

type Row = Record<string, unknown>;

describe.each(TEST_MARKETS)('blog flows in market %s (database)', (code) => {
  let db: Persistence;
  let sql: Client;
  let h: ReturnType<typeof makeHarness>;

  const makeHarness = () => {
    const catalogue = new EventCatalogue();
    catalogue.register('blog', BLOG_EVENTS);
    catalogue.seal();
    const ids = new UuidV7IdGenerator(new SystemClock());
    return blogHarness(code, {
      posts: new PrismaBlogRepository(db.service),
      list: new PrismaAdminPostListReader(db.service),
      unitOfWork: db.unitOfWork,
      ids,
      outbox: new PrismaOutboxWriterFactory(
        modelOf(),
        db.service,
        catalogue,
        ids,
        NO_PERMISSION_KEYS,
      ).forModule('blog'),
    });
  };
  const modelOf = () => modelMap;

  beforeAll(async () => {
    db = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  beforeEach(() => {
    h = makeHarness();
  });

  const writer = () => h.admin('writer', WRITER);
  const reviewer = () => h.admin('reviewer', REVIEWER);
  const publisher = () => h.admin('publisher', PUBLISHER);
  const category = () => aCategory(h, `c-${randomBytes(6).toString('hex')}`);
  const rows = async (text: string, params: unknown[]): Promise<Row[]> =>
    (await sql.query<Row>(text, params)).rows;
  const one = async (text: string, params: unknown[]): Promise<Row> => {
    const [first] = await rows(text, params);
    if (first === undefined) throw new Error('no row');
    return first;
  };
  const eventTypes = async (postId: string) =>
    (
      await rows(
        `SELECT type, aggregate_version FROM blog.outbox WHERE aggregate_id = $1 ORDER BY aggregate_version`,
        [postId],
      )
    ).map((r) => String(r.type));

  it('takes a post from draft to live and writes one numbered event per step', async () => {
    const cat = await category();
    const created = await createNews(h, writer(), cat, 'Eid gifts');
    unwrap(await h.cases.submitPost.execute(writer(), { post: created.id }));
    unwrap(
      await h.cases.approvePost.execute(reviewer(), { post: created.id, body: { versionNo: 1 } }),
    );
    expect(
      refusal(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: created.slug })).code,
    ).toBe('blog.not-found');
    const live = unwrap(
      await h.cases.publishPost.execute(publisher(), { post: created.id, body: { versionNo: 1 } }),
    );
    expect(live).toMatchObject({ status: 'published', open: null });
    expect(live.live).toMatchObject({ versionNo: 1, state: 'live' });

    const answer = unwrap(
      await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: created.slug }),
    );
    expect(answer).toMatchObject({ kind: 'post', post: { slug: created.slug } });
    const list = unwrap(await h.cases.viewPublishedPosts.execute(h.anonymous(), {}));
    expect(list.items.map((i) => i.slug)).toContain(created.slug);

    const types = await eventTypes(created.id);
    expect(types).toEqual([
      'blog.post-submitted.v1',
      'blog.post-approved.v1',
      'blog.post-published.v1',
    ]);
    const row = await one(
      `SELECT status, live_version_id, draft_version_id, row_version FROM blog.posts WHERE id = $1`,
      [created.id],
    );
    expect(row.status).toBe('published');
    expect(row.draft_version_id).toBeNull();
    expect(row.row_version).toBeGreaterThanOrEqual(3);
    const states = await rows(
      `SELECT version_no, state FROM blog.post_versions WHERE post_id = $1 ORDER BY version_no`,
      [created.id],
    );
    expect(states).toEqual([{ version_no: 1, state: 'live' }]);
  });

  it('replaces a live version by a newer one: the old one is retired, buyers never see a gap', async () => {
    const cat = await category();
    const live = await liveNews(h, cat, 'First wording');
    const edited = unwrap(
      await h.cases.updateDraft.execute(writer(), {
        post: live.id,
        body: {
          baseRowVersion: await h.base(live.id),
          content: content({ categoryId: cat, title: 'Second wording' }),
        },
      }),
    );
    expect(edited.open).toMatchObject({ versionNo: 2, state: 'draft' });
    expect(
      unwrap(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: live.slug })),
    ).toMatchObject({ post: { title: 'First wording' } });
    unwrap(await h.cases.submitPost.execute(writer(), { post: live.id }));
    unwrap(
      await h.cases.approvePost.execute(reviewer(), { post: live.id, body: { versionNo: 2 } }),
    );
    unwrap(
      await h.cases.publishPost.execute(publisher(), { post: live.id, body: { versionNo: 2 } }),
    );
    expect(
      unwrap(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: live.slug })),
    ).toMatchObject({ post: { title: 'Second wording' } });
    const states = await rows(
      `SELECT version_no, state FROM blog.post_versions WHERE post_id = $1 ORDER BY version_no`,
      [live.id],
    );
    expect(states).toEqual([
      { version_no: 1, state: 'retired' },
      { version_no: 2, state: 'live' },
    ]);
  });

  it('refuses a draft save over a newer row version and changes nothing (blog upgrade 3.3)', async () => {
    const cat = await category();
    const post = await createNews(h, writer(), cat);
    const first = unwrap(
      await h.cases.updateDraft.execute(writer(), {
        post: post.id,
        body: {
          baseRowVersion: post.rowVersion,
          content: content({ categoryId: cat, title: 'Tab one' }),
        },
      }),
    );
    expect(first.rowVersion).toBe(post.rowVersion + 1);
    expect(
      refusal(
        await h.cases.updateDraft.execute(writer(), {
          post: post.id,
          body: {
            baseRowVersion: post.rowVersion,
            content: content({ categoryId: cat, title: 'Tab two' }),
          },
        }),
      ),
    ).toEqual({ code: 'conflict.stale' });
    const row = await one(
      'SELECT row_version, (SELECT title FROM blog.post_versions v WHERE v.id = p.draft_version_id) AS title FROM blog.posts p WHERE id = $1',
      [post.id],
    );
    expect(row).toEqual({ row_version: first.rowVersion, title: 'Tab one' });
  });

  it('keeps the old address as a redirect and answers 410 once the post is paused, then resumes', async () => {
    const cat = await category();
    const live = await liveNews(h, cat, 'Seasonal picks');
    const renamed = unwrap(
      await h.cases.renamePostSlug.execute(publisher(), {
        post: live.id,
        body: { slug: `renamed-${randomBytes(4).toString('hex')}` },
      }),
    );
    expect(
      unwrap(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: live.slug })),
    ).toEqual({ kind: 'redirect', slug: renamed.slug });
    // Another post cannot take the old address, whether renamed or created.
    const other = await createNews(h, writer(), cat, 'Another piece');
    expect(
      refusal(
        await h.cases.updateDraft.execute(writer(), {
          post: other.id,
          body: {
            baseRowVersion: await h.base(other.id),
            content: content({ categoryId: cat }),
            slug: live.slug,
          },
        }),
      ).code,
    ).toBe('blog.slug-taken');

    const pauser = h.admin('pauser', ['blog.post.pause']);
    unwrap(
      await h.cases.pausePost.execute(pauser, { post: live.id, body: { reason: 'Wrong price' } }),
    );
    for (const slug of [live.slug, renamed.slug]) {
      expect(refusal(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug })).code).toBe(
        'blog.gone',
      );
    }
    unwrap(await h.cases.resumePost.execute(publisher(), { post: live.id }));
    expect(
      unwrap(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: renamed.slug })),
    ).toMatchObject({ kind: 'post' });
  });

  it('publishes at the scheduled time once, and repeated or parallel runs change nothing more', async () => {
    const cat = await category();
    const approved = await approvedNews(h, cat, 'Scheduled piece');
    const when = h.clock.now().add({ hours: 2 });
    unwrap(
      await h.cases.schedulePost.execute(publisher(), {
        post: approved.id,
        body: { versionNo: 1, scheduledAt: when.toString() },
      }),
    );
    // Other posts of this Market share the database: assert on this post only.
    const state = () =>
      one(
        `SELECT p.status, p.live_version_id, p.scheduled_at, p.scheduled_by, v.published_by
           FROM blog.posts p LEFT JOIN blog.post_versions v
             ON v.market_id = p.market_id AND v.id = p.live_version_id
          WHERE p.id = $1`,
        [approved.id],
      );
    const scheduler = publisher().actor;
    const schedulerId = scheduler.kind === 'authenticated' ? scheduler.accountId : null;
    await h.cases.publishDue.execute(h.system(), undefined);
    expect(await state()).toMatchObject({ status: 'scheduled', live_version_id: null });
    h.clock.advance(Temporal.Duration.from({ hours: 2, minutes: 1 }));
    const runs = await Promise.all([
      h.cases.publishDue.execute(h.system(), undefined),
      h.cases.publishDue.execute(h.system(), undefined),
      h.cases.publishDue.execute(h.system(), undefined),
    ]);
    for (const run of runs) unwrap(run);
    unwrap(await h.cases.publishDue.execute(h.system(), undefined));
    const after = await state();
    expect(after).toMatchObject({
      status: 'published',
      live_version_id: approved.open?.id,
      scheduled_at: null,
      scheduled_by: null,
    });
    // The publisher of record is the admin who set the schedule.
    expect(after.published_by).toBe(schedulerId);
    expect(
      (await eventTypes(approved.id)).filter((t) => t === 'blog.post-published.v1'),
    ).toHaveLength(1);
    expect(
      unwrap(await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: approved.slug })),
    ).toMatchObject({ kind: 'post' });
  });

  it('changes the status of a live event at once and lists upcoming events', async () => {
    const cat = await category();
    const created = unwrap(
      await h.cases.createPost.execute(writer(), {
        body: {
          kind: 'event',
          content: content({ categoryId: cat, title: 'Open day', event: eventDetails(h) }),
        },
      }),
    );
    unwrap(await h.cases.submitPost.execute(writer(), { post: created.id }));
    unwrap(
      await h.cases.approvePost.execute(reviewer(), { post: created.id, body: { versionNo: 1 } }),
    );
    unwrap(
      await h.cases.publishPost.execute(publisher(), { post: created.id, body: { versionNo: 1 } }),
    );
    const upcoming = () => h.cases.viewUpcomingEvents.execute(h.anonymous(), undefined);
    expect(unwrap(await upcoming()).items.map((i) => i.slug)).toContain(created.slug);
    const changed = unwrap(
      await h.cases.changeEventStatus.execute(writer(), {
        post: created.id,
        body: { status: 'cancelled', message: 'The venue is closed.' },
      }),
    );
    expect(changed.versions).toHaveLength(1);
    expect(changed.live?.content.event).toMatchObject({ eventStatus: 'cancelled' });
    const event = await one(
      `SELECT e.event_status, e.status_message FROM blog.post_events e
         JOIN blog.post_versions v ON v.market_id = e.market_id AND v.id = e.version_id
        WHERE v.post_id = $1`,
      [created.id],
    );
    expect(event).toEqual({ event_status: 'cancelled', status_message: 'The venue is closed.' });
  });

  it('counts the seller quota in the database and lets exactly one of two parallel submits take the last place', async () => {
    const cat = await category();
    const sellerId = h.ids.next<'Seller'>();
    h.links.sellerAccess.set(sellerId, true);
    h.links.onSale.set(PRODUCT_A, new Set([sellerId]));
    const seller = h.seller(sellerId, SELLER_KEYS);
    const limit = h.deps.policy.of(h.market)!.sellerPostsPerMonth;
    const draft = async (title: string) =>
      unwrap(
        await h.cases.sellerCreatePost.execute(seller, {
          body: {
            kind: 'product',
            content: content({
              categoryId: cat,
              title,
              links: [{ type: 'product', id: PRODUCT_A }],
            }),
          },
        }),
      );
    for (let n = 0; n < limit - 1; n += 1) {
      const created = await draft(`Seller post ${n}`);
      unwrap(await h.cases.sellerSubmitPost.execute(seller, { post: created.id }));
    }
    const a = await draft('Last place A');
    const b = await draft('Last place B');
    const results = await Promise.all([
      h.cases.sellerSubmitPost.execute(seller, { post: a.id }),
      h.cases.sellerSubmitPost.execute(seller, { post: b.id }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const losing = results.find((r) => !r.ok);
    expect(losing && refusal(losing)).toEqual({ code: 'blog.quota-used' });
    const quota = await one(
      `SELECT used FROM blog.seller_quotas WHERE market_id = $1 AND seller_id = $2`,
      [h.market.marketId, sellerId],
    );
    expect(quota.used).toBe(limit);
    // The refused post stays a draft with no month taken.
    const losingId = results[0]?.ok ? b.id : a.id;
    const left = await one(`SELECT status, quota_period FROM blog.posts WHERE id = $1`, [losingId]);
    expect(left).toEqual({ status: 'draft', quota_period: null });
  });

  it('refuses a post to its own writer as approver and keeps a post inside its Market', async () => {
    const cat = await category();
    const created = await createNews(h, writer(), cat, 'Mine alone');
    unwrap(await h.cases.submitPost.execute(writer(), { post: created.id }));
    const selfKeys = h.admin('writer', [...WRITER, ...REVIEWER]);
    const refused = refusal(
      await h.cases.approvePost.execute(selfKeys, { post: created.id, body: { versionNo: 1 } }),
    );
    expect((refused as { code: string }).code).toBe(
      code === 'AU' ? 'second-factor.required' : 'blog.self-approval-refused',
    );
    const post = await one(`SELECT market_id FROM blog.posts WHERE id = $1`, [created.id]);
    expect(post.market_id).toBe(h.market.marketId);
    // The other Market's reads do not find it.
    const otherCode = code === 'AU' ? 'ZZ' : 'AU';
    const crossed = await one(
      `SELECT count(*)::int AS n FROM blog.posts WHERE id = $1 AND market_id = $2`,
      [created.id, otherCode],
    );
    expect(crossed.n).toBe(0);
  });
  it('pages the due queue past more than a batch of blocked posts and publishes the one after them', async () => {
    const cat = await category();
    const blocked: string[] = [];
    const sellers = Array.from({ length: 52 }, () => h.ids.next<'Seller'>());
    h.links.onSale.set(PRODUCT_A, new Set(sellers));
    const reviewerContext = reviewer();
    const publisherContext = publisher();
    // 52 seller posts (more than one batch of 50), due first, whose sellers lose blog access.
    for (const [index, sellerId] of sellers.entries()) {
      h.links.sellerAccess.set(sellerId, true);
      const seller = h.seller(sellerId, SELLER_KEYS);
      const created = unwrap(
        await h.cases.sellerCreatePost.execute(seller, {
          body: {
            kind: 'product',
            content: content({
              categoryId: cat,
              title: `Blocked ${index}`,
              links: [{ type: 'product', id: PRODUCT_A }],
            }),
          },
        }),
      );
      unwrap(await h.cases.sellerSubmitPost.execute(seller, { post: created.id }));
      unwrap(
        await h.cases.approvePost.execute(reviewerContext, {
          post: created.id,
          body: { versionNo: 1 },
        }),
      );
      unwrap(
        await h.cases.schedulePost.execute(publisherContext, {
          post: created.id,
          body: { versionNo: 1, scheduledAt: h.clock.now().add({ hours: 1 }).toString() },
        }),
      );
      blocked.push(created.id);
    }
    const good = await approvedNews(h, cat, 'After the queue');
    unwrap(
      await h.cases.schedulePost.execute(publisherContext, {
        post: good.id,
        body: { versionNo: 1, scheduledAt: h.clock.now().add({ hours: 2 }).toString() },
      }),
    );
    for (const sellerId of sellers) h.links.sellerAccess.set(sellerId, false);
    h.clock.advance(Temporal.Duration.from({ hours: 3 }));

    const run = unwrap(await h.cases.publishDue.execute(h.system(), undefined));
    expect(run.skipped).toBeGreaterThanOrEqual(blocked.length);
    expect(await one(`SELECT status FROM blog.posts WHERE id = $1`, [good.id])).toEqual({
      status: 'published',
    });
    const left = await rows(
      `SELECT count(*)::int AS n FROM blog.posts WHERE id = ANY($1::uuid[]) AND status = 'scheduled'`,
      [blocked],
    );
    expect(left).toEqual([{ n: blocked.length }]);
  });

  it('lets two parallel features end with one featured post and a conflict, never an error', async () => {
    const cat = await category();
    const a = await liveNews(h, cat, 'Feature A');
    const b = await liveNews(h, cat, 'Feature B');
    for (let round = 0; round < 5; round += 1) {
      const results = await Promise.all(
        [a, b].map((post) =>
          h.cases.featurePost.execute(publisher(), { post: post.id, body: { featured: true } }),
        ),
      );
      for (const result of results) {
        if (!result.ok) expect(result.error).toEqual({ code: 'conflict.stale' });
      }
      expect(results.some((r) => r.ok)).toBe(true);
      expect(
        // Only this test's two posts: other spec files feature posts of the same Market.
        await one(
          `SELECT count(*)::int AS n FROM blog.posts WHERE market_id = $1 AND id = ANY($2::uuid[]) AND featured`,
          [h.market.marketId, [a.id, b.id]],
        ),
      ).toEqual({ n: 1 });
    }
  });

  it('duplicates a live post with its tags and links into a new draft, the source unchanged', async () => {
    const cat = await category();
    const tag = unwrap(
      await h.cases.createTag.execute(h.admin('taxonomist', TAXONOMY), {
        body: { name: `Tag ${randomBytes(4).toString('hex')}` },
      }),
    );
    const live = await liveNews(h, cat, `Dup ${randomBytes(5).toString('hex')}`);
    unwrap(
      await h.cases.updateDraft.execute(writer(), {
        post: live.id,
        body: {
          baseRowVersion: await h.base(live.id),
          content: content({
            categoryId: cat,
            title: live.live!.content.title,
            links: [{ type: 'brand', id: BRAND_A }],
            extra: { tagIds: [tag.id] },
          }),
        },
      }),
    );
    const copy = unwrap(await h.cases.duplicatePost.execute(writer(), { post: live.id }));
    expect(copy).toMatchObject({ slug: `${live.slug}-copy`, status: 'draft', featured: false });
    expect(copy.live).toBeNull();
    expect(copy.open?.content.tagIds).toEqual([tag.id]);
    expect(copy.open?.content.links).toEqual([{ type: 'brand', id: BRAND_A }]);
    expect(copy.open?.content.categoryId).toBe(cat);

    const second = unwrap(await h.cases.duplicatePost.execute(writer(), { post: live.id }));
    expect(second.slug).toBe(`${live.slug}-copy-2`);
    const source = await one(`SELECT slug, status FROM blog.posts WHERE id = $1`, [live.id]);
    expect(source).toEqual({ slug: live.slug, status: 'published' });
    expect(await eventTypes(copy.id)).toEqual([]);
  });

  it('lists the live posts linking a product or brand from post_links, the live version only (PR 4.6)', async () => {
    const cat = await category();
    const product = randomUUID();
    const brand = randomUUID();
    const withLinks = (title: string, links: { type: string; id: string }[]) =>
      content({ categoryId: cat, title, links });
    const live = await liveNews(h, cat, `Linked ${randomBytes(5).toString('hex')}`);
    // The live version links nothing; an open draft that links the product is not on the site.
    unwrap(
      await h.cases.updateDraft.execute(writer(), {
        post: live.id,
        body: {
          baseRowVersion: await h.base(live.id),
          content: withLinks(live.live!.content.title, [{ type: 'brand', id: brand }]),
        },
      }),
    );
    const read = async (query: Record<string, string>) =>
      unwrap(await h.cases.viewLinkedPosts.execute(h.anonymous(), { query })).items.map(
        (card) => card.id,
      );
    expect(await read({ product })).toEqual([]);
    h.links.brandSlugs.set('linked-brand', brand);
    expect(await read({ brand: 'linked-brand' })).toEqual([]);

    // Submitted, approved and published, the version with the brand link is live.
    unwrap(await h.cases.submitPost.execute(writer(), { post: live.id }));
    unwrap(
      await h.cases.approvePost.execute(reviewer(), { post: live.id, body: { versionNo: 2 } }),
    );
    unwrap(
      await h.cases.publishPost.execute(publisher(), { post: live.id, body: { versionNo: 2 } }),
    );
    expect(await read({ brand: 'linked-brand' })).toEqual([live.id]);
    expect(await read({ product })).toEqual([]);
  });

  it('lets two parallel duplicates of one post end with one copy and a slug-taken, never an error', async () => {
    const cat = await category();
    const source = await createNews(h, writer(), cat, `Race ${randomBytes(5).toString('hex')}`);
    const results = await Promise.all(
      [0, 1].map(() => h.cases.duplicatePost.execute(writer(), { post: source.id })),
    );
    // Both may find `-copy` free; the unique key lets one in and the other is a clean conflict.
    // When the units do not overlap, the second simply takes `-copy-2`.
    const made = results.filter((r) => r.ok).map((r) => unwrap(r).slug);
    for (const result of results) {
      if (!result.ok) expect(result.error).toEqual({ code: 'blog.slug-taken' });
    }
    expect(made).toContain(`${source.slug}-copy`);
    const copies = await rows(`SELECT slug FROM blog.posts WHERE market_id = $1 AND slug LIKE $2`, [
      h.market.marketId,
      `${source.slug}-copy%`,
    ]);
    expect(copies.map((r) => r.slug).sort()).toEqual([...made].sort());
  });

  it('reads the Blog posts super list from the table: views, search, sorts, cursor and export ids', async () => {
    const cat = await category();
    const token = `t${randomBytes(5).toString('hex')}`;
    const draft = await createNews(h, writer(), cat, `Draft ${token}`);
    await approvedNews(h, cat, `Approved ${token}`);
    const live = await liveNews(h, cat, `Live ${token}`);
    const editor = h.admin('editor', EVERYTHING);
    const list = async (query: Record<string, unknown>) =>
      unwrap(await h.cases.listPosts.execute(editor, { query }));

    const all = await list({ q: token.toUpperCase() });
    expect(all.total).toBe(3);
    expect(all.counts.all).toBeGreaterThanOrEqual(3);
    expect(all.items.find((row) => row.id === draft.id)?.actions).toEqual([
      'open',
      'edit',
      'submit',
      'archive',
      'duplicate',
    ]);
    expect((await list({ q: token, view: 'published' })).items.map((r) => r.id)).toEqual([live.id]);
    expect((await list({ q: live.slug })).items.map((r) => r.id)).toEqual([live.id]);
    // `%` and `_` match themselves, never as wildcards.
    expect((await list({ q: `${token}%` })).total).toBe(0);
    expect((await list({ q: `D_aft ${token}` })).total).toBe(0);
    expect((await list({ q: '%' })).items.every((r) => r.title.includes('%'))).toBe(true);
    for (const sort of ['created', 'updated', 'published', 'scheduled']) {
      for (const direction of ['asc', 'desc']) {
        const page = await list({ q: token, sort, direction });
        expect(page.items).toHaveLength(3);
        if (sort === 'published') expect(page.items[0]!.id).toBe(live.id);
      }
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let step = 0; step < 10; step += 1) {
      const page = await list({ q: token, limit: '1', ...(cursor === null ? {} : { cursor }) });
      seen.push(...page.items.map((r) => r.id));
      cursor = page.nextCursor;
      if (cursor === null) break;
    }
    expect(new Set(seen).size).toBe(3);
    expect(seen).toHaveLength(3);

    const file = unwrap(await h.cases.exportPosts.execute(editor, { query: { q: token } }));
    let text = '';
    for await (const chunk of file.chunks) text += typeof chunk === 'string' ? chunk : '';
    const lines = text.split('\r\n').filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(text).not.toContain('Start with dates');
    const foreign = await rows(
      `SELECT 1 FROM blog.posts WHERE market_id <> $1 AND id = ANY($2::uuid[])`,
      [code, seen],
    );
    expect(foreign).toHaveLength(0);
  });

  it('filters the posts list by category set and tag and shows Needs my review from the tables (PR 1.3)', async () => {
    const taxonomist = h.admin('taxonomist', TAXONOMY);
    const locale = h.deps.policy.of(h.market)!.defaultLocale;
    const token = randomBytes(4).toString('hex');
    const make = async (slug: string, more: Record<string, unknown> = {}) =>
      unwrap(
        await h.cases.createCategory.execute(taxonomist, {
          body: { slug: `${slug}-${token}`, names: { [locale]: slug }, ...more },
        }),
      ).id;
    const top = await make('recipes');
    const child = await make('ramadan', { parentId: top });
    const source = await make('sweets');
    const tag = unwrap(
      await h.cases.createTag.execute(taxonomist, { body: { name: `Lamb ${token}` } }),
    ).id;
    const file = async (title: string, categoryId: string, tagIds: readonly string[] = []) =>
      unwrap(
        await h.cases.createPost.execute(writer(), {
          body: {
            kind: 'news',
            content: content({ categoryId, title: `${title} ${token}`, extra: { tagIds } }),
          },
        }),
      );
    const a = await file('Top', top, [tag]);
    const b = await file('Child', child);
    const c = await file('Merged', source);
    unwrap(
      await h.cases.mergeCategories.execute(taxonomist, {
        body: { targetId: top, sourceIds: [source] },
      }),
    );
    const editor = h.admin('editor', EVERYTHING);
    const list = async (query: Record<string, unknown>, who = editor) =>
      unwrap(await h.cases.listPosts.execute(who, { query }));
    const idsOf = (page: { readonly items: readonly { readonly id: string }[] }) =>
      page.items.map((row) => row.id).sort();

    const byTop = await list({ category: top });
    expect(idsOf(byTop)).toEqual([a.id, b.id, c.id].sort());
    expect(byTop.total).toBe(3);
    expect(idsOf(await list({ category: child }))).toEqual([b.id]);
    expect(idsOf(await list({ category: top, limit: '2' }))).toHaveLength(2);
    const tagged = await list({ tag });
    expect(idsOf(tagged)).toEqual([a.id]);
    expect(tagged.items[0]).toMatchObject({ categoryId: top, tagIds: [tag] });

    unwrap(await h.cases.submitPost.execute(writer(), { post: b.id }));
    const review = await list({ view: 'needs-my-review', q: token }, reviewer());
    expect(idsOf(review)).toEqual([b.id]);
    expect(review.counts['needs-my-review']).toBeGreaterThanOrEqual(1);
    const own = await list({ view: 'needs-my-review', q: token }, h.admin('writer', EVERYTHING));
    expect(own.items).toEqual([]);

    const exported = unwrap(
      await h.cases.exportPosts.execute(editor, {
        query: { category: top, columns: 'category,tags', sort: 'created', direction: 'asc' },
      }),
    );
    let text = '';
    for await (const chunk of exported.chunks) text += typeof chunk === 'string' ? chunk : '';
    const lines = text
      .replace(/^\uFEFF/, '')
      .split('\r\n')
      .filter(Boolean);
    expect(lines).toHaveLength(4);
    expect(lines[1]).toMatch(new RegExp(`,recipes,Lamb ${token}$`));
    expect(lines[2]).toMatch(/,recipes › ramadan,$/);
    // A post of a merged category is written under the category it was merged into.
    expect(lines[3]).toMatch(/,recipes,$/);

    // A post that still carries a merged tag is found, and named, under the tag it was merged into.
    const mutton = unwrap(
      await h.cases.createTag.execute(taxonomist, { body: { name: `Mutton ${token}` } }),
    ).id;
    const d = await file('Mutton', top, [mutton]);
    unwrap(
      await h.cases.mergeTags.execute(taxonomist, { body: { targetId: tag, sourceIds: [mutton] } }),
    );
    expect(idsOf(await list({ tag }))).toEqual([a.id, d.id].sort());
    expect(idsOf(await list({ tag, limit: '10' }))).toEqual([a.id, d.id].sort());
    const merged = unwrap(
      await h.cases.exportPosts.execute(editor, { query: { ids: d.id, columns: 'tags' } }),
    );
    let mergedText = '';
    for await (const chunk of merged.chunks) mergedText += typeof chunk === 'string' ? chunk : '';
    expect(mergedText).toMatch(new RegExp(`,Lamb ${token}\\r\\n$`));
  });

  it('runs the category tree against the tables: subcategory, slug redirect, merge with distinct counts and Undo, archive', async () => {
    const taxonomist = h.admin('taxonomist', TAXONOMY);
    const locale = h.deps.policy.of(h.market)!.defaultLocale;
    const tag = randomBytes(4).toString('hex');
    const make = async (slug: string, more: Record<string, unknown> = {}) =>
      unwrap(
        await h.cases.createCategory.execute(taxonomist, {
          body: { slug: `${slug}-${tag}`, names: { [locale]: slug }, ...more },
        }),
      ).id;
    const views = async () =>
      new Map(
        (
          unwrap(await h.cases.listTaxonomy.execute(taxonomist, undefined))
            .categories as readonly AdminCategoryView[]
        ).map((c) => [c.id, c]),
      );

    const top = await make('recipes');
    const child = await make('quick', { parentId: top });
    const source = await make('lamb');
    await liveNews(h, child, `Child live ${tag}`);
    await createNews(h, writer(), top, `Top draft ${tag}`);
    const sourceLive = await liveNews(h, source, `Lamb live ${tag}`);
    // A live post whose open draft is in the source too: counted once.
    const sourceDraft = await createNews(h, writer(), source, `Lamb draft ${tag}`);

    unwrap(
      await h.cases.updateCategory.execute(taxonomist, {
        category: source,
        body: { slug: `lamb-new-${tag}`, names: { [locale]: 'Lamb' } },
      }),
    );
    expect(
      await one(
        `SELECT category_id FROM blog.category_redirects WHERE market_id = $1 AND from_slug = $2`,
        [code, `lamb-${tag}`],
      ),
    ).toEqual({ category_id: source });

    unwrap(
      await h.cases.mergeCategories.execute(taxonomist, {
        body: { targetId: top, sourceIds: [source] },
      }),
    );
    const merged = await views();
    expect(merged.get(top)!.counts).toEqual({
      live: 1,
      all: 3,
      liveWithSubcategories: 2,
      allWithSubcategories: 4,
    });
    expect(merged.get(source)).toMatchObject({
      state: 'merged',
      mergedIntoId: top,
      deletable: false,
    });
    expect(merged.get(top)!.deletable).toBe(false);
    // The live version keeps the source id; the open draft moves at its next save.
    expect(
      await one(
        `SELECT v.category_id FROM blog.posts p JOIN blog.post_versions v ON v.id = p.live_version_id WHERE p.id = $1`,
        [sourceLive.id],
      ),
    ).toEqual({ category_id: source });
    unwrap(
      await h.cases.updateDraft.execute(writer(), {
        post: sourceDraft.id,
        body: {
          content: content({ categoryId: source, title: `Lamb draft ${tag}` }),
          baseRowVersion: await h.base(sourceDraft.id),
        },
      }),
    );
    expect(
      await one(
        `SELECT v.category_id FROM blog.posts p JOIN blog.post_versions v ON v.id = p.draft_version_id WHERE p.id = $1`,
        [sourceDraft.id],
      ),
    ).toEqual({ category_id: top });

    const undone = unwrap(await h.cases.unmergeCategory.execute(taxonomist, { category: source }));
    expect(undone.draftsSavedSinceMerge).toBeGreaterThanOrEqual(1);
    expect((await views()).get(source)).toMatchObject({
      state: 'active',
      counts: { live: 1, all: 1 },
    });

    unwrap(await h.cases.archiveCategory.execute(taxonomist, { category: child }));
    expect((await views()).get(top)!.counts.liveWithSubcategories).toBe(0);
    const back = unwrap(await h.cases.restoreCategory.execute(taxonomist, { category: child }));
    expect(back).toMatchObject({ movedToTopLevel: false, category: { parentId: top } });

    const free = await make('free');
    unwrap(
      await h.cases.updateCategory.execute(taxonomist, {
        category: free,
        body: { slug: `free-new-${tag}`, names: { [locale]: 'Free' } },
      }),
    );
    unwrap(await h.cases.deleteCategory.execute(taxonomist, { category: free }));
    expect(
      await rows(
        `SELECT 1 FROM blog.category_redirects WHERE market_id = $1 AND category_id = $2`,
        [code, free],
      ),
    ).toHaveLength(0);
  });

  describe('category writes against a concurrent writer (review must 1)', () => {
    const taxonomist = () => h.admin('taxonomist', TAXONOMY);
    const make = async (slug: string, more: Record<string, unknown> = {}) =>
      unwrap(
        await h.cases.createCategory.execute(taxonomist(), {
          body: {
            slug: `${slug}-${randomBytes(4).toString('hex')}`,
            names: { [h.deps.policy.of(h.market)!.defaultLocale]: slug },
            ...more,
          },
        }),
      ).id;
    const LOCK = `pg_advisory_xact_lock(1711::int4, hashtext($1::text || ':' || $2::text || ':blog-categories'))`;

    /**
     * Holds the Market's category-tree lock in another session, starts `write`, waits until it is
     * blocked on that lock (so it has read nothing yet), runs `meanwhile` in the holding session
     * and commits it. The write then reads what `meanwhile` committed.
     */
    async function behindTheLock<T>(
      write: () => Promise<T>,
      meanwhile: (holder: Client) => Promise<void>,
    ): Promise<T> {
      const holder = new Client({ connectionString: testDatabaseUrl() });
      await holder.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(`SELECT ${LOCK}`, [h.market.marketId, h.market.tenantId]);
        const holderPid = (await holder.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
          .rows[0]!.pid;
        const running = write();
        // Attach a handler at once, so a refusal while we wait is never unhandled.
        running.catch(() => undefined);
        for (;;) {
          const waiting = await sql.query(
            `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
               AND classid = 1711 AND objsubid = 2 AND pid <> $1`,
            [holderPid],
          );
          if (waiting.rowCount !== null && waiting.rowCount > 0) break;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        await meanwhile(holder);
        await holder.query('COMMIT');
        return await running;
      } finally {
        await holder.end();
      }
    }

    it('never undoes a merge committed while the Shown switch waited: the switch reads it and refuses', async () => {
      const target = await make('target');
      const source = await make('source');
      const answer = await behindTheLock(
        () =>
          h.cases.showCategory.execute(taxonomist(), {
            category: source,
            body: { shown: false },
          }),
        async (holder) => {
          await holder.query(
            `UPDATE blog.categories SET merged_into_id = $1, merged_at = now() WHERE id = $2`,
            [target, source],
          );
        },
      );
      expect(refusal(answer).code).toBe('blog.category-not-active');
      expect(
        await one(`SELECT merged_into_id, shown FROM blog.categories WHERE id = $1`, [source]),
      ).toEqual({ merged_into_id: target, shown: true });
    });

    it('answers a subcategory under a parent archived meanwhile with a refusal, never a raw error', async () => {
      const parent = await make('parent');
      const slug = `child-${randomBytes(4).toString('hex')}`;
      const answer = await behindTheLock(
        () =>
          h.cases.createCategory.execute(taxonomist(), {
            body: {
              slug,
              names: { [h.deps.policy.of(h.market)!.defaultLocale]: 'Child' },
              parentId: parent,
            },
          }),
        async (holder) => {
          await holder.query(`UPDATE blog.categories SET archived_at = now() WHERE id = $1`, [
            parent,
          ]);
        },
      );
      expect(refusal(answer)).toMatchObject({ code: 'validation.failed' });
      expect(await rows(`SELECT 1 FROM blog.categories WHERE slug = $1`, [slug])).toHaveLength(0);
    });

    it('runs a merge and a Shown switch sent together one after the other: the merge always stays', async () => {
      const target = await make('target');
      const source = await make('source');
      const [merged, shown] = await Promise.all([
        h.cases.mergeCategories.execute(taxonomist(), {
          body: { targetId: target, sourceIds: [source] },
        }),
        h.cases.showCategory.execute(taxonomist(), { category: source, body: { shown: false } }),
      ]);
      unwrap(merged);
      expect(shown.ok || refusal(shown).code === 'blog.category-not-active').toBe(true);
      expect(
        await one(`SELECT merged_into_id FROM blog.categories WHERE id = $1`, [source]),
      ).toEqual({ merged_into_id: target });
    });
  });

  it('reads merge sets on the site: the list filter by category and tag sets, cards, pages and distinct counts (PR 4.2)', async () => {
    const taxonomist = () => h.admin('taxonomist', TAXONOMY);
    const suffix = randomBytes(4).toString('hex');
    const target = await aCategory(h, `t-${suffix}`);
    const source = await aCategory(h, `s-${suffix}`);
    const tagOf = async (name: string) =>
      unwrap(
        await h.cases.createTag.execute(taxonomist(), { body: { name: `${name} ${suffix}` } }),
      );
    const first = await tagOf('Lamb');
    const second = await tagOf('Mutton');
    const goLive = async (categoryId: string, title: string, tagIds: string[]) => {
      const made = unwrap(
        await h.cases.createPost.execute(writer(), {
          body: { kind: 'news', content: content({ categoryId, title, extra: { tagIds } }) },
        }),
      );
      unwrap(await h.cases.submitPost.execute(writer(), { post: made.id }));
      unwrap(
        await h.cases.approvePost.execute(reviewer(), { post: made.id, body: { versionNo: 1 } }),
      );
      return unwrap(
        await h.cases.publishPost.execute(publisher(), { post: made.id, body: { versionNo: 1 } }),
      );
    };
    const both = await goLive(target, `Both ${suffix}`, [first.id, second.id]);
    const other = await goLive(source, `Other ${suffix}`, [second.id]);
    unwrap(
      await h.cases.mergeCategories.execute(taxonomist(), {
        body: { targetId: target, sourceIds: [source] },
      }),
    );
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(), {
        body: { targetId: first.id, sourceIds: [second.id] },
      }),
    );
    const list = async (query: Record<string, string>) =>
      unwrap(await h.cases.viewPublishedPosts.execute(h.anonymous(), { query })).items;
    const byCategory = await list({ category: `s-${suffix}` });
    expect(byCategory.map((p) => p.slug).sort()).toEqual([both.slug, other.slug].sort());
    // A post holding two tags of the set is one row (EXISTS, not a join).
    const byTag = await list({ tag: second.slug });
    expect(byTag.map((p) => p.slug).sort()).toEqual([both.slug, other.slug].sort());
    const card = byTag.find((p) => p.slug === both.slug)!;
    expect(card.tagIds).toEqual([first.id]);
    expect(card.categoryId).toBe(target);

    const tagPage = unwrap(
      await h.cases.viewPublicTag.execute(h.anonymous(), { slug: first.slug }),
    );
    expect(tagPage).toMatchObject({ kind: 'tag', tag: { id: first.id, posts: 2 } });
    const taxonomy = unwrap(await h.cases.viewPublicTaxonomy.execute(h.anonymous(), {}));
    expect(taxonomy.categories.find((c) => c.id === target)?.posts).toBe(2);
    expect(taxonomy.categories.find((c) => c.id === source)).toBeUndefined();
    expect(taxonomy.tags.find((t) => t.id === first.id)?.posts).toBe(2);
    expect(taxonomy.tags.find((t) => t.id === second.id)).toBeUndefined();
    expect(
      unwrap(await h.cases.viewPublicCategory.execute(h.anonymous(), { slug: `s-${suffix}` })),
    ).toEqual({ kind: 'redirect', slug: `t-${suffix}` });
    // The page reads only its own set of posts through Prisma, and still counts both.
    expect(
      unwrap(await h.cases.viewPublicCategory.execute(h.anonymous(), { slug: `t-${suffix}` })),
    ).toMatchObject({ kind: 'category', category: { id: target, posts: 2 } });
  });
});
