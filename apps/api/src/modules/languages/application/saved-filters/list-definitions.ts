import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import { LANGUAGES_LANGUAGE_MANAGE, LANGUAGES_TRANSLATION_EDIT } from '../../contracts/permissions';
import {
  TRANSLATION_FILTER_KEYS,
  TRANSLATION_SORTS,
  TRANSLATION_VIEWS,
} from '../../domain/translation-list';
import { parseTranslationSelector } from '../translation-list-flow';

// The Translations list registers with `lists` (build phase 7; CLAUDE.md rule 14) so it has saved
// personal and shared filters through the generic routes. A saved filter holds the view, the search
// text, the filters, the sort and its direction, never the language (the request names it, so
// a filter works on whichever language is open) and never the page. Its selector keys go through
// the list's own reading, so a saved value is exactly one the list accepts. Sharing a filter with
// everyone needs `languages.language.manage` (a lead sets the shared filters, a translator uses
// them); a saved filter changes no text.

export const TRANSLATIONS_LIST_KEY = 'admin.languages.translations';

const TRANSLATIONS: ListDefinition = {
  listKey: TRANSLATIONS_LIST_KEY,
  population: 'admin',
  viewKey: LANGUAGES_TRANSLATION_EDIT.key,
  shareKey: LANGUAGES_LANGUAGE_MANAGE.key,
  parsePayload: savedListPayloadParser({
    views: TRANSLATION_VIEWS,
    filterKeys: TRANSLATION_FILTER_KEYS,
    sorts: TRANSLATION_SORTS,
    read(query) {
      const selector = parseTranslationSelector(query);
      if (!selector.ok) {
        const fields: readonly ListQueryField[] = selector.error.fields;
        return { fields, canonical: {} };
      }
      const { value } = selector;
      return {
        fields: [],
        canonical: canonicalQuery({
          q: value.q,
          area: value.area,
          kind: value.kind,
          status: value.status,
          claim: value.claim ? 'yes' : null,
          placeholders: value.placeholders ? 'yes' : null,
          doubt: value.doubt ? 'yes' : null,
          unedited: value.unedited ? 'yes' : null,
        }),
      };
    },
  }),
};

export const LANGUAGES_LISTS: readonly ListDefinition[] = [TRANSLATIONS];
