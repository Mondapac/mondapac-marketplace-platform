import { problem, type Problems } from './fields';
import { MENU_ASSIGNABLE_PAGES, type MenuPage } from './mega-menu-pages';

// Reads an address of the buyer site as the page it shows, for the menu of that page. Pure: a page
// named by a record is answered by its slug or id, and the caller asks the record's owner.

export type SitePlace =
  | { readonly kind: 'page'; readonly page: MenuPage }
  | { readonly kind: 'landing-page' | 'category' | 'seller' | 'brand'; readonly slug: string }
  | { readonly kind: 'product'; readonly id: string };

/** The longest address asked for. */
export const SITE_PATH_MAX = 300;

/** An address without its query: never a `?`, `#`, backslash, white space or control character. */
const PATH = /^\/[^?#\\\s\p{Cc}]*$/u;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const PRODUCT = /^(?:.*-)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/iu;

const PAGES = new Map(
  MENU_ASSIGNABLE_PAGES.map((page) => [page.path, { kind: page.kind, key: page.key } as const]),
);
const OTHER: SitePlace = { kind: 'page', page: { kind: 'other' } };

/** The kinds of page whose address is one slug below a fixed word. */
const BY_SLUG = { l: 'landing-page', s: 'seller', brands: 'brand', c: 'category' } as const;

/** Reads the address; a malformed one is pushed as a problem and answers null. */
export function sitePlaceOf(problems: Problems, field: string, value: unknown): SitePlace | null {
  if (typeof value !== 'string') {
    problem(problems, field, value === undefined ? 'required' : 'type');
    return null;
  }
  if (value.length > SITE_PATH_MAX || !PATH.test(value)) {
    problem(problems, field, value.length > SITE_PATH_MAX ? 'length' : 'format');
    return null;
  }
  const path = value === '/' ? value : value.replace(/\/+$/u, '');
  const [, first = '', ...rest] = path.split('/');
  if (first === 'checkout') return { kind: 'page', page: { kind: 'checkout' } };
  // The account has one choice for all its pages.
  if (first === 'account') return { kind: 'page', page: { kind: 'site-page', key: 'account' } };
  const fixed = PAGES.get(path === '' ? '/' : path);
  if (fixed !== undefined) return { kind: 'page', page: fixed };
  const last = rest.at(-1) ?? '';
  if (first === 'p' && rest.length === 1) {
    const id = PRODUCT.exec(last)?.[1];
    return id === undefined ? OTHER : { kind: 'product', id: id.toLowerCase() };
  }
  const kind = Object.hasOwn(BY_SLUG, first) ? BY_SLUG[first as keyof typeof BY_SLUG] : undefined;
  // An old category address names its parent first: `/c/<parent>/<category>`.
  const segments = kind === 'category' ? 2 : 1;
  return kind === undefined || rest.length < 1 || rest.length > segments || !SLUG.test(last)
    ? OTHER
    : { kind, slug: last };
}
