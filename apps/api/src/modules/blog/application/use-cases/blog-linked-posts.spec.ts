import { Temporal } from '@mondapac/shared-kernel';
import {
  aCategory,
  content,
  PAUSER,
  PUBLISHER,
  refusal,
  REVIEWER,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import {
  BRAND_A,
  blogHarness,
  PRODUCT_A,
  PRODUCT_B,
  quietLogs,
} from '../../../../../test/support/blog-harness';
import { LINKED_POSTS_LIMIT } from '../public-flow';

// "From the blog" (blog upgrade PR 4.6) on both Market fixtures, behind the real gate and the
// in-memory store: the live posts that link a product (by id) or a brand (by its page address,
// named by catalog), at most three, never a draft or a post taken off the site. The database side
// of the link filter is in test/db/blog-flows.db-spec.ts.

quietLogs();

type Harness = ReturnType<typeof blogHarness>;
type Link = { readonly type: 'product' | 'brand'; readonly id: string };

describe.each([['AU'], ['ZZ']] as const)(
  'blog posts linked to a product or brand in %s',
  (code) => {
    const writer = (h: Harness) => h.admin('writer', WRITER);

    /** A news post with these links, taken live (or left a draft with `live: false`). */
    async function post(h: Harness, categoryId: string, title: string, links: Link[], live = true) {
      const made = unwrap(
        await h.cases.createPost.execute(writer(h), {
          body: { kind: 'news', content: content({ categoryId, title, links }) },
        }),
      );
      if (!live) return made;
      unwrap(await h.cases.submitPost.execute(writer(h), { post: made.id }));
      unwrap(
        await h.cases.approvePost.execute(h.admin('reviewer', REVIEWER), {
          post: made.id,
          body: { versionNo: 1 },
        }),
      );
      const published = unwrap(
        await h.cases.publishPost.execute(h.admin('publisher', PUBLISHER), {
          post: made.id,
          body: { versionNo: 1 },
        }),
      );
      // Each post goes live a minute after the one before, so "newest first" is well defined.
      h.clock.advance(Temporal.Duration.from({ minutes: 1 }));
      return published;
    }

    const linked = (h: Harness, query: Record<string, string>) =>
      h.cases.viewLinkedPosts.execute(h.anonymous(), { query });

    const titles = async (h: Harness, query: Record<string, string>) =>
      unwrap(await linked(h, query)).items.map((card) => card.title);

    it('lists the live posts that link the product, newest first, at most three', async () => {
      const h = blogHarness(code);
      h.links.onSale.set(PRODUCT_A, new Set());
      h.links.onSale.set(PRODUCT_B, new Set());
      const category = await aCategory(h);
      const product = { type: 'product', id: PRODUCT_A } as const;
      await post(h, category, 'First', [product]);
      await post(h, category, 'Second', [product, { type: 'brand', id: BRAND_A }]);
      await post(h, category, 'Other product', [{ type: 'product', id: PRODUCT_B }]);
      await post(h, category, 'Third', [product]);
      await post(h, category, 'Fourth', [product]);
      await post(h, category, 'Draft', [product], false);

      expect(LINKED_POSTS_LIMIT).toBe(3);
      expect(await titles(h, { product: PRODUCT_A })).toEqual(['Fourth', 'Third', 'Second']);
      expect(await titles(h, { product: PRODUCT_B })).toEqual(['Other product']);
      // A card is a list card: the site's category, no body.
      const [card] = unwrap(await linked(h, { product: PRODUCT_B })).items;
      expect(card).toMatchObject({ kind: 'news', category: { slug: 'recipes' } });
      expect(card).not.toHaveProperty('body');
      // Nothing links this product: no items, not an error.
      expect(await titles(h, { product: '0197b000-0000-7000-8000-0000000000ff' })).toEqual([]);
    });

    it('reads a brand by its page address through catalog; an unknown address answers no items', async () => {
      const h = blogHarness(code);
      const category = await aCategory(h);
      await post(h, category, 'Brand story', [{ type: 'brand', id: BRAND_A }]);
      h.links.brandSlugs.set('acme-tea', BRAND_A);

      expect(await titles(h, { brand: 'acme-tea' })).toEqual(['Brand story']);
      expect(await titles(h, { brand: 'no-such-brand' })).toEqual([]);
      // The id of the brand is not an address.
      expect(refusal(await linked(h, { brand: BRAND_A.toUpperCase() })).code).toBe(
        'validation.failed',
      );

      // Catalog down: the read fails closed, the site leaves the section out.
      h.links.brandsDown = true;
      expect(refusal(await linked(h, { brand: 'acme-tea' }))).toEqual({ code: 'blog.unavailable' });
    });

    it('drops a post taken off the site and shows it again when it is back', async () => {
      const h = blogHarness(code);
      h.links.onSale.set(PRODUCT_A, new Set());
      const category = await aCategory(h);
      const live = await post(h, category, 'Paused one', [{ type: 'product', id: PRODUCT_A }]);
      expect(await titles(h, { product: PRODUCT_A })).toEqual(['Paused one']);

      unwrap(
        await h.cases.pausePost.execute(h.admin('pauser', PAUSER), {
          post: live.id,
          body: { reason: 'Wrong price shown' },
        }),
      );
      expect(await titles(h, { product: PRODUCT_A })).toEqual([]);
      unwrap(await h.cases.resumePost.execute(h.admin('publisher', PUBLISHER), { post: live.id }));
      expect(await titles(h, { product: PRODUCT_A })).toEqual(['Paused one']);
    });

    it('keeps a post whose category left the site, with no category', async () => {
      const h = blogHarness(code);
      h.links.onSale.set(PRODUCT_A, new Set());
      const category = await aCategory(h);
      await post(h, category, 'Hidden category', [{ type: 'product', id: PRODUCT_A }]);
      unwrap(
        await h.cases.showCategory.execute(h.admin('taxonomist', TAXONOMY), {
          category,
          body: { shown: false },
        }),
      );
      const [card] = unwrap(await linked(h, { product: PRODUCT_A })).items;
      expect(card).toMatchObject({ title: 'Hidden category', category: null, categoryId: null });
    });

    it('asks for exactly one of product and brand, as an id and an address', async () => {
      const h = blogHarness(code);
      const field = async (query: Record<string, string>) =>
        (refusal(await linked(h, query)) as { fields?: unknown }).fields;
      expect(await field({})).toEqual([{ path: 'product', code: 'required' }]);
      expect(await field({ product: PRODUCT_A, brand: 'acme-tea' })).toEqual([
        { path: 'product', code: 'value' },
      ]);
      expect(await field({ product: 'not-an-id' })).toEqual([{ path: 'product', code: 'format' }]);
      expect(await field({ brand: 'Not A Slug' })).toEqual([{ path: 'brand', code: 'format' }]);
      expect(await field({ product: PRODUCT_A, page: '2' })).toEqual([
        { path: 'page', code: 'unknown-field' },
      ]);
    });
  },
);
