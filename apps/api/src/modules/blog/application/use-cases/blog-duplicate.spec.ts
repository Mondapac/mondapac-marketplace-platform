import {
  aCategory,
  content,
  eventDetails,
  liveNews,
  PUBLISHER,
  refusal,
  REVIEWER,
  SELLER_KEYS,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import {
  blogHarness,
  BRAND_A,
  OTHER_IMAGE,
  PRODUCT_A,
  quietLogs,
} from '../../../../../test/support/blog-harness';

// Duplicate in the same Market (blog upgrade PR 5.1): a full copy of a platform post as a new
// draft of the caller's, with its cards, images, links, category, tags, cover, SEO and event. The
// source is never changed. Both Market fixtures.

quietLogs();

type Harness = ReturnType<typeof blogHarness>;

describe.each([['AU'], ['ZZ']] as const)('duplicate a blog post in %s', (code) => {
  const writer = (h: Harness) => h.admin('writer', WRITER);
  const other = (h: Harness) => h.admin('second-writer', WRITER);

  async function richPost(h: Harness) {
    const category = await aCategory(h);
    const tag = unwrap(
      await h.cases.createTag.execute(h.admin('taxonomist', TAXONOMY), { body: { name: 'Eid' } }),
    );
    h.links.onSale.set(PRODUCT_A, new Set());
    const body = {
      kind: 'product',
      content: content({
        categoryId: category,
        title: 'Eid table',
        links: [
          { type: 'product', id: PRODUCT_A },
          { type: 'brand', id: BRAND_A },
        ],
        extra: {
          tagIds: [tag.id],
          seoTitle: 'Eid table ideas',
          seoDescription: 'What to cook for Eid',
          body: [
            { type: 'paragraph', text: 'Start with dates.' },
            { type: 'image', imageId: OTHER_IMAGE, alt: 'Dates on a plate' },
            { type: 'product_cards', productIds: [PRODUCT_A] },
          ],
        },
      }),
    };
    return unwrap(await h.cases.createPost.execute(writer(h), { body }));
  }

  it('copies everything into a new draft of the caller, with a -copy slug, and audits it', async () => {
    const h = blogHarness(code);
    const source = await richPost(h);
    const copy = unwrap(await h.cases.duplicatePost.execute(other(h), { post: source.id }));

    expect(copy.id).not.toBe(source.id);
    expect(copy).toMatchObject({
      kind: 'product',
      slug: `${source.slug}-copy`,
      status: 'draft',
      ownerType: 'platform',
      sellerId: null,
      featured: false,
    });
    expect(copy.live).toBeNull();
    expect(copy.versions).toHaveLength(1);
    expect(copy.open).toMatchObject({ versionNo: 1, state: 'draft' });
    expect(copy.open?.content).toEqual(source.open?.content);
    expect(copy.open?.content).toMatchObject({
      title: 'Eid table',
      seoTitle: 'Eid table ideas',
      coverAlt: 'A laid table with dates',
    });
    expect(copy.open?.content.body.map((block) => block.type)).toEqual([
      'paragraph',
      'image',
      'product_cards',
    ]);
    expect(copy.open?.content.tagIds).toHaveLength(1);
    expect(copy.open?.content.links.map((link) => link.type).sort()).toEqual(['brand', 'product']);

    const audit = h.audits.find((a) => a.action === 'blog.post.duplicate');
    expect(audit).toMatchObject({
      targetId: copy.id,
      after: { kind: 'product', sourcePostId: source.id, sourceVersionNo: 1 },
    });

    // The source is untouched: same slug, one version, same content.
    const again = unwrap(await h.cases.viewPost.execute(writer(h), { post: source.id }));
    expect(again.slug).toBe(source.slug);
    expect(again.versions).toHaveLength(1);
    expect(again.open?.content).toEqual(source.open?.content);
  });

  it('gives a second copy the next free slug', async () => {
    const h = blogHarness(code);
    const source = await richPost(h);
    const first = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: source.id }));
    const second = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: source.id }));
    expect(first.slug).toBe(`${source.slug}-copy`);
    expect(second.slug).toBe(`${source.slug}-copy-2`);
  });

  it('copies the open draft of a live post, not its live version', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const live = await liveNews(h, category, 'Ramadan table ideas');
    unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: live.id,
        body: {
          content: content({ categoryId: category, title: 'Ramadan table, updated' }),
          baseRowVersion: await h.base(live.id),
        },
      }),
    );
    const copy = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: live.id }));
    expect(copy.open?.content.title).toBe('Ramadan table, updated');
    expect(copy.status).toBe('draft');
    expect(copy.live).toBeNull();
    expect(h.audits.find((a) => a.action === 'blog.post.duplicate')?.after).toMatchObject({
      sourceVersionNo: 2,
    });
  });

  it('copies a live post with no open draft from its live version', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const live = await liveNews(h, category, 'Ramadan table ideas');
    const copy = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: live.id }));
    expect(copy.open?.content).toEqual(live.live?.content);
  });

  it('copies a merged category as its target and leaves an archived one out (PR 1.1)', async () => {
    const h = blogHarness(code);
    const taxonomist = h.admin('taxonomist', TAXONOMY);
    const merged = await aCategory(h, 'merged-away');
    const target = await aCategory(h, 'merge-target');
    const archived = await aCategory(h, 'archived-one');
    const intoMerged = await liveNews(h, merged, 'Filed under a merged category');
    const intoArchived = await liveNews(h, archived, 'Filed under an archived category');
    unwrap(
      await h.cases.mergeCategories.execute(taxonomist, {
        body: { targetId: target, sourceIds: [merged] },
      }),
    );
    unwrap(await h.cases.archiveCategory.execute(taxonomist, { category: archived }));

    const first = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: intoMerged.id }));
    expect(first.open?.content.categoryId).toBe(target);
    const second = unwrap(
      await h.cases.duplicatePost.execute(writer(h), { post: intoArchived.id }),
    );
    expect(second.open?.content.categoryId).toBeNull();
    expect(second.status).toBe('draft');
  });

  it('keeps the event details and starts its status again as scheduled', async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const created = unwrap(
      await h.cases.createPost.execute(writer(h), {
        body: {
          kind: 'event',
          content: content({ categoryId: category, title: 'Open day', event: eventDetails(h) }),
        },
      }),
    );
    unwrap(await h.cases.submitPost.execute(writer(h), { post: created.id }));
    unwrap(
      await h.cases.approvePost.execute(h.admin('reviewer', REVIEWER), {
        post: created.id,
        body: { versionNo: 1 },
      }),
    );
    unwrap(
      await h.cases.publishPost.execute(h.admin('publisher', PUBLISHER), {
        post: created.id,
        body: { versionNo: 1 },
      }),
    );
    const changed = unwrap(
      await h.cases.changeEventStatus.execute(writer(h), {
        post: created.id,
        body: { status: 'postponed', message: 'New date soon.' },
      }),
    );
    const copy = unwrap(await h.cases.duplicatePost.execute(writer(h), { post: created.id }));
    expect(copy.kind).toBe('event');
    expect(copy.open?.content.event).toEqual({
      ...changed.live!.content.event!,
      eventStatus: 'scheduled',
      statusMessage: null,
    });
  });

  it("refuses a seller's post and a post that is not in the Market", async () => {
    const h = blogHarness(code);
    const category = await aCategory(h);
    const sellerId = h.ids.next<'Seller'>();
    h.links.sellerAccess.set(sellerId, true);
    h.links.onSale.set(PRODUCT_A, new Set([sellerId]));
    const sellers = unwrap(
      await h.cases.sellerCreatePost.execute(h.seller(sellerId, SELLER_KEYS), {
        body: {
          kind: 'product',
          content: content({
            categoryId: category,
            title: 'Our dates',
            links: [{ type: 'product', id: PRODUCT_A }],
          }),
        },
      }),
    );
    expect(
      refusal(await h.cases.duplicatePost.execute(writer(h), { post: sellers.id })),
    ).toMatchObject({ code: 'blog.seller-owned' });
    expect(
      refusal(
        await h.cases.duplicatePost.execute(writer(h), {
          post: '0197b000-0000-7000-8000-0000000000ff',
        }),
      ),
    ).toMatchObject({ code: 'blog.post-not-found' });
    expect(h.audits.some((a) => a.action === 'blog.post.duplicate')).toBe(false);
  });

  it('refuses a seller caller even with the seller key', async () => {
    const h = blogHarness(code);
    const source = await richPost(h);
    const sellerId = h.ids.next<'Seller'>();
    h.links.sellerAccess.set(sellerId, true);
    const refused = refusal(
      await h.cases.duplicatePost.execute(h.seller(sellerId, SELLER_KEYS), { post: source.id }),
    );
    expect(refused.code).toBe('access.denied');
  });
});
