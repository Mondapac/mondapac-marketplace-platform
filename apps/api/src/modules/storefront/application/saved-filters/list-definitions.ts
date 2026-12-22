import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  STOREFRONT_POPUP_EDIT,
  STOREFRONT_POPUP_READ,
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_READ,
} from '../../contracts/permissions';
import { POPUP_SORTS, POPUP_VIEWS, readPopupSelector } from '../popup-list-flow';
import { SHOWCASE_SORTS, SHOWCASE_VIEWS, readShowcaseSelector } from '../showcase-list-flow';

// The admin Popups list registers with `lists` so it has saved filters through the generic routes.
// The selector keys of a saved filter go through the list's own reading (the one the list, its
// counts and its export use), so a saved value is exactly one the list accepts. Sharing a filter
// with everyone needs the key that edits popups: a saved filter changes no popup.

const POPUPS: ListDefinition = {
  listKey: 'admin.storefront.popups',
  population: 'admin',
  viewKey: STOREFRONT_POPUP_READ.key,
  shareKey: STOREFRONT_POPUP_EDIT.key,
  parsePayload: savedListPayloadParser({
    views: POPUP_VIEWS,
    filterKeys: ['kind', 'endsFrom', 'endsTo'],
    sorts: POPUP_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readPopupSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          kind: selector.kind,
          endsFrom: selector.endsFrom,
          endsTo: selector.endsTo,
        }),
      };
    },
  }),
};

// The admin Showcases list: the same rule, with the content, layout and used filters.
const SHOWCASES: ListDefinition = {
  listKey: 'admin.storefront.showcases',
  population: 'admin',
  viewKey: STOREFRONT_SHOWCASE_READ.key,
  shareKey: STOREFRONT_SHOWCASE_EDIT.key,
  parsePayload: savedListPayloadParser({
    views: SHOWCASE_VIEWS,
    filterKeys: ['content', 'layout', 'used'],
    sorts: SHOWCASE_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readShowcaseSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          content: selector.content,
          layout: selector.layout,
          used: selector.used,
        }),
      };
    },
  }),
};

export const STOREFRONT_LISTS: readonly ListDefinition[] = [POPUPS, SHOWCASES];
