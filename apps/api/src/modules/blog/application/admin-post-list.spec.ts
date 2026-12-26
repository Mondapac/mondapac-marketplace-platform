import ExcelJS from 'exceljs';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { ExportFile } from '../../../platform/list-export';
import { blogHarness, type BlogHarness } from '../../../../test/support/blog-harness';
import {
  aCategory,
  approvedNews,
  content,
  createNews,
  EVERYTHING,
  liveNews,
  refusal,
  REVIEWER,
  SELLER_KEYS,
  TAXONOMY,
  unwrap,
  WRITER,
} from '../../../../test/support/blog-fixtures';
import { BLOG_POST_READ, BLOG_POST_REVIEW } from '../contracts/permissions';
import { rowActions } from '../../../platform/list-query';
import { encodePostListCursor, POST_ROW_KEYS, POST_ROW_RULES } from './admin-post-list-flow';
import type { PostId } from './ports/blog.repository';

// The admin Blog posts super list (phase 4, list 26) and its export, on both Market fixtures.
// Nothing here changes a post: the row actions only name what the caller may open.

const READ = [BLOG_POST_READ.key];

async function text(file: ExportFile): Promise<string> {
  let out = '';
  for await (const chunk of file.chunks) out += typeof chunk === 'string' ? chunk : '';
  return out;
}
const linesOf = async (file: ExportFile) =>
  (await text(file))
    .replace(/^\uFEFF/, '')
    .split('\r\n')
    .filter(Boolean);

describe.each([['AU'], ['ZZ']] as const)('the admin Blog posts list in %s', (code) => {
  let h: BlogHarness;
  let category: string;
  const everything = () => h.admin('editor', EVERYTHING);
  const reader = () => h.admin('reader', READ);
  const list = (query: Record<string, unknown> = {}, context = everything()) =>
    h.cases.listPosts.execute(context, { query });
  const exportOf = (query: Record<string, unknown> = {}, context = everything()) =>
    h.cases.exportPosts.execute(context, { query });
  const next = () => h.clock.advance(Temporal.Duration.from({ hours: 1 }));

  /** A draft, an approved post and a live one, created an hour apart in that order. */
  async function three() {
    const draft = await createNews(h, h.admin('writer', WRITER), category, 'Eid sweets');
    next();
    const approved = await approvedNews(h, category, 'Market day');
    next();
    const live = await liveNews(h, category, 'Ramadan table ideas');
    next();
    return { draft, approved, live };
  }

  beforeEach(async () => {
    h = blogHarness(code);
    category = await aCategory(h);
  });

  describe('reading', () => {
    it('opens on all posts, newest first, with counts per view, a total and each row’s actions', async () => {
      const { draft, approved, live } = await three();
      const page = unwrap(await list());
      expect(page.items.map((row) => row.id)).toEqual([live.id, approved.id, draft.id]);
      expect(page).toMatchObject({ total: 3, page: 1, pageSize: 25, hasMore: false });
      expect(page.nextCursor).toBeNull();
      expect(page.counts).toMatchObject({ draft: 1, approved: 1, published: 1, all: 3 });
      const actions = Object.fromEntries(page.items.map((row) => [row.id, row.actions]));
      expect(actions[draft.id]).toEqual(['open', 'edit', 'submit', 'archive', 'duplicate']);
      expect(actions[approved.id]).toEqual([
        'open',
        'edit',
        'publish',
        'schedule',
        'archive',
        'duplicate',
      ]);
      expect(actions[live.id]).toEqual([
        'open',
        'edit',
        'pause',
        'archive',
        'rename-slug',
        'feature',
        'duplicate',
      ]);
      expect(page.items[0]).toMatchObject({
        title: 'Ramadan table ideas',
        kind: 'news',
        ownerType: 'platform',
        status: 'published',
      });
      expect(JSON.stringify(page)).not.toContain('Start with dates');
    });

    it('offers only Open to a reader, and nothing of edit or submit on a seller’s post', async () => {
      const { draft } = await three();
      expect(
        unwrap(await list({}, reader())).items.every((row) => row.actions.join() === 'open'),
      ).toBe(true);
      const record = h.repo.allPosts(h.market).find((post) => post.id === draft.id)!;
      const sellerPost = {
        ...record,
        id: '0197b000-0000-7000-8000-0000000000f1' as PostId,
        slug: 'seller-sweets',
        ownerType: 'seller' as const,
        sellerId: '0197b000-0000-7000-8000-0000000000f2' as Id<'Seller'>,
        createdAt: record.createdAt.add({ hours: 10 }),
      };
      await h.repo.insertPost(h.market, sellerPost);
      const row = unwrap(await list()).items[0]!;
      expect(row.id).toBe(sellerPost.id);
      // Edit, submit and archive are platform posts only for an admin; nothing else fits a draft.
      expect(row.actions).toEqual(['open']);
      expect(
        refusal(await h.cases.archivePost.execute(everything(), { post: sellerPost.id })).code,
      ).toBe('blog.seller-owned');
      expect(unwrap(await list({ owner: 'seller' })).items.map((r) => r.id)).toEqual([
        sellerPost.id,
      ]);
      expect(unwrap(await list({ sellerId: sellerPost.sellerId })).total).toBe(1);
    });

    it('still offers the review actions on a seller’s post in review', async () => {
      const { draft } = await three();
      const record = h.repo.allPosts(h.market).find((post) => post.id === draft.id)!;
      const inReview = {
        post: {
          ...record,
          status: 'in_review' as const,
          ownerType: 'seller' as const,
          sellerId: '0197b000-0000-7000-8000-0000000000f2' as Id<'Seller'>,
        },
        title: 'Seller sweets',
        openState: 'in_review' as const,
      };
      const actions = rowActions(inReview, POST_ROW_RULES, new Set<string>(POST_ROW_KEYS));
      expect(actions).toEqual(
        expect.arrayContaining(['open', 'approve', 'request-changes', 'reviewer-edit']),
      );
      expect(actions).not.toEqual(expect.arrayContaining(['edit']));
      expect(actions).not.toEqual(expect.arrayContaining(['submit']));
      expect(actions).not.toEqual(expect.arrayContaining(['archive']));
      // Duplicate is for platform posts only (the use case refuses a seller's post).
      expect(actions).not.toEqual(expect.arrayContaining(['duplicate']));
    });

    it('shows one status by `view` or the older `status`, and filters by search, kind, featured and dates', async () => {
      const { draft, live } = await three();
      expect(unwrap(await list({ view: 'draft' })).items.map((r) => r.id)).toEqual([draft.id]);
      expect(unwrap(await list({ status: 'published' })).items.map((r) => r.id)).toEqual([live.id]);
      expect(unwrap(await list({ q: 'EID' })).items.map((r) => r.id)).toEqual([draft.id]);
      expect(unwrap(await list({ q: live.slug })).items.map((r) => r.id)).toEqual([live.id]);
      expect(unwrap(await list({ kind: 'event' })).total).toBe(0);
      // A zero-width non-joiner (Persian text) is kept; a control character is refused.
      expect(unwrap(await list({ q: 'a\u200cb' })).total).toBe(0);
      expect(refusal(await list({ q: 'a\u0007b' })).code).toBe('validation.failed');
      expect(unwrap(await list({ featured: 'false' })).total).toBe(3);
      expect(unwrap(await list({ featured: 'true' })).total).toBe(0);
      const narrowed = unwrap(await list({ to: draft.updatedAt.add({ minutes: 1 }).toString() }));
      expect(narrowed.items.map((r) => r.id)).toEqual([draft.id]);
    });

    it('sorts by created, updated, published and scheduled, not published last either way', async () => {
      const { draft, approved, live } = await three();
      expect(
        unwrap(await list({ sort: 'created', direction: 'asc' })).items.map((r) => r.id),
      ).toEqual([draft.id, approved.id, live.id]);
      for (const direction of ['asc', 'desc']) {
        const ids = unwrap(await list({ sort: 'published', direction })).items.map((r) => r.id);
        expect(ids[0]).toBe(live.id);
      }
      expect(unwrap(await list({ sort: 'updated' })).items[0]!.id).toBe(live.id);
    });

    it('pages by numbers with a total and hasMore, and by Previous/Next with a cursor', async () => {
      const { draft, approved, live } = await three();
      const second = unwrap(await list({ page: '2', pageSize: '2' }));
      expect(second.items.map((r) => r.id)).toEqual([draft.id]);
      expect(second).toMatchObject({ total: 3, page: 2, pageSize: 2, hasMore: false });
      expect(unwrap(await list({ pageSize: '2' })).hasMore).toBe(true);
      const first = unwrap(await list({ limit: '2' }));
      expect(first.items.map((r) => r.id)).toEqual([live.id, approved.id]);
      expect(first).toMatchObject({ total: null, page: null, pageSize: 2, hasMore: true });
      expect(first.nextCursor).toBe(
        encodePostListCursor({ createdAt: approved.createdAt, id: approved.id }),
      );
      const rest = unwrap(await list({ limit: '2', cursor: first.nextCursor }));
      expect(rest.items.map((r) => r.id)).toEqual([draft.id]);
      expect(rest.nextCursor).toBeNull();
    });

    it('keeps to its own Market', async () => {
      await three();
      const other = blogHarness(code === 'AU' ? 'ZZ' : 'AU');
      const page = unwrap(
        await other.cases.listPosts.execute(other.admin('editor', EVERYTHING), { query: {} }),
      );
      expect(page.items).toEqual([]);
      expect(page.counts.all).toBe(0);
    });
  });

  describe('category, tag and Needs my review (blog upgrade PR 1.3)', () => {
    const taxonomist = () => h.admin('taxonomist', TAXONOMY);
    const locale = () => h.deps.policy.of(h.market)!.defaultLocale;
    async function sub(slug: string, name: string, parentId: string | null) {
      return unwrap(
        await h.cases.createCategory.execute(taxonomist(), {
          body: { slug, names: { [locale()]: name }, ...(parentId === null ? {} : { parentId }) },
        }),
      ).id;
    }
    async function tag(name: string) {
      return unwrap(await h.cases.createTag.execute(taxonomist(), { body: { name } })).id;
    }
    /** A writer's draft filed under `categoryId` with `tagIds`. */
    async function filed(title: string, categoryId: string, tagIds: readonly string[] = []) {
      const post = unwrap(
        await h.cases.createPost.execute(h.admin('writer', WRITER), {
          body: { kind: 'news', content: content({ categoryId, title, extra: { tagIds } }) },
        }),
      );
      next();
      return post;
    }
    const ids = (page: { readonly items: readonly { readonly id: string }[] }) =>
      page.items.map((row) => row.id).sort();

    it('filters by a category with its subcategories and what was merged into it', async () => {
      const ramadan = await sub('ramadan', 'Ramadan', category);
      const sweets = await sub('sweets', 'Sweets', null);
      const news = await sub('news', 'News', null);
      const top = await filed('Top', category);
      const child = await filed('Child', ramadan);
      const merged = await filed('Merged', sweets);
      const other = await filed('Other', news);
      unwrap(
        await h.cases.mergeCategories.execute(taxonomist(), {
          body: { targetId: category, sourceIds: [sweets] },
        }),
      );
      const recipes = unwrap(await list({ category }));
      expect(ids(recipes)).toEqual([top.id, child.id, merged.id].sort());
      // The total of a narrowed list is counted, the view counts stay the Market's.
      expect(recipes).toMatchObject({ total: 3 });
      expect(recipes.counts.all).toBe(4);
      expect(ids(unwrap(await list({ category: ramadan })))).toEqual([child.id]);
      expect(ids(unwrap(await list({ category: news })))).toEqual([other.id]);
      // The list matches what the category's count counts.
      const counted = unwrap(
        await h.cases.listTaxonomy.execute(h.admin('reader', READ), {}),
      ).categories.find((c) => c.id === category) as { counts: { allWithSubcategories: number } };
      expect(counted.counts.allWithSubcategories).toBe(3);
      // Previous and next reads the same filter.
      expect(ids(unwrap(await list({ category, limit: '10' })))).toEqual(
        [top.id, child.id, merged.id].sort(),
      );
    });

    it('filters by a tag and gives each row the category and tags of its newer version', async () => {
      const lamb = await tag('Lamb');
      const eid = await tag('Eid');
      const both = await filed('Both', category, [lamb, eid]);
      const one = await filed('One', category, [eid]);
      await filed('None', category);
      expect(ids(unwrap(await list({ tag: lamb })))).toEqual([both.id]);
      expect(ids(unwrap(await list({ tag: eid })))).toEqual([both.id, one.id].sort());
      const row = unwrap(await list({ tag: lamb })).items[0]!;
      expect(row.categoryId).toBe(category);
      expect([...row.tagIds].sort()).toEqual([lamb, eid].sort());
      // A tag of another Market's id format but unknown here matches nothing.
      expect(unwrap(await list({ tag: '0197b000-0000-7000-8000-0000000000aa' })).items).toEqual([]);
    });

    it('finds a post that still carries a merged tag under the tag it was merged into', async () => {
      const lamb = await tag('Lamb');
      const mutton = await tag('Mutton');
      const eid = await tag('Eid');
      const onLamb = await filed('On lamb', category, [lamb]);
      const onMutton = await filed('On mutton', category, [mutton, eid]);
      await filed('On Eid', category, [eid]);
      unwrap(
        await h.cases.mergeTags.execute(taxonomist(), {
          body: { targetId: lamb, sourceIds: [mutton] },
        }),
      );
      expect(ids(unwrap(await list({ tag: lamb })))).toEqual([onLamb.id, onMutton.id].sort());
      // The merged tag itself still finds only its own posts.
      expect(ids(unwrap(await list({ tag: mutton })))).toEqual([onMutton.id]);
      expect(ids(unwrap(await list({ tag: lamb, limit: '10' })))).toEqual(
        [onLamb.id, onMutton.id].sort(),
      );
      // The file names the merged tag as its target.
      const lines = await linesOf(unwrap(await exportOf({ ids: onMutton.id, columns: 'tags' })));
      expect(lines[1]).toMatch(/,"(Lamb, Eid|Eid, Lamb)"$/);
    });

    it('shows a reviewer the posts in review that someone else wrote and sent, with the count', async () => {
      const writerReviews = [...WRITER, BLOG_POST_REVIEW.key];
      const theirs = await filed('Theirs', category);
      unwrap(await h.cases.submitPost.execute(h.admin('writer', WRITER), { post: theirs.id }));
      const mine = unwrap(
        await h.cases.createPost.execute(h.admin('reviewer', [...REVIEWER, ...WRITER]), {
          body: { kind: 'news', content: content({ categoryId: category, title: 'Mine' }) },
        }),
      );
      unwrap(
        await h.cases.submitPost.execute(h.admin('reviewer', [...REVIEWER, ...WRITER]), {
          post: mine.id,
        }),
      );
      await filed('Still a draft', category);

      const forReviewer = unwrap(
        await list({ view: 'needs-my-review' }, h.admin('reviewer', REVIEWER)),
      );
      expect(ids(forReviewer)).toEqual([theirs.id]);
      expect(forReviewer.counts['needs-my-review']).toBe(1);
      expect(forReviewer.counts.in_review).toBe(2);
      expect(forReviewer.total).toBe(1);

      // The writer holds the review key too, but wrote and sent Theirs.
      const forWriter = unwrap(
        await list({ view: 'needs-my-review' }, h.admin('writer', writerReviews)),
      );
      expect(ids(forWriter)).toEqual([mine.id]);
      expect(forWriter.counts['needs-my-review']).toBe(1);

      // Without the review key the view is empty and its count zero; nothing else changes.
      const forReader = unwrap(await list({ view: 'needs-my-review' }, reader()));
      expect(forReader.items).toEqual([]);
      expect(forReader).toMatchObject({ total: 0 });
      expect(forReader.counts['needs-my-review']).toBe(0);
      expect(unwrap(await list({}, reader())).counts['needs-my-review']).toBe(0);
      const none = await linesOf(unwrap(await exportOf({ view: 'needs-my-review' }, reader())));
      expect(none).toHaveLength(1);
      const file = await linesOf(
        unwrap(await exportOf({ view: 'needs-my-review' }, h.admin('reviewer', REVIEWER))),
      );
      expect(file).toHaveLength(2);
      expect(file[1]).toContain(theirs.id);
    });

    it('writes the Category (with its parent) and Tags columns in the file', async () => {
      const ramadan = await sub('ramadan', 'Ramadan', category);
      const lamb = await tag('Lamb');
      const eid = await tag('Eid');
      const post = await filed('Iftar', ramadan, [lamb, eid]);
      const plain = await filed('Plain', category);
      const lines = await linesOf(
        unwrap(
          await exportOf({
            ids: [post.id, plain.id].join(','),
            columns: 'category,tags',
          }),
        ),
      );
      expect(lines[0]).toBe('Post ID,Title,Type,Author,Status,Updated (UTC),Category,Tags');
      const names = [
        [lamb, 'Lamb'],
        [eid, 'Eid'],
      ]
        .sort(([a], [b]) => (a! < b! ? -1 : 1))
        .map(([, name]) => name)
        .join(', ');
      expect(lines[1]).toContain(`,Recipes › Ramadan,"${names}"`);
      expect(lines[2]).toMatch(/,Recipes,$/);
    });
  });

  describe('refusals', () => {
    it.each([
      [{ view: 'live' }, 'view', 'value'],
      [{ status: 'live' }, 'status', 'value'],
      [{ status: 'draft', view: 'all' }, 'status', 'with-view'],
      [{ kind: 'recipe' }, 'kind', 'value'],
      [{ owner: 'buyer' }, 'owner', 'value'],
      [{ sellerId: 'x' }, 'sellerId', 'format'],
      [{ featured: 'yes' }, 'featured', 'value'],
      [{ q: 'a'.repeat(101) }, 'q', 'length'],
      [{ from: '2026-11-01' }, 'from', 'format'],
      [{ from: '2026-11-03T00:00:00Z', to: '2026-11-02T00:00:00Z' }, 'to', 'range'],
      [{ sort: 'title' }, 'sort', 'value'],
      [{ direction: 'up' }, 'direction', 'value'],
      [{ page: '0' }, 'page', 'range'],
      [{ pageSize: '101' }, 'pageSize', 'range'],
      [{ page: '10001', pageSize: '100' }, 'page', 'too-deep'],
      [{ limit: '0' }, 'limit', 'range'],
      [{ cursor: 'nope' }, 'cursor', 'format'],
      [{ limit: '5', sort: 'updated' }, 'sort', 'with-cursor'],
      [{ html: '1' }, 'html', 'unknown-field'],
      [{ page: ['1', '2'] }, 'page', 'type'],
      [{ category: 'recipes' }, 'category', 'format'],
      [{ tag: 'lamb' }, 'tag', 'format'],
    ])('refuses %j at %s (%s)', async (query, path, code) => {
      expect(refusal(await list(query))).toEqual({
        code: 'validation.failed',
        fields: expect.arrayContaining([{ path, code }]) as unknown,
      });
    });

    it('refuses a seller and anyone without the read key', async () => {
      const seller = h.seller('0197b000-0000-7000-8000-0000000000f2' as Id<'Seller'>, SELLER_KEYS);
      expect(refusal(await list({}, seller)).code).toBe('access.denied');
      expect(refusal(await exportOf({}, seller)).code).toBe('access.denied');
      expect(refusal(await list({}, h.admin('nobody', []))).code).toBe('access.denied');
      expect(refusal(await exportOf({}, h.admin('nobody', []))).code).toBe('access.denied');
    });
  });

  describe('the export', () => {
    it('writes the list as CSV in its sort, with chosen columns, and no body text', async () => {
      const { draft, live } = await three();
      const file = unwrap(await exportOf({ view: 'all', sort: 'created', direction: 'asc' }));
      expect(file.filename).toMatch(/^blog-posts-\d{4}-\d{2}-\d{2}\.csv$/);
      const lines = await linesOf(file);
      expect(lines[0]).toBe('Post ID,Title,Type,Author,Status,Updated (UTC)');
      expect(lines).toHaveLength(4);
      expect(lines[1]).toBe(
        `${draft.id},Eid sweets,News,Platform,Draft,${draft.updatedAt.toString()}`,
      );
      expect(lines.join('\n')).not.toContain('Start with dates');
      const wide = await linesOf(
        unwrap(await exportOf({ ids: live.id, columns: 'slug,stage,featured,published' })),
      );
      expect(wide[0]).toBe(
        'Post ID,Title,Type,Author,Status,Updated (UTC),Slug,Stage,Featured,Published (UTC)',
      );
      expect(wide[1]!.endsWith(`,${live.slug},,No,${live.publishedAt!.toString()}`)).toBe(true);
    });

    it('guards a title that starts like a formula', async () => {
      await createNews(h, h.admin('writer', WRITER), category, '=HYPERLINK("http://x","y")');
      const lines = await linesOf(unwrap(await exportOf()));
      expect(lines[1]).toContain(`"'=HYPERLINK(""http://x"",""y"")"`);
    });

    it('writes the chosen ids in the order given, and refuses an id that is no post of the Market', async () => {
      const { draft, live } = await three();
      const lines = await linesOf(unwrap(await exportOf({ ids: `${draft.id},${live.id}` })));
      expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual([draft.id, live.id]);
      // An id that is no post of this Market (the other Market's ids are not reachable here).
      const unknown = '0197b000-0000-7000-8000-0000000000aa';
      expect(refusal(await exportOf({ ids: `${draft.id},${unknown}` })).code).toBe(
        'blog.post-not-found',
      );
    });

    it('writes an XLSX file of strings only', async () => {
      await three();
      const xlsx = unwrap(await exportOf({ format: 'xlsx' }));
      expect(xlsx.filename).toMatch(/\.xlsx$/);
      const parts: Buffer[] = [];
      for await (const chunk of xlsx.chunks) {
        parts.push(typeof chunk === 'string' ? Buffer.from(chunk) : Buffer.from(chunk));
      }
      const book = new ExcelJS.Workbook();
      await book.xlsx.load(Buffer.concat(parts) as unknown as ArrayBuffer);
      const sheet = book.getWorksheet('Blog posts')!;
      expect(sheet.rowCount).toBe(4);
      const values: unknown[] = [];
      sheet.eachRow((row) =>
        row.eachCell((cell) => {
          values.push(cell.value);
        }),
      );
      expect(values.every((value) => typeof value === 'string')).toBe(true);
    });

    it.each([
      [{ format: 'pdf' }],
      [{ columns: 'body' }],
      [{ page: '2' }],
      [{ ids: 'not-an-id' }],
      [{ view: 'live' }],
      [
        {
          ids: Array.from(
            { length: 201 },
            (_, i) => `0197b000-0000-7000-8000-${String(i).padStart(12, '0')}`,
          ).join(','),
        },
      ],
    ])('refuses %j', async (query) => {
      const result = await exportOf(query);
      expect(result.ok).toBe(false);
    });

    it('refuses more than 10,000 matching posts with the total', async () => {
      await createNews(h, h.admin('writer', WRITER), category);
      const list = h.deps.posts;
      const many = Array.from({ length: 10_001 }, (_, i) => i);
      const spy = jest.spyOn(list, 'listPosts').mockResolvedValue(
        many.map((i) => ({
          post: {
            ...h.repo.allPosts(h.market)[0]!,
            id: `0197b000-0000-7000-8000-${String(i).padStart(12, '0')}` as PostId,
          },
          title: 't',
          openState: null,
        })),
      );
      expect(refusal(await exportOf())).toEqual({
        code: 'batch.too-large',
        max: 10_000,
        total: 10_001,
      });
      spy.mockRestore();
    });
  });
});
