import {
  content,
  PUBLISHER,
  refusal,
  REVIEWER,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../../../../../test/support/blog-fixtures';
import { blogHarness, quietLogs } from '../../../../../test/support/blog-harness';
import type { PublicCategory } from '../public-flow';

// The public reads of blog upgrade PR 4.2, on both Market fixtures, behind the real gate and the
// in-memory store: merge sets, hidden and archived categories with the parent rule, old and merged
// addresses, hidden and merged tags, and distinct counts. The pure rules are in
// domain/public-reads.spec.ts; the database side (the listed filter, category covers) in
// test/db/blog-flows.db-spec.ts and test/db/blog-media.db-spec.ts.

quietLogs();

type Harness = ReturnType<typeof blogHarness>;

describe.each([['AU'], ['ZZ']] as const)('blog public reads in %s', (code) => {
  const taxonomist = (h: Harness) => h.admin('taxonomist', TAXONOMY);
  const writer = (h: Harness) => h.admin('writer', WRITER);
  const locale = (h: Harness) => h.deps.policy.of(h.market)!.defaultLocale;

  const category = async (h: Harness, slug: string, more: Record<string, unknown> = {}) =>
    unwrap(
      await h.cases.createCategory.execute(taxonomist(h), {
        body: { slug, names: { [locale(h)]: slug.toUpperCase() }, ...more },
      }),
    ).id;
  const tag = async (h: Harness, name: string) =>
    unwrap(await h.cases.createTag.execute(taxonomist(h), { body: { name } })).id;

  /** A news post with the category and tags, taken live. */
  const live = async (h: Harness, categoryId: string, title: string, tagIds: string[] = []) => {
    const made = unwrap(
      await h.cases.createPost.execute(writer(h), {
        body: { kind: 'news', content: content({ categoryId, title, extra: { tagIds } }) },
      }),
    );
    unwrap(await h.cases.submitPost.execute(writer(h), { post: made.id }));
    unwrap(
      await h.cases.approvePost.execute(h.admin('reviewer', REVIEWER), {
        post: made.id,
        body: { versionNo: 1 },
      }),
    );
    return unwrap(
      await h.cases.publishPost.execute(h.admin('publisher', PUBLISHER), {
        post: made.id,
        body: { versionNo: 1 },
      }),
    );
  };

  /** Every page of the list (the Market's page size may be small). */
  const posts = async (h: Harness, query: Record<string, string> = {}) => {
    const items = [];
    for (let page = 1; ; page += 1) {
      const answer = unwrap(
        await h.cases.viewPublishedPosts.execute(h.anonymous(), {
          query: { ...query, page: String(page) },
        }),
      );
      items.push(...answer.items);
      if (!answer.hasMore) return items;
    }
  };
  const slugs = async (h: Harness, query: Record<string, string> = {}) =>
    (await posts(h, query)).map((p) => p.slug).sort();
  const taxonomy = async (h: Harness) =>
    unwrap(await h.cases.viewPublicTaxonomy.execute(h.anonymous(), {}));
  const categoryPage = (h: Harness, slug: string) =>
    h.cases.viewPublicCategory.execute(h.anonymous(), { slug });
  const tagPage = (h: Harness, slug: string) =>
    h.cases.viewPublicTag.execute(h.anonymous(), { slug });
  const shown = (list: readonly PublicCategory[], slug: string) =>
    list.find((c) => c.slug === slug);

  it('reads a merged category through its target: posts, cards, address and counts; Undo merge restores it', async () => {
    const h = blogHarness(code);
    const recipes = await category(h, 'recipes');
    const sweets = await category(h, 'sweets');
    const roast = await live(h, recipes, 'Slow roast lamb');
    const baklava = await live(h, sweets, 'Baklava at home');

    unwrap(
      await h.cases.mergeCategories.execute(taxonomist(h), {
        body: { targetId: recipes, sourceIds: [sweets] },
      }),
    );
    expect(await slugs(h, { category: 'recipes' })).toEqual([baklava.slug, roast.slug].sort());
    // The merged category's address filters by its target too.
    expect(await slugs(h, { category: 'sweets' })).toEqual([baklava.slug, roast.slug].sort());
    const card = (await posts(h)).find((p) => p.slug === baklava.slug)!;
    expect(card.categoryId).toBe(recipes);
    expect(card.category).toEqual({ id: recipes, slug: 'recipes', name: 'RECIPES' });
    const post = unwrap(
      await h.cases.viewPublishedPost.execute(h.anonymous(), { slug: baklava.slug }),
    );
    expect(post.kind === 'post' && post.post.category?.slug).toBe('recipes');

    expect(unwrap(await categoryPage(h, 'sweets'))).toEqual({ kind: 'redirect', slug: 'recipes' });
    const page = unwrap(await categoryPage(h, 'recipes'));
    expect(page).toMatchObject({
      kind: 'category',
      category: { slug: 'recipes', posts: 2, postsWithSubcategories: 2, parent: null },
    });
    const { categories } = await taxonomy(h);
    expect(shown(categories, 'recipes')?.posts).toBe(2);
    expect(shown(categories, 'sweets')).toBeUndefined();

    unwrap(await h.cases.unmergeCategory.execute(taxonomist(h), { category: sweets }));
    expect(await slugs(h, { category: 'recipes' })).toEqual([roast.slug]);
    expect(unwrap(await categoryPage(h, 'sweets'))).toMatchObject({ kind: 'category' });
    expect(shown((await taxonomy(h)).categories, 'sweets')?.posts).toBe(1);
  });

  it('follows an old category address to the current one, and reads it in the list filter', async () => {
    const h = blogHarness(code);
    const recipes = await category(h, 'recipes');
    const roast = await live(h, recipes, 'Slow roast lamb');
    unwrap(
      await h.cases.updateCategory.execute(taxonomist(h), {
        category: recipes,
        body: { names: { [locale(h)]: 'Cooking' }, slug: 'cooking' },
      }),
    );
    expect(unwrap(await categoryPage(h, 'recipes'))).toEqual({ kind: 'redirect', slug: 'cooking' });
    expect(await slugs(h, { category: 'recipes' })).toEqual([roast.slug]);
    expect(refusal(await categoryPage(h, 'nothing-here')).code).toBe('blog.not-found');
    expect(await slugs(h, { category: 'nothing-here' })).toEqual([]);
  });

  it('lists a top-level category with its subcategories on the site, and applies the parent rule when hidden', async () => {
    const h = blogHarness(code);
    const drinks = await category(h, 'drinks');
    const tea = await category(h, 'tea', { parentId: drinks });
    const coffee = await category(h, 'coffee', { parentId: drinks });
    const chai = await live(h, tea, 'Masala chai');
    const flatWhite = await live(h, coffee, 'Flat white');
    const juice = await live(h, drinks, 'Fresh juice');

    expect(await slugs(h, { category: 'drinks' })).toEqual(
      [chai.slug, flatWhite.slug, juice.slug].sort(),
    );
    expect(await slugs(h, { category: 'tea' })).toEqual([chai.slug]);
    const page = unwrap(await categoryPage(h, 'drinks'));
    expect(page.kind === 'category' && page.category).toMatchObject({
      posts: 1,
      postsWithSubcategories: 3,
      subcategories: [
        { slug: 'tea', posts: 1 },
        { slug: 'coffee', posts: 1 },
      ],
    });
    // A page reads only the posts of its own set; only the taxonomy reads every post.
    h.repo.siteUseReads.length = 0;
    await categoryPage(h, 'drinks');
    await taxonomy(h);
    expect(h.repo.siteUseReads).toEqual(['only', 'all']);
    const teaPage = unwrap(await categoryPage(h, 'tea'));
    expect(teaPage.kind === 'category' && teaPage.category.parent).toEqual({
      id: drinks,
      slug: 'drinks',
      name: 'DRINKS',
    });

    // A hidden subcategory leaves the parent's page; its posts stay on the site with no category.
    unwrap(
      await h.cases.showCategory.execute(taxonomist(h), {
        category: coffee,
        body: { shown: false },
      }),
    );
    expect(await slugs(h, { category: 'drinks' })).toEqual([chai.slug, juice.slug].sort());
    expect(refusal(await categoryPage(h, 'coffee')).code).toBe('blog.not-found');
    expect((await posts(h)).find((p) => p.slug === flatWhite.slug)?.category).toBeNull();
    const after = unwrap(await categoryPage(h, 'drinks'));
    expect(after.kind === 'category' && after.category.subcategories.map((c) => c.slug)).toEqual([
      'tea',
    ]);

    // Hiding the parent takes its subcategories off the site too, without changing their switch.
    unwrap(
      await h.cases.showCategory.execute(taxonomist(h), {
        category: drinks,
        body: { shown: false },
      }),
    );
    expect(refusal(await categoryPage(h, 'tea')).code).toBe('blog.not-found');
    expect(await slugs(h, { category: 'tea' })).toEqual([]);
    expect((await taxonomy(h)).categories).toEqual([]);
    const cards = await posts(h);
    expect(cards.map((p) => p.slug).sort()).toEqual([chai.slug, flatWhite.slug, juice.slug].sort());
    expect(cards.every((p) => p.category === null && p.categoryId === null)).toBe(true);
  });

  it('takes an archived category off the site: posts shown with no category, page 404', async () => {
    const h = blogHarness(code);
    const news = await category(h, 'news');
    const post = await live(h, news, 'Same-day delivery');
    unwrap(await h.cases.archiveCategory.execute(taxonomist(h), { category: news }));
    expect(refusal(await categoryPage(h, 'news')).code).toBe('blog.not-found');
    expect(await slugs(h, { category: 'news' })).toEqual([]);
    expect((await posts(h)).map((p) => [p.slug, p.category])).toEqual([[post.slug, null]]);
  });

  it('shows tags through their merge targets, each once, leaves hidden ones out and counts distinct posts', async () => {
    const h = blogHarness(code);
    const recipes = await category(h, 'recipes');
    const lamb = await tag(h, 'Lamb');
    const mutton = await tag(h, 'Mutton');
    const eid = await tag(h, 'Eid');
    const both = await live(h, recipes, 'Roast for Eid', [lamb, mutton, eid]);
    const one = await live(h, recipes, 'Mutton curry', [mutton]);

    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb, sourceIds: [mutton] },
      }),
    );
    const card = (await posts(h)).find((p) => p.slug === both.slug)!;
    expect(card.tagIds).toEqual(expect.arrayContaining([lamb, eid]));
    expect(card.tagIds).toHaveLength(2);
    expect(card.tags.find((t) => t.id === lamb)).toEqual({ id: lamb, slug: 'lamb', name: 'Lamb' });
    expect((await posts(h)).find((p) => p.slug === one.slug)!.tagIds).toEqual([lamb]);
    expect(await slugs(h, { tag: 'lamb' })).toEqual([both.slug, one.slug].sort());
    expect(await slugs(h, { tag: 'mutton' })).toEqual([both.slug, one.slug].sort());

    expect(unwrap(await tagPage(h, 'mutton'))).toEqual({ kind: 'redirect', slug: 'lamb' });
    expect(unwrap(await tagPage(h, 'lamb'))).toEqual({
      kind: 'tag',
      tag: { id: lamb, slug: 'lamb', name: 'Lamb', description: null, posts: 2, noindex: true },
    });
    h.repo.siteUseReads.length = 0;
    await tagPage(h, 'lamb');
    expect(h.repo.siteUseReads).toEqual(['only']);
    const { tags } = await taxonomy(h);
    expect(tags.map((t) => [t.slug, t.posts])).toEqual([
      ['eid', 1],
      ['lamb', 2],
    ]);

    unwrap(await h.cases.hideTags.execute(taxonomist(h), { body: { ids: [lamb], hidden: true } }));
    expect(refusal(await tagPage(h, 'lamb')).code).toBe('blog.not-found');
    expect(refusal(await tagPage(h, 'mutton')).code).toBe('blog.not-found');
    expect(await slugs(h, { tag: 'lamb' })).toEqual([]);
    expect((await posts(h)).find((p) => p.slug === both.slug)!.tagIds).toEqual([eid]);
    expect((await taxonomy(h)).tags.map((t) => t.slug)).toEqual(['eid']);
  });

  it('follows an old tag address to the current one', async () => {
    const h = blogHarness(code);
    const recipes = await category(h, 'recipes');
    const saffron = await tag(h, 'Saffron');
    const post = await live(h, recipes, 'Saffron rice', [saffron]);
    unwrap(
      await h.cases.updateTag.execute(taxonomist(h), {
        tag: saffron,
        body: { slug: 'saffron-spice' },
      }),
    );
    expect(unwrap(await tagPage(h, 'saffron'))).toEqual({
      kind: 'redirect',
      slug: 'saffron-spice',
    });
    expect(await slugs(h, { tag: 'saffron' })).toEqual([post.slug]);
    expect(refusal(await tagPage(h, 'Not A Slug')).code).toBe('blog.not-found');
  });

  it('names categories in the Market default when the asked locale is not published', async () => {
    const h = blogHarness(code);
    const recipes = await category(h, 'recipes');
    await live(h, recipes, 'Slow roast lamb');
    const asked = unwrap(
      await h.cases.viewPublishedPosts.execute(h.anonymous(), { query: { locale: 'xx' } }),
    );
    expect(asked.items[0]?.category?.name).toBe('RECIPES');
    expect(
      refusal(await h.cases.viewPublishedPosts.execute(h.anonymous(), { query: { other: '1' } }))
        .code,
    ).toBe('validation.failed');
  });
});
