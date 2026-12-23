// The panel's API client, answered from fixtures: the blog taxonomy of a Market with two
// languages, a two-level tree, a hidden parent, a merged and an archived category.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;

function category(n: number, slug: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id: id(n),
    slug,
    position: n,
    parentId: null,
    names: { 'en-AU': name },
    texts: {},
    coverImageId: null,
    shown: true,
    shownOnSite: true,
    hiddenByParent: false,
    state: 'active',
    mergedIntoId: null,
    mergedAt: null,
    archivedAt: null,
    deletable: false,
    counts: { live: 6, all: 8, liveWithSubcategories: 6, allWithSubcategories: 8 },
    ...over,
  };
}

const categories = [
  category(1, 'recipes', 'Recipes', {
    names: { 'en-AU': 'Recipes', 'ms-MY': 'Resipi' },
    texts: {
      'en-AU': {
        description: 'Cook at home with halal produce.',
        seoTitle: null,
        seoDescription: null,
      },
    },
    counts: { live: 9, all: 13, liveWithSubcategories: 24, allWithSubcategories: 31 },
  }),
  category(2, 'quick-dinners', 'Quick dinners', {
    parentId: id(1),
    position: 1,
    texts: {
      'en-AU': {
        description: 'Dinners ready in 30 minutes from pantry staples.',
        seoTitle: 'Quick halal dinners in 30 minutes',
        seoDescription: null,
      },
    },
  }),
  category(3, 'ramadan', 'Ramadan', {
    parentId: id(1),
    position: 2,
    counts: { live: 9, all: 10, liveWithSubcategories: 9, allWithSubcategories: 10 },
  }),
  category(4, 'seller-stories', 'Seller stories', {
    counts: { live: 12, all: 15, liveWithSubcategories: 12, allWithSubcategories: 15 },
  }),
  category(5, 'halal-guide', 'Halal guide', {
    shown: false,
    shownOnSite: false,
    counts: { live: 0, all: 2, liveWithSubcategories: 2, allWithSubcategories: 4 },
  }),
  category(8, 'certificates', 'Certificates', {
    parentId: id(5),
    position: 1,
    shownOnSite: false,
    hiddenByParent: true,
    counts: { live: 2, all: 2, liveWithSubcategories: 2, allWithSubcategories: 2 },
  }),
  category(6, 'news', 'News', {
    deletable: true,
    counts: { live: 18, all: 18, liveWithSubcategories: 18, allWithSubcategories: 18 },
  }),
  category(7, 'old-news', 'Announcements', {
    state: 'merged',
    mergedIntoId: id(6),
    mergedAt: '2026-12-20T00:00:00Z',
  }),
  category(9, 'eid-2025', 'Eid 2025', { state: 'archived', archivedAt: '2026-12-01T00:00:00Z' }),
];

export async function callApi(method: string, path: string) {
  await new Promise((done) => setTimeout(done, 20));
  if (method === 'GET' && path === 'blog/admin/taxonomy') {
    return {
      ok: true,
      status: 200,
      body: { categories, tags: [], locales: { default: 'en-AU', supported: ['en-AU', 'ms-MY'] } },
    };
  }
  if (path.endsWith('/reorder')) return { ok: true, status: 200, body: { categories } };
  if (method === 'GET')
    return { ok: true, status: 200, body: { items: [], page: 1, pageSize: 24, hasMore: false } };
  return { ok: true, status: 200, body: categories[5] };
}
