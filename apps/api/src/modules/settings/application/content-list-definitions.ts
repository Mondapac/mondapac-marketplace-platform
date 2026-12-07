import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../lists';
import { SETTINGS_CONTENT_MANAGE, SETTINGS_CONTENT_VIEW } from '../contracts/permissions';
import { BLOCKED_WORD_SORTS, BLOCKED_WORD_VIEWS } from '../domain/blocked-word-list';
import { parseBlockedWordSelector } from './content-blocked-words';

// The blocked words list registers with `lists` (unified blocked words phase 3; CLAUDE.md rule 14)
// so it has saved personal and shared filters through the generic routes. A saved filter holds the
// view, the search text, the category and source filters, the sort and its direction; never the
// language (design section 5-1: the page names it, so a filter works on whichever language is
// open) and never the page. Sharing a filter with every admin needs `settings.content.manage`.

export const BLOCKED_WORDS_LIST_KEY = 'admin.settings.blocked-words';

const BLOCKED_WORDS: ListDefinition = {
  listKey: BLOCKED_WORDS_LIST_KEY,
  population: 'admin',
  viewKey: SETTINGS_CONTENT_VIEW.key,
  shareKey: SETTINGS_CONTENT_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: BLOCKED_WORD_VIEWS,
    filterKeys: ['category', 'source'],
    sorts: BLOCKED_WORD_SORTS,
    read(query) {
      const selector = parseBlockedWordSelector(query);
      if (!selector.ok) {
        const fields: readonly ListQueryField[] = selector.error.fields;
        return { fields, canonical: {} };
      }
      const { value } = selector;
      return {
        fields: [],
        canonical: canonicalQuery({
          q: value.q,
          category: value.categoryId,
          source: value.source,
        }),
      };
    },
  }),
};

export const SETTINGS_LISTS: readonly ListDefinition[] = [BLOCKED_WORDS];
