import { LISTS_AUDIT_LIST_KEYS } from '../../lists/domain/audit';
import { SETTINGS_CONTENT_MANAGE, SETTINGS_CONTENT_VIEW } from '../contracts/permissions';
import { BLOCKED_WORDS_LIST_KEY, SETTINGS_LISTS } from './content-list-definitions';
import { ListContentBlockedWords } from './use-cases/list-content-blocked-words.use-case';

// The saved-filter document of the blocked words list (unified blocked words phase 3): closed and
// versioned, read by the list's own selector, stored in canonical form, never holding the language
// or the page.

const [LIST] = SETTINGS_LISTS;
if (LIST === undefined) throw new Error('missing list');
const BASE = { v: 1, view: 'live', sort: 'word', direction: 'asc' } as const;
const fieldsOf = (result: ReturnType<typeof LIST.parsePayload>) =>
  result.ok ? null : result.error.fields;

describe('the blocked words saved-filter list', () => {
  it('is guarded by the key the list use case checks and shared by the content manager', () => {
    expect(SETTINGS_LISTS).toHaveLength(1);
    expect(LIST.listKey).toBe(BLOCKED_WORDS_LIST_KEY);
    expect(LIST.population).toBe('admin');
    expect(LIST.viewKey).toBe(SETTINGS_CONTENT_VIEW.key);
    expect(ListContentBlockedWords.access.rule).toEqual({
      kind: 'permissions',
      allOf: [LIST.viewKey],
    });
    expect(LIST.shareKey).toBe(SETTINGS_CONTENT_MANAGE.key);
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keeps the smallest document and a full one in canonical form', () => {
    expect(LIST.parsePayload(BASE)).toEqual({ ok: true, value: { ...BASE, filters: {} } });
    const category = '01990000-0000-7000-8000-0000000000c1';
    const full = LIST.parsePayload({
      ...BASE,
      view: 'removed',
      q: 'bad',
      sort: 'added',
      direction: 'desc',
      filters: { category, source: 'base' },
    });
    expect(full).toEqual({
      ok: true,
      value: {
        v: 1,
        view: 'removed',
        q: 'bad',
        sort: 'added',
        direction: 'desc',
        filters: { category, source: 'base' },
      },
    });
    if (full.ok) expect(LIST.parsePayload(full.value)).toEqual(full);
  });

  it('refuses a language, an unknown view, a bad category or source and an unknown key', () => {
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { language: 'fa' } }))).toEqual([
      { path: 'payload.filters.language', code: 'unknown' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, view: 'nope' }))).toEqual([
      { path: 'payload.view', code: 'value' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { source: 'other' } }))).not.toBeNull();
    expect(
      fieldsOf(LIST.parsePayload({ ...BASE, filters: { category: 'not-an-id' } })),
    ).not.toBeNull();
    expect(fieldsOf(LIST.parsePayload({ ...BASE, page: 2 }))).not.toBeNull();
  });
});
