import type { LinkPage } from '../../shared/picker/page-picker-field.tsx';
import { LOOKUP_CHUNK, SEARCH_SIZE, type PickerReads } from '../../shared/picker/picker-lookup.ts';

/**
 * The pages a link of the left or Browse menu may go to: the same list as the mega menus', read
 * through the site menus' own route, which asks their edit key (`storefront.navigation.edit`).
 */
export const SITE_MENU_PAGES: PickerReads<LinkPage> = {
  idOf: (page) => page.ref,
  lookupPath: (refs) =>
    `storefront/admin/site-menus/link-pages?ids=${refs.slice(0, LOOKUP_CHUNK).join(',')}`,
  searchPath: (text) =>
    `storefront/admin/site-menus/link-pages?pageSize=${SEARCH_SIZE}${
      text === '' ? '' : `&q=${encodeURIComponent(text)}`
    }`,
};

/**
 * The names the buyer site itself gives some pages in these menus, where the page list says it
 * otherwise (storefront domain/site-menu.ts SITE_NAMES): an entry without a label shows this one.
 */
const SITE_NAMES: Readonly<Record<string, string>> = {
  'become-seller': 'Sell with us',
  express: 'Express',
  new: 'New this week',
};

export const siteNameOf = (target: { readonly kind: string; readonly key?: string }) =>
  target.kind === 'site-page' && target.key !== undefined ? (SITE_NAMES[target.key] ?? null) : null;
