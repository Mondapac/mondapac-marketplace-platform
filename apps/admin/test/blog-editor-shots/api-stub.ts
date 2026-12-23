// The panel's API client, answered from fixtures: one post (a lamb recipe, or a fresh draft made
// from the Recipe template with `?fresh`), the taxonomy with a subcategory, and tag create.
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const POST_ID = id(1);
const fresh = globalThis.location.search.includes('fresh');
const blocks = globalThis.location.search.includes('blocks');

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
        ...(blocks
          ? [
              { type: 'heading', level: 2, text: 'What to order' },
              { type: 'product_cards', productIds: [id(40), id(41)] },
              { type: 'seller_card', sellerId: id(50) },
            ]
          : []),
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

const products = [
  [40, 'Lamb shoulder, bone in', 'LMB-SHD-01'],
  [41, 'Sangak bread', 'BRD-SNG-02'],
  [42, 'Saffron threads 1 g', 'SAF-001'],
  [43, 'Basmati rice 5 kg', 'RCE-BSM-5'],
].map(([n, name, productCode]) => ({
  productId: id(n as number),
  productCode,
  name,
  primaryImageId: null,
  status: 'published',
  offerCount: 2,
}));
const sellers = [
  [50, 'Al-Noor Butchers'],
  [51, 'Saffron & Co'],
].map(([n, storeName]) => ({
  sellerId: id(n as number),
  storeName,
  slug: String(storeName)
    .toLowerCase()
    .replace(/[^a-z]+/gu, '-'),
  status: 'approved',
}));

export function callApi(method: string, path: string, body?: unknown) {
  if (method === 'GET' && path.startsWith('catalog/admin/products')) {
    const ids = /ids=([^&]+)/u.exec(path)?.[1]?.split(',');
    const items = ids === undefined ? products : products.filter((p) => ids.includes(p.productId));
    return Promise.resolve({ ok: true, status: 200, body: { items, total: items.length } });
  }
  if (method === 'POST' && path === 'sellers/admin/sellers/list') {
    const ids = (body as { ids?: string }).ids?.split(',');
    const items = ids === undefined ? sellers : sellers.filter((s) => ids.includes(s.sellerId));
    return Promise.resolve({
      ok: true,
      status: 200,
      body: { items, total: items.length, hasNext: false },
    });
  }
  if (method === 'GET' && path === 'blog/admin/taxonomy') {
    return Promise.resolve({ ok: true, status: 200, body: taxonomy });
  }
  if (method === 'GET' && path === `blog/admin/posts/${POST_ID}`) {
    return Promise.resolve({ ok: true, status: 200, body: post });
  }
  if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/pick?')) {
    // The editor's tag picker (blog upgrade PR 1.2): every tag matching the text, plain substring.
    const query = new URLSearchParams(path.split('?')[1]);
    const text = (query.get('q') ?? '').toLowerCase();
    const picked = query.get('ids')?.split(',') ?? [];
    const all = taxonomy.tags.map((tag) => ({ ...tag, posts: 1 }));
    const matches = all.filter(
      (tag) => !picked.includes(tag.id) && (tag.name ?? '').toLowerCase().includes(text),
    );
    const exact = all.find((tag) => text !== '' && (tag.name ?? '').toLowerCase() === text) ?? null;
    const body = {
      matches: matches.slice(0, 8),
      exact,
      exactMergedFrom: null,
      similar: [],
      picked: all.filter((tag) => picked.includes(tag.id)),
    };
    return Promise.resolve({ ok: true, status: 200, body });
  }
  if (method === 'POST' && path === 'blog/admin/taxonomy/tags/inline') {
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
