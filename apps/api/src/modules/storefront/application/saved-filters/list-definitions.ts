import {
  canonicalQuery,
  savedListPayloadParser,
  type ListDefinition,
  type ListQueryField,
} from '../../../lists';
import {
  STOREFRONT_PAGE_EDIT,
  STOREFRONT_PAGE_READ,
  STOREFRONT_POPUP_EDIT,
  STOREFRONT_POPUP_READ,
  STOREFRONT_SHOWCASE_EDIT,
  STOREFRONT_SHOWCASE_READ,
  STOREFRONT_SLIDE_EDIT,
  STOREFRONT_SLIDE_READ,
} from '../../contracts/permissions';
import { PAGE_SORTS, PAGE_VIEWS, readPageSelector } from '../page-list-flow';
import { POPUP_SORTS, POPUP_VIEWS, readPopupSelector } from '../popup-list-flow';
import { SHOWCASE_SORTS, SHOWCASE_VIEWS, readShowcaseSelector } from '../showcase-list-flow';
import { SLIDER_LIST_VIEWS, SLIDER_SORTS, readSliderSelector } from '../slider/slider-list-flow';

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

// The admin Pages list: the same rule, with the type, template, draft and last-change filters.
// Sharing a filter needs the key that edits pages: a saved filter changes no page.
const PAGES: ListDefinition = {
  listKey: 'admin.storefront.pages',
  population: 'admin',
  viewKey: STOREFRONT_PAGE_READ.key,
  shareKey: STOREFRONT_PAGE_EDIT.key,
  parsePayload: savedListPayloadParser({
    views: PAGE_VIEWS,
    filterKeys: ['kind', 'template', 'draft', 'updatedFrom', 'updatedTo'],
    sorts: PAGE_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readPageSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          kind: selector.kind,
          template: selector.template,
          draft: selector.draft,
          updatedFrom: selector.updatedFrom,
          updatedTo: selector.updatedTo,
        }),
      };
    },
  }),
};

// The admin Sliders list (PR 3.1): the same rule, with the view, "on a page" and changes filters.
// Sharing a filter needs the key that edits sliders: a saved filter changes no slider.
const SLIDERS: ListDefinition = {
  listKey: 'admin.storefront.sliders',
  population: 'admin',
  viewKey: STOREFRONT_SLIDE_READ.key,
  shareKey: STOREFRONT_SLIDE_EDIT.key,
  parsePayload: savedListPayloadParser({
    views: SLIDER_LIST_VIEWS,
    filterKeys: ['kind', 'used', 'changes'],
    sorts: SLIDER_SORTS,
    read(query) {
      const fields: ListQueryField[] = [];
      const selector = readSliderSelector(query, fields);
      return {
        fields,
        canonical: canonicalQuery({
          q: selector.q,
          kind: selector.kind,
          used: selector.used,
          changes: selector.changes,
        }),
      };
    },
  }),
};

export const STOREFRONT_LISTS: readonly ListDefinition[] = [PAGES, POPUPS, SHOWCASES, SLIDERS];
