import { createHash } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  aCategory,
  content,
  createNews,
  PUBLISHER,
  refusal,
  REVIEWER,
  SELLER_KEYS,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import {
  blogHarness,
  COVER,
  OTHER_IMAGE,
  quietLogs,
} from '../../../../../test/support/blog-harness';
import { BLOG_MEDIA_EDIT, BLOG_POST_READ } from '../../contracts/permissions';
import { MAX_MEDIA_UPLOAD_BYTES } from '../../domain/media';
import { MEDIA_PAGE_SIZE } from '../media-flow';

// The blog media library on both Market fixtures: the upload (validated before anything is
// decoded, refused as the pipeline refuses, files and row written together and audited, files
// removed when the row cannot be written), the list (newest first, paged, one Market only), the
// rendition read (by the stored key, checked against its hash) and the rule that a post's cover
// and image blocks name pictures of the library of its own Market, on save and again at the checks.
// The public picture read serves a picture only while a live post of the Market shows it.

quietLogs();

const UPLOADER = [BLOG_POST_READ.key, BLOG_MEDIA_EDIT.key];
const picture = (text = 'a picture') => Buffer.from(text).toString('base64');
const UNKNOWN = '0197b000-0000-7000-8000-0000000000ee';

describe.each([
  ['AU', 'ZZ'],
  ['ZZ', 'AU'],
] as const)('blog media library in %s', (code, otherCode) => {
  const uploader = (h: ReturnType<typeof blogHarness>) => h.admin('uploader', UPLOADER);
  const writer = (h: ReturnType<typeof blogHarness>) => h.admin('writer', WRITER);

  it('stores the renditions under keys built by the server, records the row and audits it', async () => {
    const h = blogHarness(code);
    const made = unwrap(
      await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } }),
    );
    expect(made).toMatchObject({ width: 1600, height: 1067, createdAt: h.clock.now() });
    expect(h.imageProcessor.seen).toEqual([Buffer.from('a picture')]);
    expect([...h.objects.objects.keys()].sort()).toEqual([
      `blog-media/${made.id}/large`,
      `blog-media/${made.id}/thumb`,
    ]);
    const stored = h.mediaStore.media.get(`${h.market.marketId}:${made.id}`);
    expect(stored).toMatchObject({ width: 1600, height: 1067, uploadedBytes: 9 });
    expect(stored!.renditions.map((r) => [r.size, r.objectKey])).toEqual([
      ['large', `blog-media/${made.id}/large`],
      ['thumb', `blog-media/${made.id}/thumb`],
    ]);
    expect(h.audits.map((a) => [a.action, a.targetId, a.after])).toEqual([
      ['blog.media.upload', made.id, { width: 1600, height: 1067 }],
    ]);

    // The uploaded picture is the cover of a new post at once.
    const category = await aCategory(h);
    const post = unwrap(
      await h.cases.createPost.execute(writer(h), {
        body: {
          kind: 'news',
          content: content({ categoryId: category, extra: { coverImageId: made.id } }),
        },
      }),
    );
    expect(post.open?.content.coverImageId).toBe(made.id);
  });

  it('refuses a body that is not exactly { data } of standard base64, before anything is decoded', async () => {
    const h = blogHarness(code);
    const cases: [unknown, unknown][] = [
      [{}, { code: 'validation.failed', fields: [{ path: 'data', code: 'required' }] }],
      [{ data: '' }, { code: 'validation.failed', fields: [{ path: 'data', code: 'required' }] }],
      [{ data: 12 }, { code: 'validation.failed', fields: [{ path: 'data', code: 'type' }] }],
      [{ data: 'a$b=' }, { code: 'validation.failed', fields: [{ path: 'data', code: 'format' }] }],
      [{ data: 'abc' }, { code: 'validation.failed', fields: [{ path: 'data', code: 'format' }] }],
      [
        { data: picture(), alt: 'x' },
        { code: 'validation.failed', fields: [{ path: 'alt', code: 'unknown-field' }] },
      ],
      [
        { data: 'A'.repeat(Math.ceil((MAX_MEDIA_UPLOAD_BYTES * 4) / 3) + 8) },
        { code: 'file.too-large' },
      ],
    ];
    for (const [body, expected] of cases) {
      expect(refusal(await h.cases.uploadMedia.execute(uploader(h), { body }))).toEqual(expected);
    }
    expect(h.imageProcessor.seen).toEqual([]);
    expect(h.objects.objects.size).toBe(0);
    expect(h.audits).toEqual([]);
  });

  it('answers the refusal of the pipeline, and a busy pipeline as unavailable with a short wait', async () => {
    const h = blogHarness(code);
    for (const code of [
      'file.unsupported-type',
      'file.too-many-pixels',
      'file.too-small',
      'file.unreadable',
    ] as const) {
      h.imageProcessor.refusal = code;
      expect(
        refusal(await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } })),
      ).toEqual({
        code,
      });
    }
    h.imageProcessor.refusal = 'file.busy';
    expect(
      refusal(await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } })),
    ).toEqual({
      code: 'blog.unavailable',
      retryAfterSeconds: 2,
    });
    expect(h.objects.objects.size).toBe(0);
    expect(h.mediaStore.media.size).toBe(2); // the two fixture pictures only
  });

  it('removes the files it wrote when the row cannot be written', async () => {
    const h = blogHarness(code);
    h.mediaStore.down = true;
    expect(
      refusal(await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } })),
    ).toEqual({
      code: 'blog.unavailable',
    });
    expect(h.objects.objects.size).toBe(0);
    expect(h.audits).toEqual([]);
  });

  it('removes the files already written when the object store fails half way', async () => {
    const h = blogHarness(code);
    const put = h.objects.put.bind(h.objects);
    let calls = 0;
    h.objects.put = (key, bytes) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new Error('store down')) : put(key, bytes);
    };
    expect(
      refusal(await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } })),
    ).toEqual({
      code: 'blog.unavailable',
    });
    expect(h.objects.objects.size).toBe(0);
    expect(h.mediaStore.media.size).toBe(2);
  });

  it('lists the pictures of its own Market only, newest first, a page at a time', async () => {
    const h = blogHarness(code);
    const other = testMarketContext(otherCode, 'default');
    h.mediaStore.seed(other, UNKNOWN);
    const made: string[] = [];
    for (let n = 0; n < MEDIA_PAGE_SIZE; n += 1) {
      h.clock.advance(Temporal.Duration.from({ seconds: 1 }));
      made.push(
        unwrap(await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture(`p${n}`) } }))
          .id,
      );
    }
    const reader = h.admin('reader', [BLOG_POST_READ.key]);
    const first = unwrap(await h.cases.listMedia.execute(reader, { query: {} }));
    expect(first).toMatchObject({ page: 1, pageSize: MEDIA_PAGE_SIZE, hasMore: true });
    expect(first.items.map((item) => item.id)).toEqual([...made].reverse());
    expect(first.items[0]).toMatchObject({ width: 1600, height: 1067 });
    const second = unwrap(await h.cases.listMedia.execute(reader, { query: { page: '2' } }));
    expect(second).toMatchObject({ page: 2, hasMore: false });
    // The two fixture pictures, older than every upload; never the other Market's.
    expect(second.items.map((item) => item.id).sort()).toEqual([COVER, OTHER_IMAGE].sort());
    expect(refusal(await h.cases.listMedia.execute(reader, { query: { page: '0' } }))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'page', code: 'value' }],
    });
    expect(refusal(await h.cases.listMedia.execute(reader, { query: { size: 'x' } }))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'size', code: 'unknown-field' }],
    });
  });

  it('reads a rendition by its stored key; another Market, an unknown size or a changed file answer no picture', async () => {
    const h = blogHarness(code);
    const made = unwrap(
      await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture() } }),
    );
    const reader = h.admin('reader', [BLOG_POST_READ.key]);
    const tag = createHash('sha256').update('a picture').digest('hex').slice(0, 16);
    const thumb = unwrap(
      await h.cases.viewMediaFile.execute(reader, { media: made.id, size: 'thumb' }),
    );
    expect(thumb).toEqual({ bytes: Buffer.from(`thumb:${tag}`), contentType: 'image/jpeg' });

    for (const input of [
      { media: made.id, size: 'medium' },
      { media: made.id, size: '../large' },
      { media: 'not-an-id', size: 'large' },
      { media: UNKNOWN, size: 'large' },
    ]) {
      expect(refusal(await h.cases.viewMediaFile.execute(reader, input))).toEqual({
        code: 'blog.media-not-found',
      });
    }
    // The same id in the other Market is no picture there.
    const elsewhere = blogHarness(otherCode);
    expect(
      refusal(
        await elsewhere.cases.viewMediaFile.execute(
          elsewhere.admin('reader', [BLOG_POST_READ.key]),
          {
            media: made.id,
            size: 'large',
          },
        ),
      ),
    ).toEqual({ code: 'blog.media-not-found' });

    // A file changed behind the row is not served.
    h.objects.objects.set(`blog-media/${made.id}/large`, Buffer.from('tampered'));
    expect(
      refusal(await h.cases.viewMediaFile.execute(reader, { media: made.id, size: 'large' })),
    ).toEqual({
      code: 'blog.unavailable',
    });
  });

  it('refuses a cover or an image block that is not a picture of the Market, naming the path', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    // A picture of the other Market is not one of this Market.
    h.mediaStore.seed(testMarketContext(otherCode, 'default'), UNKNOWN);
    const refused = refusal(
      await h.cases.createPost.execute(writer(h), {
        body: {
          kind: 'news',
          content: content({
            categoryId: category,
            extra: {
              coverImageId: UNKNOWN,
              body: [
                { type: 'paragraph', text: 'Words.' },
                { type: 'image', imageId: OTHER_IMAGE, alt: 'Known' },
                { type: 'image', imageId: UNKNOWN, alt: 'Unknown' },
              ],
            },
          }),
        },
      }),
    );
    expect(refused).toEqual({
      code: 'validation.failed',
      fields: [
        { path: 'content.coverImageId', code: 'not-found' },
        { path: 'content.body[2].imageId', code: 'not-found' },
      ],
    });

    // The same on a draft save and on a reviewer's edit.
    const post = await createNews(h, writer(h), category);
    const bad = content({ categoryId: category, extra: { coverImageId: UNKNOWN } });
    expect(
      refusal(
        await h.cases.updateDraft.execute(writer(h), {
          post: post.id,
          body: { baseRowVersion: await h.base(post.id), content: bad },
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'content.coverImageId', code: 'not-found' }],
    });
    unwrap(await h.cases.submitPost.execute(writer(h), { post: post.id }));
    expect(
      refusal(
        await h.cases.reviewerEdit.execute(h.admin('reviewer', REVIEWER), {
          post: post.id,
          body: { content: bad },
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'content.coverImageId', code: 'not-found' }],
    });
  });

  it('holds a seller post to the same rule', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const sellerId = h.ids.next<'Seller'>();
    h.links.sellerAccess.set(sellerId, true);
    const refused = refusal(
      await h.cases.sellerCreatePost.execute(h.seller(sellerId, SELLER_KEYS), {
        body: {
          kind: 'news',
          content: content({ categoryId: category, extra: { coverImageId: UNKNOWN } }),
        },
      }),
    );
    expect(refused).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'content.coverImageId', code: 'not-found' }],
    });
  });

  it('still shows a draft that names a picture no longer in the library, and the checks stop it', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    // As a version stored before the library existed: its cover is in no library.
    h.mediaStore.media.delete(`${h.market.marketId}:${COVER}`);

    const viewed = unwrap(await h.cases.viewPost.execute(writer(h), { post: post.id }));
    expect(viewed.open?.content.coverImageId).toBe(COVER);
    const refused = refusal(await h.cases.submitPost.execute(writer(h), { post: post.id }));
    expect(refused).toEqual({
      code: 'blog.checks-failed',
      findings: [{ severity: 'error', code: 'image-not-found', path: 'coverImageId' }],
    });
  });

  it('fails the checks closed when the library cannot be read', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const post = await createNews(h, writer(h), category);
    h.mediaStore.down = true;
    const refused = refusal(await h.cases.submitPost.execute(writer(h), { post: post.id }));
    expect(refused).toEqual({
      code: 'blog.checks-failed',
      findings: [{ severity: 'error', code: 'images-unverifiable', path: null }],
    });
  });

  describe('the public picture read', () => {
    async function upload(h: ReturnType<typeof blogHarness>, text: string) {
      return unwrap(
        await h.cases.uploadMedia.execute(uploader(h), { body: { data: picture(text) } }),
      ).id;
    }

    /** A news post whose cover is `cover` and whose body shows `inBody`, written and sent. */
    async function sentPost(
      h: ReturnType<typeof blogHarness>,
      category: string,
      cover: string,
      inBody: string,
    ) {
      const base = content({ categoryId: category, title: `Pictures ${cover.slice(-6)}` });
      const created = unwrap(
        await h.cases.createPost.execute(writer(h), {
          body: {
            kind: 'news',
            content: {
              ...base,
              coverImageId: cover,
              body: [
                ...(base.body as unknown[]),
                { type: 'image', imageId: inBody, alt: 'Dates on a plate' },
              ],
            },
          },
        }),
      );
      unwrap(await h.cases.submitPost.execute(writer(h), { post: created.id }));
      return created.id;
    }

    const approve = async (h: ReturnType<typeof blogHarness>, post: string, versionNo = 1) =>
      unwrap(
        await h.cases.approvePost.execute(h.admin('reviewer', REVIEWER), {
          post,
          body: { versionNo },
        }),
      );
    const publish = async (h: ReturnType<typeof blogHarness>, post: string, versionNo = 1) =>
      unwrap(
        await h.cases.publishPost.execute(h.admin('publisher', PUBLISHER), {
          post,
          body: { versionNo },
        }),
      );
    const read = (h: ReturnType<typeof blogHarness>, media: string, size = 'large') =>
      h.cases.viewPublicImage.execute(h.anonymous(), { media, size });
    const notFound = { code: 'blog.media-not-found' };

    it('serves the cover and an image block of a live post to a visitor with no session, and nothing else', async () => {
      const h = blogHarness(code);
      const category = await aCategory(h);
      const cover = await upload(h, 'cover');
      const inBody = await upload(h, 'in body');
      const unused = await upload(h, 'unused');
      const post = await sentPost(h, category, cover, inBody);

      // In review, then approved: not on the site yet.
      expect(refusal(await read(h, cover))).toEqual(notFound);
      await approve(h, post);
      expect(refusal(await read(h, inBody))).toEqual(notFound);

      await publish(h, post);
      const tag = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);
      expect(unwrap(await read(h, cover))).toEqual({
        bytes: Buffer.from(`large:${tag('cover')}`),
        contentType: 'image/jpeg',
      });
      expect(unwrap(await read(h, inBody, 'thumb'))).toEqual({
        bytes: Buffer.from(`thumb:${tag('in body')}`),
        contentType: 'image/jpeg',
      });
      // A picture of the library that no live post shows, and every malformed or unknown input.
      for (const [media, size] of [
        [unused, 'large'],
        [cover, 'medium'],
        [cover, '../large'],
        ['not-an-id', 'large'],
        [UNKNOWN, 'large'],
      ] as const) {
        expect(refusal(await read(h, media, size))).toEqual(notFound);
      }
      // The same id in the other Market is no picture there.
      const elsewhere = blogHarness(otherCode);
      expect(refusal(await read(elsewhere, cover))).toEqual(notFound);
    });

    it('stops serving a picture once the post is paused or archived, and never serves one only in a newer draft', async () => {
      const h = blogHarness(code);
      const category = await aCategory(h);
      const cover = await upload(h, 'cover');
      const inBody = await upload(h, 'in body');
      const post = await sentPost(h, category, cover, inBody);
      await approve(h, post);
      await publish(h, post);

      // A newer draft of the live post names another picture: the live version still decides.
      const later = await upload(h, 'later');
      unwrap(
        await h.cases.updateDraft.execute(writer(h), {
          post,
          body: {
            baseRowVersion: await h.base(post),
            content: {
              ...content({ categoryId: category, title: 'A second look' }),
              coverImageId: later,
            },
          },
        }),
      );
      expect(refusal(await read(h, later))).toEqual(notFound);
      expect((await read(h, cover)).ok).toBe(true);

      unwrap(
        await h.cases.pausePost.execute(h.admin('pauser', ['blog.post.pause']), {
          post,
          body: { reason: 'Wrong price shown' },
        }),
      );
      expect(refusal(await read(h, cover))).toEqual(notFound);
      expect(refusal(await read(h, inBody))).toEqual(notFound);

      // Another live post that shows the same picture keeps it on the site.
      const other = await sentPost(h, category, inBody, inBody);
      await approve(h, other);
      await publish(h, other);
      expect((await read(h, inBody)).ok).toBe(true);
      unwrap(await h.cases.archivePost.execute(h.admin('publisher', PUBLISHER), { post: other }));
      expect(refusal(await read(h, inBody))).toEqual(notFound);
    });

    it('answers unavailable, never a picture, when the store or the file cannot be trusted', async () => {
      const h = blogHarness(code);
      const category = await aCategory(h);
      const cover = await upload(h, 'cover');
      const post = await sentPost(h, category, cover, cover);
      await approve(h, post);
      await publish(h, post);

      h.objects.objects.set(`blog-media/${cover}/large`, Buffer.from('tampered'));
      expect(refusal(await read(h, cover))).toEqual({ code: 'blog.unavailable' });
      h.mediaStore.down = true;
      expect(refusal(await read(h, cover, 'thumb'))).toEqual({ code: 'blog.unavailable' });
    });
  });
});
