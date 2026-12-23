import { Temporal, type Id } from '@mondapac/shared-kernel';
import {
  content,
  createNews,
  liveNews,
  refusal,
  SELLER_KEYS,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import { blogHarness, COVER, quietLogs } from '../../../../../test/support/blog-harness';
import type { AdminCategoryView } from '../taxonomy-flow';

// The category tree of blog upgrade PR 1.1, on both Market fixtures, behind the real gate and the
// in-memory store: two levels, page texts, the switch with the parent rule, slug change with a
// redirect, reorder and move, merge with Undo, archive and restore, counts and `deletable`. The
// pure rules are in domain/taxonomy-tree.spec.ts; the database's own guard of the same tree is
// test/db/blog-schema.db-spec.ts.

quietLogs();

const SELLER = '0197b000-0000-7000-8000-0000000000b1' as Id<'Seller'>;

type Harness = ReturnType<typeof blogHarness>;

describe.each([['AU'], ['ZZ']] as const)('blog categories in %s', (code) => {
  const taxonomist = (h: Harness) => h.admin('taxonomist', TAXONOMY);
  const writer = (h: Harness) => h.admin('writer', WRITER);
  const locale = (h: Harness) => h.deps.policy.of(h.market)!.defaultLocale;

  const create = async (h: Harness, slug: string, more: Record<string, unknown> = {}) =>
    unwrap(
      await h.cases.createCategory.execute(taxonomist(h), {
        body: { slug, names: { [locale(h)]: slug }, ...more },
      }),
    );
  const list = async (h: Harness) =>
    unwrap(await h.cases.listTaxonomy.execute(writer(h), undefined))
      .categories as readonly AdminCategoryView[];
  const view = async (h: Harness, id: string) => (await list(h)).find((c) => c.id === id)!;

  it("takes the Market's category-tree lock first in every category write (review must 1)", async () => {
    const h = blogHarness(code);
    const taken = () => h.repo.categoryLocks;
    const steps: [string, () => Promise<unknown>][] = [];
    const recipes = await create(h, 'recipes');
    const sweets = await create(h, 'sweets');
    const drinks = await create(h, 'drinks');
    expect(taken()).toBe(3);
    steps.push(
      [
        'update',
        () =>
          h.cases.updateCategory.execute(taxonomist(h), {
            category: recipes.id,
            body: { names: { [locale(h)]: 'Recipes' } },
          }),
      ],
      [
        'show',
        () =>
          h.cases.showCategory.execute(taxonomist(h), {
            category: recipes.id,
            body: { shown: false },
          }),
      ],
      [
        'reorder',
        () =>
          h.cases.reorderCategories.execute(taxonomist(h), {
            body: { parentId: null, ids: [sweets.id, recipes.id, drinks.id] },
          }),
      ],
      [
        'merge',
        () =>
          h.cases.mergeCategories.execute(taxonomist(h), {
            body: { targetId: recipes.id, sourceIds: [sweets.id] },
          }),
      ],
      ['unmerge', () => h.cases.unmergeCategory.execute(taxonomist(h), { category: sweets.id })],
      ['archive', () => h.cases.archiveCategory.execute(taxonomist(h), { category: drinks.id })],
      ['restore', () => h.cases.restoreCategory.execute(taxonomist(h), { category: drinks.id })],
      ['delete', () => h.cases.deleteCategory.execute(taxonomist(h), { category: drinks.id })],
    );
    for (const [name, step] of steps) {
      const before = taken();
      unwrap((await step()) as never);
      expect([name, taken()]).toEqual([name, before + 1]);
    }
  });

  it('creates a subcategory at the end of its level with texts and a cover, and audits it', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    await create(h, 'ramadan', { parentId: recipes.id });
    const quick = await create(h, 'quick-dinners', {
      parentId: recipes.id,
      coverImageId: COVER,
      texts: { [locale(h)]: { description: 'Ready in 30 minutes.', seoTitle: 'Quick dinners' } },
    });
    expect(quick).toMatchObject({
      parentId: recipes.id,
      position: 1,
      coverImageId: COVER,
      shown: true,
      shownOnSite: true,
      state: 'active',
      deletable: true,
      texts: {
        [locale(h)]: {
          description: 'Ready in 30 minutes.',
          seoTitle: 'Quick dinners',
          seoDescription: null,
        },
      },
    });
    expect(h.audits.filter((a) => a.action === 'blog.category.save')).toHaveLength(3);
  });

  it('keeps the tree at two levels and refuses a cover outside the library', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    const quick = await create(h, 'quick', { parentId: recipes.id });
    const news = await create(h, 'news');
    expect(
      refusal(
        await h.cases.createCategory.execute(taxonomist(h), {
          body: { slug: 'deep', names: { [locale(h)]: 'Deep' }, parentId: quick.id },
        }),
      ).code,
    ).toBe('blog.category-depth');
    expect(
      refusal(
        await h.cases.updateCategory.execute(taxonomist(h), {
          category: recipes.id,
          body: { names: { [locale(h)]: 'Recipes' }, parentId: news.id },
        }),
      ).code,
    ).toBe('blog.category-depth');
    expect(
      refusal(
        await h.cases.updateCategory.execute(taxonomist(h), {
          category: news.id,
          body: {
            names: { [locale(h)]: 'News' },
            coverImageId: '0197b000-0000-7000-8000-0000000000ee',
          },
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'coverImageId', code: 'not-found' }],
    });
  });

  it('refuses blocked words in a name or a page text', async () => {
    const h = blogHarness(code);
    const term = h.deps.policy.of(h.market)!.blockedTerms[0]!;
    expect(
      refusal(
        await h.cases.createCategory.execute(taxonomist(h), {
          body: {
            slug: 'tips',
            names: { [locale(h)]: 'Tips' },
            texts: { [locale(h)]: { seoDescription: `A ${term} page` } },
          },
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [{ path: `texts.${locale(h)}.seoDescription`, code: 'blocked-term' }],
    });
  });

  it('changes the address, keeps the old one as a redirect and lets it take it back', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    const other = await create(h, 'other');
    unwrap(
      await h.cases.updateCategory.execute(taxonomist(h), {
        category: recipes.id,
        body: { slug: 'cooking', names: { [locale(h)]: 'Cooking' } },
      }),
    );
    expect(await h.deps.posts.findCategoryRedirect(h.market, 'recipes')).toBe(recipes.id);
    // Another category cannot take the old address, nor the new one.
    for (const slug of ['recipes', 'cooking']) {
      expect(
        refusal(
          await h.cases.updateCategory.execute(taxonomist(h), {
            category: other.id,
            body: { slug, names: { [locale(h)]: 'Other' } },
          }),
        ).code,
      ).toBe('blog.category-slug-taken');
    }
    expect(
      refusal(
        await h.cases.createCategory.execute(taxonomist(h), {
          body: { slug: 'recipes', names: { [locale(h)]: 'x' } },
        }),
      ).code,
    ).toBe('blog.category-slug-taken');
    unwrap(
      await h.cases.updateCategory.execute(taxonomist(h), {
        category: recipes.id,
        body: { slug: 'recipes', names: { [locale(h)]: 'Recipes' } },
      }),
    );
    expect(await h.deps.posts.findCategoryRedirect(h.market, 'recipes')).toBeNull();
    expect(await h.deps.posts.findCategoryRedirect(h.market, 'cooking')).toBe(recipes.id);
  });

  it('hides a parent and takes its subcategories off the site without changing their switch', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    const quick = await create(h, 'quick', { parentId: recipes.id });
    unwrap(
      await h.cases.showCategory.execute(taxonomist(h), {
        category: recipes.id,
        body: { shown: false },
      }),
    );
    expect(await view(h, quick.id)).toMatchObject({
      shown: true,
      shownOnSite: false,
      hiddenByParent: true,
    });
    const publicTaxonomy = unwrap(await h.cases.viewPublicTaxonomy.execute(h.anonymous(), {}));
    expect(publicTaxonomy.categories).toEqual([]);
    expect(h.audits.map((a) => a.action)).toContain('blog.category.show');
  });

  it('orders a level and moves a category in from another level; a stale list is refused', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    const news = await create(h, 'news');
    const quick = await create(h, 'quick', { parentId: recipes.id });
    const ramadan = await create(h, 'ramadan');
    const moved = unwrap(
      await h.cases.reorderCategories.execute(taxonomist(h), {
        body: { parentId: recipes.id, ids: [ramadan.id, quick.id] },
      }),
    ).categories;
    expect(moved.find((c) => c.id === ramadan.id)).toMatchObject({
      parentId: recipes.id,
      position: 0,
    });
    expect(moved.find((c) => c.id === quick.id)).toMatchObject({ position: 1 });
    expect(
      refusal(
        await h.cases.reorderCategories.execute(taxonomist(h), {
          body: { parentId: null, ids: [news.id] },
        }),
      ).code,
    ).toBe('conflict.stale');
    expect(
      refusal(
        await h.cases.reorderCategories.execute(taxonomist(h), {
          body: { parentId: quick.id, ids: [news.id] },
        }),
      ).code,
    ).toBe('blog.category-depth');
  });

  it('merges with distinct counts, moves a later draft to the target, and undoes the merge', async () => {
    const h = blogHarness(code);
    const lamb = await create(h, 'lamb');
    const meat = await create(h, 'meat');
    const roasts = await create(h, 'roasts', { parentId: lamb.id });
    const live = await liveNews(h, lamb.id, 'Slow roast');
    // A draft of another post sits in the source until the merge.
    const draft = await createNews(h, writer(h), lamb.id, 'Kebabs');
    await liveNews(h, meat.id, 'Butcher tips');

    const target = unwrap(
      await h.cases.mergeCategories.execute(taxonomist(h), {
        body: { targetId: meat.id, sourceIds: [lamb.id] },
      }),
    );
    expect(target.counts).toMatchObject({ live: 2, all: 3 });
    expect(await view(h, lamb.id)).toMatchObject({ state: 'merged', mergedIntoId: meat.id });
    expect(await view(h, roasts.id)).toMatchObject({ parentId: meat.id, state: 'active' });
    // The live version keeps its category id (versions are never rewritten).
    const stored = h.repo.allVersions(h.market, live.id);
    expect(stored.every((v) => v.content.categoryId === lamb.id)).toBe(true);

    // The next save of the open draft moves it to the target.
    h.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    const saved = unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: draft.id,
        body: {
          content: content({ categoryId: lamb.id, title: 'Kebabs' }),
          baseRowVersion: await h.base(draft.id),
        },
      }),
    );
    expect(saved.open?.content.categoryId).toBe(meat.id);

    const undone = unwrap(
      await h.cases.unmergeCategory.execute(taxonomist(h), { category: lamb.id }),
    );
    expect(undone).toMatchObject({
      draftsSavedSinceMerge: 1,
      movedToTopLevel: false,
      category: { state: 'active', mergedIntoId: null },
    });
    expect((await view(h, lamb.id)).counts).toMatchObject({ live: 1, all: 1 });
    expect(h.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'blog.category.merge',
        'blog.category.unmerge',
        'blog.category.move',
      ]),
    );
  });

  it('keeps a merge one step: merging the target again points the earlier sources at the new one', async () => {
    const h = blogHarness(code);
    const a = await create(h, 'aaa');
    const b = await create(h, 'bbb');
    const c = await create(h, 'ccc');
    unwrap(
      await h.cases.mergeCategories.execute(taxonomist(h), {
        body: { targetId: b.id, sourceIds: [a.id] },
      }),
    );
    unwrap(
      await h.cases.mergeCategories.execute(taxonomist(h), {
        body: { targetId: c.id, sourceIds: [b.id] },
      }),
    );
    expect((await view(h, a.id)).mergedIntoId).toBe(c.id);
    expect((await view(h, b.id)).mergedIntoId).toBe(c.id);
    expect(
      refusal(
        await h.cases.mergeCategories.execute(taxonomist(h), {
          body: { targetId: a.id, sourceIds: [c.id] },
        }),
      ).code,
    ).toBe('blog.category-not-active');
    expect(
      refusal(
        await h.cases.updateCategory.execute(taxonomist(h), {
          category: a.id,
          body: { names: { [locale(h)]: 'x' } },
        }),
      ).code,
    ).toBe('blog.category-not-active');
  });

  it('archives only without active subcategories, refuses it on a draft, and restores at the top level when the parent is gone', async () => {
    const h = blogHarness(code);
    const recipes = await create(h, 'recipes');
    const quick = await create(h, 'quick', { parentId: recipes.id });
    expect(
      refusal(await h.cases.archiveCategory.execute(taxonomist(h), { category: recipes.id })).code,
    ).toBe('blog.category-has-subcategories');
    unwrap(await h.cases.archiveCategory.execute(taxonomist(h), { category: quick.id }));
    unwrap(await h.cases.archiveCategory.execute(taxonomist(h), { category: recipes.id }));
    expect(
      refusal(
        await h.cases.createPost.execute(writer(h), {
          body: { kind: 'news', content: content({ categoryId: quick.id }) },
        }),
      ),
    ).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'content.categoryId', code: 'archived' }],
    });
    const back = unwrap(
      await h.cases.restoreCategory.execute(taxonomist(h), { category: quick.id }),
    );
    expect(back).toMatchObject({
      movedToTopLevel: true,
      category: { parentId: null, state: 'active' },
    });
    h.links.sellerAccess.set(SELLER, true);
    const seller = unwrap(
      await h.cases.sellerListTaxonomy.execute(h.seller(SELLER, SELLER_KEYS), undefined),
    );
    expect(seller.categories.map((c) => c.id)).toEqual([quick.id]);
  });

  it('marks deletable only a category no version, subcategory or merge holds, and deletes its old addresses', async () => {
    const h = blogHarness(code);
    const used = await create(h, 'used');
    const parent = await create(h, 'parent');
    await create(h, 'child', { parentId: parent.id });
    const free = await create(h, 'free');
    await createNews(h, writer(h), used.id, 'Hello');
    const views = await list(h);
    const deletable = Object.fromEntries(views.map((c) => [c.slug, c.deletable]));
    expect(deletable).toEqual({ used: false, parent: false, child: true, free: true });
    expect(
      refusal(await h.cases.deleteCategory.execute(taxonomist(h), { category: parent.id })).code,
    ).toBe('blog.category-has-subcategories');
    unwrap(
      await h.cases.updateCategory.execute(taxonomist(h), {
        category: free.id,
        body: { slug: 'free-2', names: { [locale(h)]: 'Free' } },
      }),
    );
    unwrap(await h.cases.deleteCategory.execute(taxonomist(h), { category: free.id }));
    expect(await h.deps.posts.findCategoryRedirect(h.market, 'free')).toBeNull();
  });
});
