// The panel's API client, answered from fixtures: the list route and nothing else. The Drafts and
// Archived views and any search answer no posts.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const STATUSES = [
  'published',
  'draft',
  'in_review',
  'scheduled',
  'changes_requested',
  'approved',
  'unpublished',
  'archived',
] as const;
const KINDS = ['product', 'brand', 'event', 'news'] as const;
const TITLES = [
  'Eid sweets from three Brisbane bakeries and how to order them for the weekend',
  'Meet the family behind Saffron & Co',
  'Ramadan market evening at Sunnybank',
  'Halal certification explained: what the badge on a product means',
  'New this week',
  'Why we ask every seller for a certificate',
];
// The categories (Recipes with two subcategories, News, a merged one) and tags of PR 1.3.
const cat = (n: number) => id(800 + n);
const TAXONOMY = {
  categories: [
    {
      id: cat(1),
      slug: 'recipes',
      position: 0,
      parentId: null,
      names: { 'en-AU': 'Recipes' },
      state: 'active',
      mergedIntoId: null,
    },
    {
      id: cat(2),
      slug: 'ramadan',
      position: 0,
      parentId: cat(1),
      names: { 'en-AU': 'Ramadan' },
      state: 'active',
      mergedIntoId: null,
    },
    {
      id: cat(3),
      slug: 'quick-meals',
      position: 1,
      parentId: cat(1),
      names: { 'en-AU': 'Quick meals' },
      state: 'active',
      mergedIntoId: null,
    },
    {
      id: cat(4),
      slug: 'news',
      position: 1,
      parentId: null,
      names: { 'en-AU': 'Market news' },
      state: 'active',
      mergedIntoId: null,
    },
    {
      id: cat(5),
      slug: 'sweets',
      position: 2,
      parentId: null,
      names: { 'en-AU': 'Sweets' },
      state: 'merged',
      mergedIntoId: cat(1),
    },
  ],
  tags: ['Lamb', 'Eid', 'Brisbane', 'Bakery', 'Certificates'].map((name, n) => ({
    id: id(850 + n),
    slug: name.toLowerCase(),
    name,
  })),
  locales: { default: 'en-AU', supported: ['en-AU'] },
};
const CATEGORY_IDS = [cat(2), cat(4), cat(1), cat(3), cat(5)];
const TAG_IDS = TAXONOMY.tags.map((tag) => tag.id);

const entries = Array.from({ length: 25 }, (_, n) => n).map((n) => {
  const status = STATUSES[n % STATUSES.length]!;
  const open = status === 'published' && n % 3 === 0 ? 'in_review' : null;
  const actions = ['open'];
  if (n % 2 === 0) actions.push('edit');
  if (status === 'in_review') actions.push('approve', 'request-changes');
  if (status === 'published' || status === 'approved') actions.push('pause', 'feature');
  return {
    id: id(900 + n),
    kind: KINDS[n % 4]!,
    slug: `post-${n}-${TITLES[n % TITLES.length]!.toLowerCase()
      .replace(/[^a-z]+/g, '-')
      .slice(0, 30)}`,
    ownerType: n % 3 === 1 ? 'seller' : 'platform',
    sellerId: null,
    status,
    openState: open,
    title: TITLES[n % TITLES.length]!,
    featured: n === 3,
    scheduledAt: status === 'scheduled' ? '2026-11-24T21:00:00Z' : null,
    publishedAt:
      status === 'published' ? `2026-10-${String(5 + (n % 20)).padStart(2, '0')}T03:20:00Z` : null,
    updatedAt: `2026-11-${String(1 + (n % 17)).padStart(2, '0')}T0${n % 10}:30:00Z`,
    actions,
    // Blog upgrade PR 1.3: the category and tags of the newer version.
    categoryId: CATEGORY_IDS[n % CATEGORY_IDS.length]!,
    tagIds: TAG_IDS.filter((_, t) => (n + t) % 3 === 0),
  };
});
const counts = {
  all: 94,
  draft: 8,
  in_review: 6,
  changes_requested: 3,
  approved: 4,
  scheduled: 5,
  published: 60,
  unpublished: 3,
  archived: 5,
  'needs-my-review': 4,
};

export function callApi(_method: string, path: string) {
  if (path.startsWith('blog/admin/posts?')) {
    const params = new URL(`http://x/${path}`).searchParams;
    const none =
      globalThis.location.search.includes('empty') ||
      params.get('q') !== null ||
      params.get('view') === 'draft' ||
      params.get('view') === 'archived';
    return Promise.resolve({
      ok: true,
      status: 200,
      body: {
        items: none
          ? []
          : params.get('view') === 'needs-my-review'
            ? entries.filter((entry) => entry.status === 'in_review').slice(0, 4)
            : entries,
        counts: globalThis.location.search.includes('empty')
          ? Object.fromEntries(Object.keys(counts).map((key) => [key, 0]))
          : counts,
        total: none ? 0 : params.get('view') === 'needs-my-review' ? 4 : 94,
        page: 1,
        pageSize: 25,
        hasMore: !none,
        nextCursor: null,
      },
    });
  }
  if (path === 'blog/admin/taxonomy') {
    return Promise.resolve({ ok: true, status: 200, body: TAXONOMY });
  }
  return Promise.resolve({ ok: false, failure: { status: 404, code: 'not-found' } });
}
