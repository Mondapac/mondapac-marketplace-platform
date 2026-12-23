import { Temporal } from '@mondapac/shared-kernel';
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
import type { AdminTagView } from '../tag-flow';

// The tags of blog upgrade PR 1.2, on both Market fixtures, behind the real gate and the in-memory
// store: names per language, rename with a redirect, Hidden, merge with distinct counts and Undo,
// a draft that moves to the target, delete only of a tag no version named, the Tags list (search,
// chips, sort, pages), its export, the editor's picker with similar names, and inline create by
// any writer (john, Q2). The pure rules are in domain/tags.spec.ts; the database's own guard is
// test/db/blog-schema.db-spec.ts.

quietLogs();

type Harness = ReturnType<typeof blogHarness>;

describe.each([['AU'], ['ZZ']] as const)('blog tags in %s', (code) => {
  const taxonomist = (h: Harness) => h.admin('taxonomist', TAXONOMY);
  const writer = (h: Harness) => h.admin('writer', WRITER);
  const policy = (h: Harness) => h.deps.policy.of(h.market)!;
  const locale = (h: Harness) => policy(h).defaultLocale;
  const other = (h: Harness) => policy(h).supportedLocales.find((l) => l !== locale(h));

  const tag = async (h: Harness, name: string) =>
    unwrap(await h.cases.createTag.execute(taxonomist(h), { body: { name } }));
  const category = async (h: Harness) =>
    unwrap(
      await h.cases.createCategory.execute(taxonomist(h), {
        body: { slug: 'recipes', names: { [locale(h)]: 'Recipes' } },
      }),
    );
  /** A news post with the tags, left a draft. */
  const draft = async (h: Harness, categoryId: string, tagIds: string[], title = 'Kebabs') =>
    unwrap(
      await h.cases.createPost.execute(writer(h), {
        body: { kind: 'news', content: content({ categoryId, title, extra: { tagIds } }) },
      }),
    );
  /** A news post with the tags, taken live. */
  const live = async (h: Harness, categoryId: string, tagIds: string[], title: string) => {
    const made = await draft(h, categoryId, tagIds, title);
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
  const list = async (h: Harness, query: Record<string, string> = {}) =>
    unwrap(await h.cases.listTags.execute(writer(h), { query }));
  const view = async (h: Harness, id: string): Promise<AdminTagView> =>
    unwrap(await h.cases.viewTag.execute(writer(h), { tag: id }));

  it("takes the Market's tags lock first in every tag write, and never in a read", async () => {
    const h = blogHarness(code);
    const a = await tag(h, 'Lamb');
    const b = await tag(h, 'Lamb dishes');
    const c = unwrap(
      await h.cases.createTagInline.execute(writer(h), { body: { name: 'Mid-autumn' } }),
    );
    expect(h.repo.tagLocks).toBe(3);
    const writes: (() => Promise<unknown>)[] = [
      () => h.cases.updateTag.execute(taxonomist(h), { tag: a.id, body: { slug: 'lamb-meat' } }),
      () => h.cases.hideTags.execute(taxonomist(h), { body: { ids: [c.id], hidden: true } }),
      () =>
        h.cases.mergeTags.execute(taxonomist(h), { body: { targetId: a.id, sourceIds: [b.id] } }),
      () => h.cases.unmergeTag.execute(taxonomist(h), { tag: b.id }),
      () => h.cases.deleteTag.execute(taxonomist(h), { tag: c.id }),
      () => h.cases.deleteTags.execute(taxonomist(h), { body: { ids: [b.id] } }),
    ];
    for (const [i, write] of writes.entries()) {
      unwrap((await write()) as Parameters<typeof unwrap>[0]);
      expect(h.repo.tagLocks).toBe(4 + i);
    }
    unwrap(await h.cases.listTags.execute(taxonomist(h), { query: {} }));
    unwrap(await h.cases.pickTags.execute(writer(h), { query: { q: 'la' } }));
    expect(h.repo.tagLocks).toBe(3 + writes.length);
  });

  it('creates a tag from its name, with names per language, and audits the source', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    expect(lamb).toMatchObject({
      slug: 'lamb',
      name: 'Lamb',
      names: { [locale(h)]: 'Lamb' },
      hidden: false,
      state: 'active',
      counts: { live: 0, all: 0 },
      notOnAnyPost: true,
      deletable: true,
    });
    const second = other(h);
    const names = { [locale(h)]: 'Saffron', ...(second ? { [second]: 'Zafaran' } : {}) };
    const saffron = unwrap(
      await h.cases.createTag.execute(taxonomist(h), {
        body: { names, descriptions: { [locale(h)]: 'The red spice.' } },
      }),
    );
    expect(saffron).toMatchObject({
      slug: 'saffron',
      names,
      descriptions: { [locale(h)]: 'The red spice.' },
      missingLocales: policy(h).supportedLocales.filter((l) => !(l in names)),
    });
    expect(h.audits.filter((a) => a.action === 'blog.tag.save').map((a) => a.after)).toEqual([
      expect.objectContaining({ created: true, source: 'tags-page', localeCount: 1 }),
      expect.objectContaining({ created: true, source: 'tags-page' }),
    ]);
  });

  it('refuses a taken address, an old address, blocked words and a name with no address', async () => {
    const h = blogHarness(code);
    await tag(h, 'Lamb');
    expect(
      refusal(await h.cases.createTag.execute(taxonomist(h), { body: { name: 'lamb' } })).code,
    ).toBe('blog.tag-slug-taken');
    const term = policy(h).blockedTerms[0]!;
    expect(
      refusal(await h.cases.createTag.execute(taxonomist(h), { body: { name: `a ${term}` } })),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'name', code: 'blocked-term' }] });
    expect(
      refusal(await h.cases.createTag.execute(taxonomist(h), { body: { name: '!!' } })),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'slug', code: 'required' }] });
    // A writer may not use the Tags page's route.
    expect(
      refusal(await h.cases.createTag.execute(writer(h), { body: { name: 'Eid' } })).code,
    ).toBe('access.denied');
  });

  it('lets any writer create a tag inline, audited with source editor', async () => {
    const h = blogHarness(code);
    const made = unwrap(
      await h.cases.createTagInline.execute(writer(h), { body: { name: 'Mid-autumn' } }),
    );
    expect(made).toMatchObject({ slug: 'mid-autumn', name: 'Mid-autumn', posts: 0, hidden: false });
    expect(h.audits.at(-1)).toMatchObject({
      action: 'blog.tag.save',
      after: expect.objectContaining({ created: true, source: 'editor' }) as unknown,
    });
    // The inline route takes a name only, and a reader without blog.post.edit is refused.
    expect(
      refusal(
        await h.cases.createTagInline.execute(writer(h), { body: { name: 'Eid', slug: 'eid' } }),
      ).code,
    ).toBe('validation.failed');
    expect(
      refusal(
        await h.cases.createTagInline.execute(h.admin('reader', [WRITER[0]!]), {
          body: { name: 'Eid' },
        }),
      ).code,
    ).toBe('access.denied');
  });

  it('renames a tag, keeps the old address as a redirect and lets it take it back', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    const renamed = unwrap(
      await h.cases.updateTag.execute(taxonomist(h), {
        tag: lamb.id,
        body: { names: { [locale(h)]: 'Lamb dishes' }, slug: 'lamb-dishes' },
      }),
    );
    expect(renamed).toMatchObject({ name: 'Lamb dishes', slug: 'lamb-dishes' });
    expect(await h.repo.findTagRedirect(h.market, 'lamb')).toBe(lamb.id);
    // No other tag may take the old address.
    expect(
      refusal(await h.cases.createTag.execute(taxonomist(h), { body: { name: 'Lamb' } })).code,
    ).toBe('blog.tag-slug-taken');
    // The tag itself takes it back: the redirect goes, the one it leaves comes.
    unwrap(
      await h.cases.updateTag.execute(taxonomist(h), { tag: lamb.id, body: { slug: 'lamb' } }),
    );
    expect(await h.repo.findTagRedirect(h.market, 'lamb')).toBeNull();
    expect(await h.repo.findTagRedirect(h.market, 'lamb-dishes')).toBe(lamb.id);
    // A description alone; the name stays.
    const described = unwrap(
      await h.cases.updateTag.execute(taxonomist(h), {
        tag: lamb.id,
        body: { descriptions: { [locale(h)]: 'Lamb in every way.' } },
      }),
    );
    expect(described).toMatchObject({
      name: 'Lamb dishes',
      descriptions: { [locale(h)]: 'Lamb in every way.' },
    });
    expect(
      h.audits.filter(
        (a) =>
          a.action === 'blog.tag.save' &&
          (a.after as { created?: boolean } | undefined)?.created === false,
      ),
    ).toHaveLength(3);
  });

  it('hides and shows tags in bulk, skipping merged and unknown ones', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    const mutton = await tag(h, 'Mutton');
    const eid = await tag(h, 'Eid');
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [mutton.id] },
      }),
    );
    const unknown = h.ids.next<'BlogTag'>();
    const answer = unwrap(
      await h.cases.hideTags.execute(taxonomist(h), {
        body: { ids: [eid.id, mutton.id, unknown], hidden: true },
      }),
    );
    expect(answer).toEqual({
      changed: [eid.id],
      skipped: [
        { id: mutton.id, reason: 'merged' },
        { id: unknown, reason: 'not-found' },
      ],
    });
    expect((await view(h, eid.id)).hidden).toBe(true);
    expect(h.audits.filter((a) => a.action === 'blog.tag.hide')).toHaveLength(1);
    // Hidden tags leave the picker; the editor still sees them on a post.
    const picked = unwrap(await h.cases.pickTags.execute(writer(h), { query: { ids: eid.id } }));
    expect(picked.matches.map((t) => t.id)).not.toContain(eid.id);
    expect(picked.picked).toEqual([expect.objectContaining({ id: eid.id, hidden: true })]);
  });

  it('merges with distinct counts, moves a later draft to the target, and undoes the merge', async () => {
    const h = blogHarness(code);
    const recipes = await category(h);
    const lamb = await tag(h, 'Lamb');
    const recipesTag = await tag(h, 'lamb recipes');
    await live(h, recipes.id, [lamb.id, recipesTag.id], 'Both tags');
    await live(h, recipes.id, [recipesTag.id], 'Source only');
    await live(h, recipes.id, [lamb.id], 'Target only');
    const open = await draft(h, recipes.id, [recipesTag.id], 'A later draft');

    const preview = unwrap(
      await h.cases.previewTagMerge.execute(writer(h), {
        query: { targetId: lamb.id, sourceIds: recipesTag.id },
      }),
    );
    expect(preview).toEqual({ live: 3, all: 4, overlap: 1 });

    const target = unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [recipesTag.id] },
      }),
    );
    expect(target.counts).toEqual({ live: 3, all: 4 });
    expect(await view(h, recipesTag.id)).toMatchObject({
      state: 'merged',
      mergedIntoId: lamb.id,
      mergedIntoName: 'Lamb',
      deletable: false,
    });
    expect((await view(h, lamb.id)).deletable).toBe(false);
    // A locked version keeps its tag ids.
    const versions = h.repo
      .allPosts(h.market)
      .flatMap((post) => h.repo.allVersions(h.market, post.id));
    expect(versions.some((v) => v.content.tagIds.includes(recipesTag.id))).toBe(true);

    // The next save of the open draft moves it to the target; a tag held twice is kept once.
    h.clock.advance(Temporal.Duration.from({ minutes: 5 }));
    const saved = unwrap(
      await h.cases.updateDraft.execute(writer(h), {
        post: open.id,
        body: {
          baseRowVersion: await h.base(open.id),
          content: content({
            categoryId: recipes.id,
            title: 'A later draft',
            extra: { tagIds: [recipesTag.id, lamb.id] },
          }),
        },
      }),
    );
    expect(saved.open?.content.tagIds).toEqual([lamb.id]);

    // A merged tag is not edited, merged again, or a target.
    expect(
      refusal(
        await h.cases.updateTag.execute(taxonomist(h), {
          tag: recipesTag.id,
          body: { slug: 'x-lamb' },
        }),
      ).code,
    ).toBe('blog.tag-not-active');
    const eid = await tag(h, 'Eid');
    expect(
      refusal(
        await h.cases.mergeTags.execute(taxonomist(h), {
          body: { targetId: recipesTag.id, sourceIds: [eid.id] },
        }),
      ).code,
    ).toBe('blog.tag-not-active');

    const undone = unwrap(await h.cases.unmergeTag.execute(taxonomist(h), { tag: recipesTag.id }));
    expect(undone).toMatchObject({
      draftsSavedSinceMerge: 1,
      tag: { state: 'active', mergedIntoId: null },
    });
    expect((await view(h, recipesTag.id)).counts).toEqual({ live: 2, all: 2 });
    expect(
      refusal(await h.cases.unmergeTag.execute(taxonomist(h), { tag: recipesTag.id })).code,
    ).toBe('blog.wrong-state');
    expect(h.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['blog.tag.merge', 'blog.tag.unmerge']),
    );
  });

  it('keeps a merge one step: merging the target again points the earlier sources at the new one', async () => {
    const h = blogHarness(code);
    const a = await tag(h, 'Apples');
    const b = await tag(h, 'Bananas');
    const c = await tag(h, 'Cherries');
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: b.id, sourceIds: [a.id] },
      }),
    );
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: c.id, sourceIds: [b.id] },
      }),
    );
    expect((await view(h, a.id)).mergedIntoId).toBe(c.id);
    expect((await view(h, b.id)).mergedIntoId).toBe(c.id);
    expect(
      refusal(
        await h.cases.mergeTags.execute(taxonomist(h), {
          body: { targetId: c.id, sourceIds: [c.id] },
        }),
      ),
    ).toEqual({ code: 'validation.failed', fields: [{ path: 'sourceIds[0]', code: 'target' }] });
  });

  it('deletes only a tag no version named and none is merged into, one or many', async () => {
    const h = blogHarness(code);
    const recipes = await category(h);
    const used = await tag(h, 'Used');
    const target = await tag(h, 'Target');
    const source = await tag(h, 'Source');
    const free = await tag(h, 'Free');
    await draft(h, recipes.id, [used.id]);
    expect((await view(h, used.id)).deletable).toBe(false);
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: target.id, sourceIds: [source.id] },
      }),
    );
    expect(refusal(await h.cases.deleteTag.execute(taxonomist(h), { tag: target.id })).code).toBe(
      'blog.tag-in-use',
    );
    const answer = unwrap(
      await h.cases.deleteTags.execute(taxonomist(h), {
        body: { ids: [used.id, target.id, free.id, source.id] },
      }),
    );
    expect(answer).toEqual({
      deleted: [free.id, source.id],
      skipped: [
        { id: used.id, reason: 'in-use' },
        { id: target.id, reason: 'in-use' },
      ],
    });
    // With its source gone the target can be deleted.
    unwrap(await h.cases.deleteTag.execute(taxonomist(h), { tag: target.id }));
    expect(h.audits.filter((a) => a.action === 'blog.tag.delete')).toHaveLength(3);
  });

  it('lists with search, chips, sort and pages, and marks a similar tag with fewer posts', async () => {
    const h = blogHarness(code);
    const recipes = await category(h);
    const lamb = await tag(h, 'Lamb');
    const lambRecipes = await tag(h, 'lamb recipes');
    const eid = await tag(h, 'Eid');
    const saffron = await tag(h, 'Saffron');
    await live(h, recipes.id, [lamb.id, eid.id], 'One');
    await live(h, recipes.id, [lamb.id], 'Two');
    h.clock.advance(Temporal.Duration.from({ hours: 1 }));
    await draft(h, recipes.id, [lambRecipes.id], 'Three');
    unwrap(
      await h.cases.hideTags.execute(taxonomist(h), { body: { ids: [saffron.id], hidden: true } }),
    );

    const all = await list(h);
    expect(all.items.map((t) => t.name)).toEqual(['Eid', 'Lamb', 'lamb recipes', 'Saffron']);
    expect(all).toMatchObject({ total: 4, page: 1, pageSize: 25, hasMore: false });
    expect(all.chips).toMatchObject({ unused: 1, deletable: 1, merged: 0, hidden: 1 });
    expect(all.items.find((t) => t.id === lambRecipes.id)!.similarTo).toEqual({
      id: lamb.id,
      name: 'Lamb',
    });
    expect(all.items.find((t) => t.id === lamb.id)!.similarTo).toBeNull();

    const byPosts = await list(h, { sort: 'posts' });
    expect(byPosts.items.map((t) => t.name)).toEqual(['Lamb', 'Eid', 'lamb recipes', 'Saffron']);
    const byUse = await list(h, { sort: 'last-used' });
    expect(byUse.items.map((t) => t.name)).toEqual(['lamb recipes', 'Eid', 'Lamb', 'Saffron']);
    expect((await list(h, { q: 'LAMB' })).items.map((t) => t.name)).toEqual([
      'Lamb',
      'lamb recipes',
    ]);
    expect((await list(h, { filter: 'unused,hidden' })).items.map((t) => t.id)).toEqual([
      saffron.id,
    ]);
    const paged = await list(h, { pageSize: '2', page: '2' });
    expect(paged).toMatchObject({ total: 4, page: 2, hasMore: false });
    expect(paged.items.map((t) => t.name)).toEqual(['lamb recipes', 'Saffron']);
    // Merged tags show only with their chip.
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [lambRecipes.id] },
      }),
    );
    expect((await list(h)).items.map((t) => t.id)).not.toContain(lambRecipes.id);
    expect((await list(h, { filter: 'merged' })).items.map((t) => t.id)).toEqual([lambRecipes.id]);
    expect(refusal(await h.cases.listTags.execute(writer(h), { query: { sort: 'size' } }))).toEqual(
      {
        code: 'validation.failed',
        fields: [{ path: 'sort', code: 'value' }],
      },
    );
    expect(
      refusal(await h.cases.listTags.execute(writer(h), { query: { colour: 'red' } })).code,
    ).toBe('validation.failed');
  });

  it('filters by the panel (visibility, use, a missing language), counts the chips over it, and pages with Previous and next', async () => {
    const h = blogHarness(code);
    const recipes = await category(h);
    const lamb = await tag(h, 'Lamb');
    const eid = await tag(h, 'Eid');
    const saffron = await tag(h, 'Saffron');
    await live(h, recipes.id, [lamb.id], 'One');
    unwrap(
      await h.cases.hideTags.execute(taxonomist(h), { body: { ids: [saffron.id], hidden: true } }),
    );
    const second = other(h);
    if (second !== undefined) {
      unwrap(
        await h.cases.updateTag.execute(taxonomist(h), {
          tag: eid.id,
          body: { names: { [locale(h)]: 'Eid', [second]: 'Eid 2' } },
        }),
      );
    }

    const names = async (query: Record<string, string>) =>
      (await list(h, query)).items.map((t) => t.name);
    expect(await names({ visibility: 'hidden' })).toEqual(['Saffron']);
    expect(await names({ visibility: 'shown' })).toEqual(['Eid', 'Lamb']);
    expect(await names({ use: 'on-posts' })).toEqual(['Lamb']);
    expect(await names({ use: 'not-on-posts', visibility: 'shown' })).toEqual(['Eid']);
    if (second !== undefined) {
      expect(await names({ missing: second })).toEqual(['Lamb', 'Saffron']);
    }
    // The chips count what the search and the panel keep; `all` is the active tags among them.
    const shown = await list(h, { visibility: 'shown' });
    expect(shown.chips).toMatchObject({ all: 2, unused: 1, hidden: 0 });
    expect((await list(h, { q: 'saf' })).chips).toMatchObject({ all: 1, hidden: 1, unused: 1 });

    const open = await list(h, { paging: 'prev-next', pageSize: '2' });
    expect(open).toMatchObject({ total: null, paging: 'prev-next', hasNext: true, hasMore: true });
    expect(await list(h, { paging: 'pages', pageSize: '2', page: '2' })).toMatchObject({
      total: 3,
      paging: 'pages',
      hasNext: false,
    });
    for (const query of [{ visibility: 'gone' }, { use: 'x' }, { missing: '1' }, { paging: 'x' }]) {
      expect(refusal(await h.cases.listTags.execute(writer(h), { query })).code).toBe(
        'validation.failed',
      );
    }
  });

  it('exports the list or chosen tags as CSV', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    await tag(h, '=Sum');
    const file = unwrap(await h.cases.exportTags.execute(writer(h), { query: {} }));
    expect(file.filename).toMatch(/^blog-tags-\d{4}-\d{2}-\d{2}\.csv$/);
    let text = '';
    for await (const chunk of file.chunks) text += Buffer.from(chunk).toString('utf8');
    expect(text).toContain('Tag ID,Name,Slug');
    expect(text).toContain(`${lamb.id},Lamb,lamb,0,0`);
    // A cell that starts like a formula is guarded.
    expect(text).not.toMatch(/,=Sum/);
    expect(
      refusal(
        await h.cases.exportTags.execute(writer(h), { query: { ids: h.ids.next<'BlogTag'>() } }),
      ).code,
    ).toBe('blog.tag-not-found');
  });

  it("answers the editor's picker: matches, the exact name, similar names and the post's tags", async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    const lambRecipes = await tag(h, 'lamb recipes');
    const eid = await tag(h, 'Eid');
    const pick = async (query: Record<string, string>) =>
      unwrap(await h.cases.pickTags.execute(writer(h), { query }));

    const typed = await pick({ q: 'lam', ids: eid.id });
    expect(typed.matches.map((t) => t.name)).toEqual(['Lamb', 'lamb recipes']);
    expect(typed.exact).toBeNull();
    expect(typed.picked).toEqual([expect.objectContaining({ id: eid.id, name: 'Eid' })]);

    expect((await pick({ q: 'lamb' })).exact).toMatchObject({ id: lamb.id });
    const fresh = await pick({ q: 'Lambs' });
    expect(fresh.exact).toBeNull();
    expect(fresh.similar.map((t) => t.id)).toEqual(
      expect.arrayContaining([lamb.id, lambRecipes.id]),
    );
    // The post's tags are left out of the matches.
    expect((await pick({ q: 'lamb', ids: lamb.id })).matches.map((t) => t.id)).toEqual([
      lambRecipes.id,
    ]);
    // A merged tag's name answers its successor.
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [lambRecipes.id] },
      }),
    );
    expect((await pick({ q: 'lamb recipes' })).exact).toMatchObject({ id: lamb.id });
    expect(
      unwrap(
        await h.cases.similarTags.execute(writer(h), { query: { name: 'Lamb', except: lamb.id } }),
      ).tags,
    ).toEqual([]);
    expect(refusal(await h.cases.pickTags.execute(writer(h), { query: { ids: 'nope' } }))).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'ids', code: 'format' }],
    });
  });

  it('keeps merged tags out of the taxonomy read and hidden ones out of the seller read', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    const mutton = await tag(h, 'Mutton');
    const eid = await tag(h, 'Eid');
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [mutton.id] },
      }),
    );
    unwrap(
      await h.cases.hideTags.execute(taxonomist(h), { body: { ids: [eid.id], hidden: true } }),
    );
    const admin = unwrap(await h.cases.listTaxonomy.execute(writer(h), undefined));
    expect(admin.tags.map((t) => t.id).sort()).toEqual([eid.id, lamb.id].sort());
    expect(admin.tags.find((t) => t.id === eid.id)).toMatchObject({ hidden: true });
    // A list that shows a version's tags names a merged one as its target, never as removed.
    expect(admin.mergedTags).toEqual([{ id: mutton.id, name: 'Mutton', mergedIntoId: lamb.id }]);
  });

  it('answers a hidden or merged exact name so the picker can say so, and never offers a hidden tag as similar', async () => {
    const h = blogHarness(code);
    const lamb = await tag(h, 'Lamb');
    const lambs = await tag(h, 'Lamb dishes');
    const eid = await tag(h, 'Eid');
    const eids = await tag(h, 'Eids');
    unwrap(
      await h.cases.mergeTags.execute(taxonomist(h), {
        body: { targetId: lamb.id, sourceIds: [lambs.id] },
      }),
    );
    unwrap(
      await h.cases.hideTags.execute(taxonomist(h), { body: { ids: [eid.id], hidden: true } }),
    );
    const pick = async (q: string) =>
      unwrap(await h.cases.pickTags.execute(writer(h), { query: { q } }));
    const merged = await pick('lamb dishes');
    expect(merged.exact).toMatchObject({ id: lamb.id, name: 'Lamb' });
    expect(merged.exactMergedFrom).toBe('Lamb dishes');
    const hidden = await pick('Eid');
    expect(hidden.exact).toMatchObject({ id: eid.id, hidden: true });
    expect(hidden.exactMergedFrom).toBeNull();
    expect(hidden.matches.map((t) => t.id)).toEqual([eids.id]);
    // "Eidz" looks like Eid (hidden) and Eids: only Eids is offered.
    expect((await pick('Eidz')).similar.map((t) => t.id)).toEqual([eids.id]);
  });

  it('reads counts in the picker only for the tags of its answer', async () => {
    const h = blogHarness(code);
    const recipes = await category(h);
    const lamb = await tag(h, 'Lamb');
    const saffron = await tag(h, 'Saffron');
    await live(h, recipes.id, [lamb.id], 'Lamb post');
    await live(h, recipes.id, [saffron.id], 'Saffron post');
    const asked: (readonly string[] | undefined)[] = [];
    const tagUses = h.repo.tagUses.bind(h.repo);
    h.repo.tagUses = (market, only) => {
      asked.push(only);
      return tagUses(market, only);
    };
    const answer = unwrap(await h.cases.pickTags.execute(writer(h), { query: { q: 'lam' } }));
    expect(answer.matches).toEqual([expect.objectContaining({ id: lamb.id, posts: 1 })]);
    expect(asked).toEqual([[lamb.id]]);
  });
});
