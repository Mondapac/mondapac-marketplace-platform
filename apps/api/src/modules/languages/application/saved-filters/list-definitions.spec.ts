import { LISTS_AUDIT_LIST_KEYS } from '../../../lists/domain/audit';
import { LANGUAGES_LANGUAGE_MANAGE, LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import { ListTranslationGroups } from '../use-cases/list-translation-groups.use-case';
import { LANGUAGES_LISTS, TRANSLATIONS_LIST_KEY } from './list-definitions';

// The saved-filter document of the Translations list (language module build phase 7): closed and
// versioned, read by the list's own selector, stored in canonical form, and never holding the
// language or the page.

const [LIST] = LANGUAGES_LISTS;
if (LIST === undefined) throw new Error('missing list');
const BASE = { v: 1, view: 'to-translate', sort: 'area', direction: 'asc' } as const;
const fieldsOf = (result: ReturnType<typeof LIST.parsePayload>) =>
  result.ok ? null : result.error.fields;

describe('the languages saved-filter list', () => {
  it('is guarded by the key the list use case checks and shared by the language manager', () => {
    expect(LANGUAGES_LISTS).toHaveLength(1);
    expect(LIST.listKey).toBe(TRANSLATIONS_LIST_KEY);
    expect(LIST.listKey).toBe('admin.languages.translations');
    expect(LIST.population).toBe('admin');
    expect(LIST.viewKey).toBe(LANGUAGES_TRANSLATION_EDIT.key);
    expect(ListTranslationGroups.access.rule).toEqual({
      kind: 'permissions',
      allOf: [LIST.viewKey],
    });
    expect(LIST.shareKey).toBe(LANGUAGES_LANGUAGE_MANAGE.key);
    expect(LISTS_AUDIT_LIST_KEYS as readonly string[]).toContain(LIST.listKey);
  });

  it('keeps the smallest document and a full one in canonical form', () => {
    expect(LIST.parsePayload(BASE)).toEqual({ ok: true, value: { ...BASE, filters: {} } });
    const full = LIST.parsePayload({
      ...BASE,
      view: 'all',
      q: 'pay',
      sort: 'uses',
      direction: 'desc',
      filters: { area: 'checkout', status: 'missing', claim: 'yes', placeholders: 'yes' },
    });
    expect(full).toEqual({
      ok: true,
      value: {
        v: 1,
        view: 'all',
        q: 'pay',
        sort: 'uses',
        direction: 'desc',
        filters: { area: 'checkout', status: 'missing', claim: 'yes', placeholders: 'yes' },
      },
    });
    if (full.ok) expect(LIST.parsePayload(full.value)).toEqual(full);
  });

  it('keeps where the text is shown, and refuses a place the list does not know', () => {
    for (const kind of ['site', 'email', 'page', 'admin', 'seller']) {
      expect(LIST.parsePayload({ ...BASE, filters: { kind } })).toEqual({
        ok: true,
        value: { ...BASE, filters: { kind } },
      });
    }
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { kind: 'sms' } }))).toEqual([
      { path: 'payload.filters.kind', code: 'value' },
    ]);
  });

  it('refuses a language, an unknown view, a bad value and an unknown key', () => {
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { language: 'fa' } }))).toEqual([
      { path: 'payload.filters.language', code: 'unknown' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, view: 'nope' }))).toEqual([
      { path: 'payload.view', code: 'value' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { status: 'weird' } }))).toEqual([
      { path: 'payload.filters.status', code: 'value' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, filters: { claim: 'no' } }))).toEqual([
      { path: 'payload.filters.claim', code: 'value' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, page: 2 }))).toEqual([
      { path: 'payload.page', code: 'unknown' },
    ]);
    expect(fieldsOf(LIST.parsePayload({ ...BASE, sort: 'key' }))).toEqual([
      { path: 'payload.sort', code: 'value' },
    ]);
  });
});
