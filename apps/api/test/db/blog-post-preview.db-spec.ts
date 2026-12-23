import { createHash, randomBytes } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type { PostPreviewRecord } from '../../src/modules/blog/application/ports/post-preview';
import { PrismaBlogMediaStore } from '../../src/modules/blog/infrastructure/prisma-blog-media.store';
import { PrismaBlogRepository } from '../../src/modules/blog/infrastructure/prisma-blog.repository';
import { PrismaPostPreviewRepository } from '../../src/modules/blog/infrastructure/prisma-post-preview.repository';
import { SystemClock } from '../../src/platform/clock/system-clock';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { aCategory, content, unwrap, WRITER } from '../support/blog-fixtures';
import { blogHarness, quietLogs } from '../support/blog-harness';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// `blog.post_previews` (blog upgrade PR 4.5) in both Market fixtures: a link is added with only the
// hash of its token, spent once by one conditional UPDATE (two concurrent spends: one wins), never
// after it expires, never from another Market; the spend stores the picture key's hash with its
// hour, and the key is found only with that hash. The CHECKs hold: 15 minutes at most, a key only
// with the spend, an hour at most; the API role cannot delete a row or change its token.

quietLogs();

let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const hash = () => new Uint8Array(createHash('sha256').update(randomBytes(32)).digest());

describe.each(TEST_MARKETS)('blog post preview links in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let sql: Client;
  let previews: PrismaPostPreviewRepository;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    previews = new PrismaPostPreviewRepository(persistence.service);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const inUnit = <T>(target: typeof market, work: () => Promise<T>) =>
    persistence.unitOfWork
      .run(target, async () => ok(await work()))
      .then((r) => {
        if (!r.ok) throw new Error('refused');
        return r.value;
      });

  /** A real post with its draft, through the blog's own use cases on the real database. */
  async function aPost() {
    const h = blogHarness(code, {
      posts: new PrismaBlogRepository(persistence.service),
      unitOfWork: persistence.unitOfWork,
      ids: new UuidV7IdGenerator(new SystemClock()),
      media: new PrismaBlogMediaStore(persistence.service),
    });
    const category = await aCategory(h, `c-${uuid7().slice(-12)}`);
    // No cover: the fixture picture is not in this database's library.
    return unwrap(
      await h.cases.createPost.execute(h.admin('writer', WRITER), {
        body: {
          kind: 'news',
          content: content({ categoryId: category, extra: { coverImageId: null, coverAlt: null } }),
        },
      }),
    );
  }

  const link = (
    post: { id: string; open: { id: string } | null },
    now: Temporal.Instant,
  ): PostPreviewRecord => ({
    id: uuid7() as Id<'BlogPostPreview'>,
    postId: post.id as Id<'BlogPost'>,
    versionId: post.open!.id as Id<'BlogPostVersion'>,
    adminAccountId: uuid7() as Id<'Account'>,
    adminSessionId: uuid7() as Id<'Session'>,
    createdAt: now,
    expiresAt: now.add({ minutes: 15 }),
    redeemedAt: null,
    imagesUntil: null,
  });

  it('spends a link once, stores the picture key hash with its hour, and finds it only with that key', async () => {
    const post = await aPost();
    const now = Temporal.Now.instant().round('millisecond');
    const record = link(post, now);
    const token = hash();
    await inUnit(market, () => previews.add(market, record, token));
    const key = hash();
    const images = { keyHash: key, until: now.add({ minutes: 61 }) };
    const at = now.add({ minutes: 1 });

    // Another Market never sees it.
    expect(await inUnit(other, () => previews.redeem(other, token, at, images))).toBeNull();
    const spent = await inUnit(market, () =>
      previews.redeem(market, token, at, { keyHash: key, until: at.add({ hours: 1 }) }),
    );
    expect(spent).toMatchObject({
      id: record.id,
      redeemedAt: at,
      imagesUntil: at.add({ hours: 1 }),
    });
    expect(
      await inUnit(market, () =>
        previews.redeem(market, token, at, { keyHash: key, until: at.add({ hours: 1 }) }),
      ),
    ).toBeNull();

    expect(
      await inUnit(market, () => previews.findForImages(market, record.id, key)),
    ).toMatchObject({ id: record.id, versionId: record.versionId });
    expect(
      await inUnit(market, () => previews.findForImages(market, record.id, hash())),
    ).toBeNull();
    expect(await inUnit(other, () => previews.findForImages(other, record.id, key))).toBeNull();

    const row = await sql.query<{ token_hash: Buffer; image_key_hash: Buffer }>(
      'SELECT token_hash, image_key_hash FROM blog.post_previews WHERE id = $1',
      [record.id],
    );
    expect(row.rows[0]!.token_hash.equals(Buffer.from(token))).toBe(true);
    expect(row.rows[0]!.image_key_hash.equals(Buffer.from(key))).toBe(true);
  });

  it('never spends an expired link, and two concurrent spends spend it once', async () => {
    const post = await aPost();
    const now = Temporal.Now.instant().round('millisecond');
    const expired = link(post, now);
    const expiredToken = hash();
    await inUnit(market, () => previews.add(market, expired, expiredToken));
    const late = now.add({ minutes: 15 });
    expect(
      await inUnit(market, () =>
        previews.redeem(market, expiredToken, late, {
          keyHash: hash(),
          until: late.add({ hours: 1 }),
        }),
      ),
    ).toBeNull();

    const fresh = link(post, now);
    const token = hash();
    await inUnit(market, () => previews.add(market, fresh, token));
    const at = now.add({ seconds: 5 });
    const spends = await Promise.all(
      [0, 1].map(() =>
        inUnit(market, () =>
          previews.redeem(market, token, at, { keyHash: hash(), until: at.add({ hours: 1 }) }),
        ),
      ),
    );
    expect(spends.filter((spent) => spent !== null)).toHaveLength(1);
  });

  it('holds the CHECKs and the grants', async () => {
    const post = await aPost();
    const now = Temporal.Now.instant().round('millisecond');
    const insert = (over: Record<string, unknown>) => {
      const row = {
        id: uuid7(),
        market_id: code,
        tenant_id: market.tenantId,
        post_id: post.id,
        version_id: post.open!.id,
        admin_account_id: uuid7(),
        admin_session_id: uuid7(),
        token_hash: Buffer.from(hash()),
        created_at: new Date(now.epochMilliseconds),
        expires_at: new Date(now.add({ minutes: 15 }).epochMilliseconds),
        redeemed_at: null as Date | null,
        image_key_hash: null as Buffer | null,
        images_until: null as Date | null,
        ...over,
      };
      const keys = Object.keys(row);
      return sql.query(
        `INSERT INTO blog.post_previews (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`,
        Object.values(row),
      );
    };
    const at = (minutes: number) => new Date(now.add({ minutes }).epochMilliseconds);
    // Longer than 15 minutes.
    await expect(insert({ expires_at: at(16) })).rejects.toThrow(/post_previews_expires_check/u);
    // A picture key without a spend, a spend without a key, a key longer than an hour.
    await expect(
      insert({ image_key_hash: Buffer.from(hash()), images_until: at(30) }),
    ).rejects.toThrow(/post_previews_images_check/u);
    await expect(insert({ redeemed_at: at(1) })).rejects.toThrow(/post_previews_images_check/u);
    await expect(
      insert({ redeemed_at: at(1), image_key_hash: Buffer.from(hash()), images_until: at(62) }),
    ).rejects.toThrow(/post_previews_images_check/u);
    await expect(insert({ token_hash: Buffer.from('short') })).rejects.toThrow(
      /post_previews_token_hash_check/u,
    );
    // Another post's version: the foreign key refuses it.
    const another = await aPost();
    await expect(insert({ version_id: another.open!.id })).rejects.toThrow(/fkey/u);
    await insert({ redeemed_at: at(1), image_key_hash: Buffer.from(hash()), images_until: at(61) });

    const grants = await sql.query<{ privilege_type: string }>(
      `SELECT privilege_type FROM information_schema.role_table_grants
        WHERE table_schema = 'blog' AND table_name = 'post_previews' AND grantee = 'mondapac_app'
        ORDER BY privilege_type`,
    );
    expect(grants.rows.map((row) => row.privilege_type)).toEqual(['INSERT', 'SELECT']);
  });
});
