import { createHash } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  aCategory,
  content,
  createNews,
  liveNews,
  refusal,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import { blogHarness, quietLogs, type BlogHarness } from '../../../../../test/support/blog-harness';
import { BLOG_MEDIA_EDIT, BLOG_POST_READ } from '../../contracts/permissions';
import { POST_PREVIEW_IMAGES_SECONDS, POST_PREVIEW_LIFETIME_SECONDS } from '../../domain/preview';
import { RandomPostPreviewSecrets } from '../../infrastructure/random-post-preview-secrets';
import type { PostPreviewRecord, PostPreviewRepository } from '../ports/post-preview';
import type { PostPreviewDependencies } from '../preview-flow';
import { RedeemBlogPostPreview } from './redeem-post-preview.use-case';
import { StartBlogPostPreview } from './start-post-preview.use-case';
import { ViewBlogPreviewImage } from './view-preview-image.use-case';

// The post preview (blog upgrade PR 4.5) on both Market fixtures: an admin who may read posts makes
// a one-time link to one version; the buyer site spends it once (a second read, an expired link, a
// malformed token or an admin who lost the right answer the same refusal); the answer is the
// public post shape of that version; its pictures load with the key the spend minted, for that
// version only and for an hour. Only hashes are stored and the audit names no token.

quietLogs();

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString('hex');

/** The links in memory, as `blog.post_previews` keeps them (hashes only). */
class MemoryPostPreviews implements PostPreviewRepository {
  readonly rows = new Map<
    string,
    { record: PostPreviewRecord; tokenHash: string; keyHash: string | null; market: string }
  >();

  add(market: MarketContext, record: PostPreviewRecord, tokenHash: Uint8Array) {
    this.rows.set(record.id, {
      record,
      tokenHash: hex(tokenHash),
      keyHash: null,
      market: market.marketId,
    });
    return Promise.resolve();
  }

  redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
    images: { readonly keyHash: Uint8Array; readonly until: Temporal.Instant },
  ) {
    for (const row of this.rows.values()) {
      if (row.market !== market.marketId || row.tokenHash !== hex(tokenHash)) continue;
      if (row.record.redeemedAt !== null) return Promise.resolve(null);
      if (Temporal.Instant.compare(at, row.record.expiresAt) >= 0) return Promise.resolve(null);
      row.record = { ...row.record, redeemedAt: at, imagesUntil: images.until };
      row.keyHash = hex(images.keyHash);
      return Promise.resolve(row.record);
    }
    return Promise.resolve(null);
  }

  findForImages(market: MarketContext, id: Id<'BlogPostPreview'>, keyHash: Uint8Array) {
    const row = this.rows.get(id);
    if (row === undefined || row.market !== market.marketId) return Promise.resolve(null);
    if (row.record.redeemedAt === null || row.keyHash !== hex(keyHash)) {
      return Promise.resolve(null);
    }
    return Promise.resolve(row.record);
  }
}

const ORIGIN = 'https://shop.example';

function previewHarness(code: 'AU' | 'ZZ') {
  const h = blogHarness(code);
  const previews = new MemoryPostPreviews();
  const staff = { holds: true };
  const site = { origin: ORIGIN as string | null };
  const deps: PostPreviewDependencies = {
    ...h.deps,
    previews,
    previewSecrets: new RandomPostPreviewSecrets(),
    previewSite: { originOf: () => site.origin },
    previewStaff: { stillHolds: () => Promise.resolve(staff.holds) },
  };
  const gate = h.gate;
  const admin = h.admin;
  return {
    h,
    previews,
    staff,
    site,
    admin,
    start: new StartBlogPostPreview(gate, deps),
    redeem: new RedeemBlogPostPreview(gate, deps),
    image: new ViewBlogPreviewImage(gate, deps),
  };
}

const tokenOf = (url: string) => new URL(url).searchParams.get('token') ?? '';

async function upload(h: BlogHarness, text: string): Promise<string> {
  return unwrap(
    await h.cases.uploadMedia.execute(
      h.admin('uploader', [BLOG_POST_READ.key, BLOG_MEDIA_EDIT.key]),
      {
        body: { data: Buffer.from(text).toString('base64') },
      },
    ),
  ).id;
}

describe.each(['AU', 'ZZ'] as const)('blog post preview in %s', (code) => {
  it('makes a one-time link to the open version, stores only its hash and audits no token', async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const post = await createNews(p.h, p.h.admin('writer', WRITER), category, 'Eid lamb');
    const started = unwrap(
      await p.start.execute(p.admin('reader', [BLOG_POST_READ.key]), {
        post: post.id,
        body: { version: 'open' },
      }),
    );
    const url = new URL(started.url);
    expect(url.origin + url.pathname).toBe(`${ORIGIN}/blog-preview`);
    expect(tokenOf(started.url)).toMatch(/^mbp1_[A-Za-z0-9_-]{43}$/u);
    expect(started).toMatchObject({ versionState: 'draft', versionNo: 1 });
    expect(started.expiresAt).toEqual(
      p.h.clock.now().add({ seconds: POST_PREVIEW_LIFETIME_SECONDS }),
    );
    const [row] = [...p.previews.rows.values()];
    expect(row!.tokenHash).toBe(createHash('sha256').update(tokenOf(started.url)).digest('hex'));
    const audit = p.h.audits.at(-1)!;
    expect([audit.action, audit.targetId, audit.after]).toEqual([
      'blog.post.preview',
      post.id,
      { versionState: 'draft', versionNo: 1, lifetimeSeconds: POST_PREVIEW_LIFETIME_SECONDS },
    ]);
    expect(JSON.stringify(p.h.audits)).not.toContain(tokenOf(started.url));
  });

  it('refuses a caller without blog.post.read, a bad body, a missing version and a Market with no site', async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const post = await createNews(p.h, p.h.admin('writer', WRITER), category);
    const other = await createNews(p.h, p.h.admin('writer', WRITER), category, 'Other');
    const reader = p.admin('reader', [BLOG_POST_READ.key]);
    const start = (body: unknown, id: string = post.id, context = reader) =>
      p.start.execute(context, { post: id, body });

    expect(refusal(await start({ version: 'open' }, post.id, p.admin('none', [])))).toEqual({
      code: 'access.denied',
    });
    expect(refusal(await start({ version: 'draft' }))).toMatchObject({
      code: 'validation.failed',
    });
    expect(refusal(await start({ version: 'open', versionId: post.open!.id }))).toMatchObject({
      code: 'validation.failed',
    });
    // Never live: there is no live version to show.
    expect(refusal(await start({ version: 'live' }))).toEqual({
      code: 'blog.preview-not-available',
    });
    // Another post's version is not this post's.
    expect(refusal(await start({ versionId: other.open!.id }))).toEqual({
      code: 'blog.preview-not-available',
    });
    expect(
      refusal(await start({ version: 'open' }, '0197b000-0000-7000-8000-0000000000ee')),
    ).toEqual({ code: 'blog.post-not-found' });
    p.site.origin = null;
    expect(refusal(await start({ version: 'open' }))).toEqual({
      code: 'blog.preview-unavailable',
    });
    expect(p.previews.rows.size).toBe(0);
  });

  it('answers the version once in the public post shape; a second read, an expired link and a malformed token are refused alike', async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const post = await createNews(p.h, p.h.admin('writer', WRITER), category, 'Draft title');
    const reader = p.admin('reader', [BLOG_POST_READ.key]);
    const link = async () =>
      tokenOf(
        unwrap(await p.start.execute(reader, { post: post.id, body: { version: 'open' } })).url,
      );
    const invalid = { code: 'blog.preview-invalid' };

    const token = await link();
    const read = unwrap(await p.redeem.execute(p.h.anonymous(), { token }));
    expect(read).toMatchObject({
      versionState: 'draft',
      versionNo: 1,
      post: { id: post.id, title: 'Draft title', kind: 'news', publishedAt: null },
    });
    expect(read.images.key).toMatch(/^mbi1_[A-Za-z0-9_-]{43}$/u);
    expect(read.images.until).toEqual(
      p.h.clock.now().add({ seconds: POST_PREVIEW_IMAGES_SECONDS }),
    );
    expect(refusal(await p.redeem.execute(p.h.anonymous(), { token }))).toEqual(invalid);

    const late = await link();
    p.h.clock.advance(Temporal.Duration.from({ seconds: POST_PREVIEW_LIFETIME_SECONDS }));
    expect(refusal(await p.redeem.execute(p.h.anonymous(), { token: late }))).toEqual(invalid);

    for (const bad of [undefined, 12, '', 'mpp1_' + 'a'.repeat(43), `${token}x`]) {
      expect(refusal(await p.redeem.execute(p.h.anonymous(), { token: bad }))).toEqual(invalid);
    }
  });

  it('spends the link but shows nothing when the admin no longer holds the session or the key', async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const post = await createNews(p.h, p.h.admin('writer', WRITER), category);
    const token = tokenOf(
      unwrap(
        await p.start.execute(p.admin('reader', [BLOG_POST_READ.key]), {
          post: post.id,
          body: { version: 'open' },
        }),
      ).url,
    );
    p.staff.holds = false;
    expect(refusal(await p.redeem.execute(p.h.anonymous(), { token }))).toEqual({
      code: 'blog.preview-invalid',
    });
    p.staff.holds = true;
    // Spent by the first read, whatever followed.
    expect(refusal(await p.redeem.execute(p.h.anonymous(), { token }))).toEqual({
      code: 'blog.preview-invalid',
    });
  });

  it('shows the live version by name, while the open one differs', async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const live = await liveNews(p.h, category, 'Live title');
    unwrap(
      await p.h.cases.updateDraft.execute(p.h.admin('writer', WRITER), {
        post: live.id,
        body: {
          baseRowVersion: live.rowVersion,
          content: content({ categoryId: category, title: 'Next title' }),
        },
      }),
    );
    const reader = p.admin('reader', [BLOG_POST_READ.key]);
    const read = async (version: 'open' | 'live') =>
      unwrap(
        await p.redeem.execute(p.h.anonymous(), {
          token: tokenOf(
            unwrap(await p.start.execute(reader, { post: live.id, body: { version } })).url,
          ),
        }),
      );
    expect(await read('live')).toMatchObject({
      versionState: 'live',
      post: { title: 'Live title' },
    });
    expect(await read('open')).toMatchObject({
      versionState: 'draft',
      versionNo: 2,
      post: { title: 'Next title' },
    });
  });

  it("serves the version's own pictures with the key for an hour, and nothing else", async () => {
    const p = previewHarness(code);
    const category = await aCategory(p.h);
    const cover = await upload(p.h, 'cover');
    const inBody = await upload(p.h, 'in body');
    const unused = await upload(p.h, 'unused');
    const base = content({ categoryId: category });
    const post = unwrap(
      await p.h.cases.createPost.execute(p.h.admin('writer', WRITER), {
        body: {
          kind: 'news',
          content: {
            ...base,
            coverImageId: cover,
            body: [...(base.body as unknown[]), { type: 'image', imageId: inBody, alt: 'Dates' }],
          },
        },
      }),
    );
    const token = tokenOf(
      unwrap(
        await p.start.execute(p.admin('reader', [BLOG_POST_READ.key]), {
          post: post.id,
          body: { version: 'open' },
        }),
      ).url,
    );
    const { images } = unwrap(await p.redeem.execute(p.h.anonymous(), { token }));
    const read = (media: string, key = images.key, preview = images.previewId, size = 'large') =>
      p.image.execute(p.h.anonymous(), { preview, key, media, size });
    const notFound = { code: 'blog.media-not-found' };

    const tag = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
    expect(unwrap(await read(cover))).toEqual({
      bytes: Buffer.from(`large:${tag('cover')}`),
      contentType: 'image/jpeg',
    });
    expect(unwrap(await read(inBody, images.key, images.previewId, 'thumb'))).toMatchObject({
      contentType: 'image/jpeg',
    });
    // Not on the public route: the post is a draft.
    expect(
      refusal(
        await p.h.cases.viewPublicImage.execute(p.h.anonymous(), { media: cover, size: 'large' }),
      ),
    ).toEqual(notFound);
    expect(refusal(await read(unused))).toEqual(notFound);
    expect(refusal(await read(cover, `mbi1_${'A'.repeat(43)}`))).toEqual(notFound);
    expect(refusal(await read(cover, token))).toEqual(notFound);
    expect(refusal(await read(cover, images.key, '0197b000-0000-7000-8000-0000000000ee'))).toEqual(
      notFound,
    );
    expect(refusal(await read(cover, images.key, images.previewId, 'huge'))).toEqual(notFound);
    p.h.clock.advance(Temporal.Duration.from({ seconds: POST_PREVIEW_IMAGES_SECONDS }));
    expect(refusal(await read(cover))).toEqual(notFound);
  });
});
