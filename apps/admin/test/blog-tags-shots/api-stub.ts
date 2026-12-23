// The panel's API client, answered from fixtures: 61 tags of a Market with two languages, some
// unused, one hidden, one merged, with similar names (Lamb and lamb recipes).
const id = (n: number) => `0190a000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const day = (n: number) => new Date(Date.UTC(2026, 11, 23) - n * 86_400_000).toISOString();

function tag(n: number, name: string, over: Record<string, unknown> = {}) {
  return {
    id: id(n),
    slug: name.toLowerCase().replace(/[^a-z0-9]+/gu, '-'),
    name,
    names: { 'en-AU': name },
    descriptions: {},
    hidden: false,
    state: 'active',
    mergedIntoId: null,
    mergedIntoName: null,
    mergedAt: null,
    counts: { live: 4, all: 5 },
    lastUsedAt: day(n % 40),
    notOnAnyPost: false,
    deletable: false,
    missingLocales: ['ms-MY'],
    similarTo: null,
    ...over,
  };
}

const named = [
  tag(1, 'Lamb', {
    names: { 'en-AU': 'Lamb', 'ms-MY': 'Kambing' },
    descriptions: { 'en-AU': 'Lamb recipes, cuts and where to buy halal lamb.' },
    missingLocales: [],
    counts: { live: 14, all: 14 },
    lastUsedAt: day(2),
  }),
  tag(2, 'lamb recipes', {
    counts: { live: 2, all: 2 },
    lastUsedAt: day(21),
    similarTo: { id: id(1), name: 'Lamb' },
  }),
  tag(3, 'Eid', {
    names: { 'en-AU': 'Eid', 'ms-MY': 'Hari Raya' },
    missingLocales: [],
    counts: { live: 11, all: 11 },
    lastUsedAt: day(1),
  }),
  tag(4, 'Saffron', { counts: { live: 6, all: 6 }, lastUsedAt: day(30) }),
  tag(5, 'Mid-autumn', {
    counts: { live: 0, all: 0 },
    lastUsedAt: null,
    notOnAnyPost: true,
    deletable: true,
  }),
  tag(6, 'Street food', { hidden: true, counts: { live: 3, all: 3 } }),
  tag(7, 'Halal guide', {
    state: 'merged',
    mergedIntoId: id(1),
    mergedIntoName: 'Lamb',
    mergedAt: day(3),
    counts: { live: 1, all: 1 },
  }),
];
const extra = Array.from({ length: 54 }, (_, i) =>
  tag(100 + i, `Topic ${String(i + 1).padStart(2, '0')}`, {
    counts: i % 9 === 0 ? { live: 0, all: 0 } : { live: i % 5, all: (i % 5) + (i % 2) },
    notOnAnyPost: i % 9 === 0,
    deletable: i % 18 === 0,
    lastUsedAt: i % 9 === 0 ? null : day(i),
  }),
);
const all = [...named, ...extra];
const LOCALES = { default: 'en-AU', supported: ['en-AU', 'ms-MY'] };

function list(path: string) {
  const q = new URLSearchParams(path.split('?')[1] ?? '');
  const chip = q.get('filter');
  const text = (q.get('q') ?? '').toLowerCase();
  const page = Number(q.get('page') ?? '1');
  const size = Number(q.get('pageSize') ?? '25');
  const sort = q.get('sort') ?? 'name';
  const dir = q.get('direction') === 'desc' ? -1 : 1;
  let rows = all.filter((t) => (chip === 'merged' ? t.state === 'merged' : t.state === 'active'));
  if (chip === 'unused') rows = rows.filter((t) => t.notOnAnyPost);
  if (chip === 'deletable') rows = rows.filter((t) => t.deletable);
  if (chip === 'hidden') rows = rows.filter((t) => t.hidden);
  if (chip === 'missing-translation') rows = rows.filter((t) => t.missingLocales.length > 0);
  if (text !== '') rows = rows.filter((t) => t.name.toLowerCase().includes(text));
  rows = [...rows].sort((a, b) =>
    sort === 'posts'
      ? dir * (a.counts.all - b.counts.all) || a.name.localeCompare(b.name)
      : dir * a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
  );
  const active = all.filter((t) => t.state === 'active');
  return {
    items: rows.slice((page - 1) * size, page * size),
    chips: {
      all: active.length,
      unused: active.filter((t) => t.notOnAnyPost).length,
      deletable: active.filter((t) => t.deletable).length,
      'missing-translation': active.filter((t) => t.missingLocales.length > 0).length,
      hidden: active.filter((t) => t.hidden).length,
      merged: all.length - active.length,
    },
    total: rows.length,
    page,
    pageSize: size,
    paging: 'pages',
    hasNext: page * size < rows.length,
    hasMore: page * size < rows.length,
    locales: LOCALES,
  };
}

const ok = (body: unknown) => ({ ok: true, status: 200, body });

export async function callApi(method: string, path: string, body?: unknown) {
  await new Promise((done) => setTimeout(done, 20));
  if (method === 'GET' && path.startsWith('lists/admin/saved-filters')) {
    return ok({ items: [], canShare: true });
  }
  if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/merge-preview')) {
    return ok({ live: 15, all: 15, overlap: 1 });
  }
  if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/similar')) {
    return ok({
      tags: [
        { id: id(1), slug: 'lamb', name: 'Lamb', hidden: false, mergedIntoId: null, posts: 14 },
      ],
    });
  }
  if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags/0190')) {
    return ok(all.find((t) => path.endsWith(t.id)));
  }
  if (method === 'GET' && path.startsWith('blog/admin/taxonomy/tags')) return ok(list(path));
  if (path === 'blog/admin/taxonomy/tags/hidden') {
    return ok({ changed: (body as { ids: string[] }).ids, skipped: [] });
  }
  if (path === 'blog/admin/taxonomy/tags/delete') {
    return ok({ deleted: (body as { ids: string[] }).ids, skipped: [] });
  }
  return ok(named[0]);
}
