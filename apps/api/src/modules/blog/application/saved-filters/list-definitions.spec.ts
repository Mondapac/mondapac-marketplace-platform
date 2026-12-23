import { BLOG_LISTS } from './list-definitions';
import { BLOG_POST_READ, BLOG_SAVED_FILTER_SHARE } from '../../contracts/permissions';
import { ListBlogPosts } from '../use-cases/list-posts.use-case';

// The saved-filter document of the admin Blog posts list (super list phase 4, PR10): closed and
// versioned, read by the list's own selector, stored in canonical form.

const ID = '01990000-0000-7000-8000-00000000E001';
const [LIST] = BLOG_LISTS;
if (LIST === undefined) throw new Error('missing list');
const fieldsOf = (result: ReturnType<typeof LIST.parsePayload>) =>
  result.ok ? null : result.error.fields;
const BASE = { v: 1, view: 'all', sort: 'created', direction: 'desc' } as const;

describe('the blog saved-filter list', () => {
  it('is guarded by the key the list use case checks and shared with the module key', () => {
    expect(LIST.listKey).toBe('admin.blog.posts');
    expect(LIST.population).toBe('admin');
    expect(LIST.viewKey).toBe(BLOG_POST_READ.key);
    expect(ListBlogPosts.access.rule).toEqual({ kind: 'permissions', allOf: [LIST.viewKey] });
    expect(LIST.shareKey).toBe(BLOG_SAVED_FILTER_SHARE.key);
  });

  it('keeps a document in its canonical form, with a Persian search as given', () => {
    const result = LIST.parsePayload({
      ...BASE,
      view: 'in_review',
      q: ' گوشت‌حلال ',
      filters: {
        kind: 'event',
        owner: 'seller',
        sellerId: ID,
        featured: 'false',
        to: '2026-11-15T00:00:00Z',
      },
      sort: 'updated',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        ...BASE,
        view: 'in_review',
        q: 'گوشت‌حلال',
        filters: {
          kind: 'event',
          owner: 'seller',
          sellerId: ID.toLowerCase(),
          featured: 'false',
          to: '2026-11-15T00:00:00Z',
        },
        sort: 'updated',
      },
    });
    if (result.ok) expect(LIST.parsePayload(result.value)).toEqual(result);
  });

  it.each([
    [{ ...BASE, columns: ['title'] }, 'payload.columns', 'unknown'],
    [{ ...BASE, filters: { status: 'draft' } }, 'payload.filters.status', 'unknown'],
    [{ ...BASE, v: null }, 'payload.v', 'value'],
    [{ ...BASE, view: 'live' }, 'payload.view', 'value'],
    [{ ...BASE, sort: 'title' }, 'payload.sort', 'value'],
    [{ ...BASE, direction: 'asc ' }, 'payload.direction', 'value'],
    [{ ...BASE, filters: { featured: 'yes' } }, 'payload.filters.featured', 'value'],
    [{ ...BASE, filters: { owner: 'admin' } }, 'payload.filters.owner', 'value'],
    [{ ...BASE, q: 'a\u0007b' }, 'payload.q', 'format'],
    [{ ...BASE, q: 'x'.repeat(101) }, 'payload.q', 'length'],
  ])('refuses a document that is not one the list accepts (%#)', (payload, path, code) => {
    expect(fieldsOf(LIST.parsePayload(payload))).toContainEqual({ path, code });
  });
});

describe('the blog tags saved-filter list (blog upgrade PR 2.2)', () => {
  const TAGS = BLOG_LISTS.find((list) => list.listKey === 'admin.blog.tags');
  if (TAGS === undefined) throw new Error('missing tags list');
  const TAG_BASE = { v: 1, sort: 'name', direction: 'asc' } as const;

  it('is guarded by the key the Tags list checks and shared with the module key', () => {
    expect(TAGS.population).toBe('admin');
    expect(TAGS.viewKey).toBe(BLOG_POST_READ.key);
    expect(TAGS.shareKey).toBe(BLOG_SAVED_FILTER_SHARE.key);
  });

  it('keeps the chip and the filter panel in canonical form, chips in their own order', () => {
    const result = TAGS.parsePayload({
      ...TAG_BASE,
      q: ' lamb ',
      filters: {
        filter: 'hidden,unused,hidden',
        visibility: 'hidden',
        use: 'not-on-posts',
        missing: 'fa',
      },
      sort: 'posts',
      direction: 'desc',
    });
    expect(result).toEqual({
      ok: true,
      value: {
        ...TAG_BASE,
        q: 'lamb',
        filters: {
          filter: 'unused,hidden',
          visibility: 'hidden',
          use: 'not-on-posts',
          missing: 'fa',
        },
        sort: 'posts',
        direction: 'desc',
      },
    });
    if (result.ok) expect(TAGS.parsePayload(result.value)).toEqual(result);
  });

  it.each([
    [{ ...TAG_BASE, view: 'all' }, 'payload.view', 'unknown'],
    [{ ...TAG_BASE, filters: { filter: 'old' } }, 'payload.filters.filter', 'value'],
    [{ ...TAG_BASE, filters: { visibility: 'maybe' } }, 'payload.filters.visibility', 'value'],
    [{ ...TAG_BASE, filters: { use: 'often' } }, 'payload.filters.use', 'value'],
    [{ ...TAG_BASE, filters: { missing: '12' } }, 'payload.filters.missing', 'value'],
    [{ ...TAG_BASE, filters: { page: '2' } }, 'payload.filters.page', 'unknown'],
    [{ ...TAG_BASE, sort: 'created' }, 'payload.sort', 'value'],
  ])('refuses a document the Tags list does not accept (%#)', (payload, path, code) => {
    expect(fieldsOf(TAGS.parsePayload(payload))).toContainEqual({ path, code });
  });
});
