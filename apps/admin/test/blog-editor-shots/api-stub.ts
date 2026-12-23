// The panel's API client, answered from fixtures: one post (a lamb recipe, or a fresh draft made
// from the Recipe template with `?fresh`), the taxonomy with a subcategory, and tag create.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const POST_ID = id(1);
const fresh = globalThis.location.search.includes('fresh');

const taxonomy = {
  categories: [
    { id: id(5), slug: 'recipes', position: 1, names: { en: 'Recipes' } },
    { id: id(7), slug: 'ramadan', position: 1, parentId: id(5), names: { en: 'Ramadan' } },
    { id: id(12), slug: 'quick-meals', position: 2, parentId: id(5), names: { en: 'Quick meals' } },
    { id: id(6), slug: 'news', position: 2, names: { en: 'News' } },
    { id: id(13), slug: 'sellers', position: 3, names: { en: 'Meet the sellers' } },
  ],
  tags: [
    ['Eid', 'eid'],
    ['Lamb', 'lamb'],
    ['lamb recipes', 'lamb-recipes'],
    ['Saffron', 'saffron'],
    ['Ramadan', 'ramadan'],
    ['Slow cooking', 'slow-cooking'],
  ].map(([name, slug], n) => ({ id: id(20 + n), slug, name })),
};

const content = fresh
  ? {
      title: 'Slow-roast lamb shoulder for Eid',
      excerpt: '',
      body: [
        { type: 'heading', level: 2, text: 'Ingredients' },
        { type: 'heading', level: 2, text: 'Method' },
      ],
      categoryId: id(7),
      tagIds: [],
    }
  : {
      title: 'Slow-roast lamb shoulder for Eid',
      excerpt:
        'A five-hour roast that waits for you, with saffron rice and what to order by Thursday.',
      body: [
        {
          type: 'paragraph',
          text: 'Eid lunch is the one meal everyone remembers. This shoulder goes in at nine and is ready when the guests are.',
        },
        { type: 'heading', level: 2, text: 'Ingredients' },
        {
          type: 'list',
          ordered: false,
          items: ['2 kg lamb shoulder, bone in', '1 g saffron', '4 cloves garlic'],
        },
        {
          type: 'tip',
          title: 'Order by Thursday',
          text: 'Butchers close early on the eve of Eid. Order the lamb by Thursday.',
        },
      ],
      categoryId: id(7),
      tagIds: [id(20), id(21), id(23)],
    };

const post = {
  id: POST_ID,
  kind: 'product',
  slug: 'slow-roast-lamb-shoulder-for-eid',
  ownerType: 'platform',
  sellerId: null,
  status: 'draft',
  open: {
    id: id(2),
    versionNo: 3,
    state: 'draft',
    content: {
      coverImageId: null,
      coverAlt: null,
      seoTitle: null,
      seoDescription: null,
      authorDisplay: null,
      links: [],
      event: null,
      ...content,
    },
    editedByReviewer: false,
    updatedAt: '2026-12-23T03:20:00.000Z',
    decision: null,
    decisionNote: null,
  },
  live: null,
};

export function callApi(method: string, path: string, body?: unknown) {
  if (method === 'GET' && path === 'blog/admin/taxonomy') {
    return Promise.resolve({ ok: true, status: 200, body: taxonomy });
  }
  if (method === 'GET' && path === `blog/admin/posts/${POST_ID}`) {
    return Promise.resolve({ ok: true, status: 200, body: post });
  }
  if (method === 'POST' && path === 'blog/admin/taxonomy/tags') {
    const name = (body as { name: string }).name;
    return Promise.resolve({ ok: true, status: 201, body: { id: id(99), slug: name, name } });
  }
  if (method === 'PUT' && path === `blog/admin/posts/${POST_ID}/draft`) {
    // Every save is refused for its address, to show how a refused field on a hidden tab looks.
    return Promise.resolve({
      ok: false,
      failure: {
        status: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'slug', code: 'format' }] },
      },
    });
  }
  return new Promise(() => undefined);
}
