import { MENU_FIXED_PAGES, type MenuFixedPage } from './link-targets';
import {
  at,
  closedObject,
  isRecord,
  list,
  problem,
  uuid,
  wholeNumber,
  type Problems,
} from './fields';

// Which mega menu a page of the buyer site shows (mega menu design v4, sections 8 and 9): the
// targets an admin may give a menu of their own, and the one precedence rule. Pure. A page has no
// row of its own: it follows the Market's default menu until a target that covers it says otherwise.

export const MENU_PAGE_LIMITS = {
  /** Targets of one menu, and of "No mega menu" (design section 7). */
  perMenu: 50,
  /** Targets one save may change: a whole "Shown on" tab, every row replaced. */
  changes: 100,
} as const;

/** What a menu may be given to: one page, or a group of pages of one kind. */
export const MENU_PAGE_KINDS = [
  'site-page',
  'info-page',
  'landing-page',
  'category',
  'seller',
  'brand',
  'group',
] as const;
export type MenuPageKind = (typeof MENU_PAGE_KINDS)[number];

export const MENU_PAGE_GROUPS = [
  { key: 'all-products', title: 'All products' },
  { key: 'all-sellers', title: 'All stores' },
  { key: 'all-brands', title: 'All brands' },
  { key: 'all-landing-pages', title: 'All landing pages' },
  { key: 'all-help-pages', title: 'All help pages' },
] as const;
export type MenuPageGroup = (typeof MENU_PAGE_GROUPS)[number]['key'];

/**
 * Site pages a menu entry may link to that are no page of their own here: two are pages of the
 * account, which has one choice, and the seller sign-in is not a page of the buyer site.
 */
const NOT_ASSIGNABLE = new Set(['saved-lists', 'track-order', 'seller-sign-in']);

/** The pages with a fixed address that may have a menu of their own. Checkout never has one. */
export const MENU_ASSIGNABLE_PAGES: readonly MenuFixedPage[] = [
  ...MENU_FIXED_PAGES.filter((page) => page.kind === 'site-page' && !NOT_ASSIGNABLE.has(page.key)),
  { kind: 'site-page', key: 'search', title: 'Search', path: '/search', live: true },
  { kind: 'site-page', key: 'cart', title: 'Cart', path: '/cart', live: true },
  { kind: 'site-page', key: 'account', title: 'Account', path: '/account', live: true },
  ...MENU_FIXED_PAGES.filter((page) => page.kind === 'info-page'),
];

const FIXED = new Map(MENU_ASSIGNABLE_PAGES.map((page) => [`${page.kind}:${page.key}`, page]));
const GROUPS = new Map<string, string>(MENU_PAGE_GROUPS.map((group) => [group.key, group.title]));

/** The page of a fixed address a target names; null for any other target. */
export const assignablePage = (target: MenuPageTarget): MenuFixedPage | null =>
  FIXED.get(menuPageRef(target)) ?? null;
export const groupTitle = (key: string): string | null => GROUPS.get(key) ?? null;

export const MENU_PAGE_KEYS: readonly string[] = [
  ...new Set([
    ...MENU_ASSIGNABLE_PAGES.map((page) => page.key),
    ...MENU_PAGE_GROUPS.map((group) => group.key),
  ]),
];

/** A target; `key` is a page or group key, or the id of a landing page, category, seller or brand. */
export interface MenuPageTarget {
  readonly kind: MenuPageKind;
  readonly key: string;
}

/** `<kind>:<key>`, as the page picker writes it: the target's name in every route. */
export const menuPageRef = (target: MenuPageTarget): string => `${target.kind}:${target.key}`;

/** Whether the target is named by an id of another record (and may therefore go missing). */
export const hasRecord = (target: MenuPageTarget): boolean =>
  target.kind === 'landing-page' ||
  target.kind === 'category' ||
  target.kind === 'seller' ||
  target.kind === 'brand';

/** What a target shows; a target with no choice follows the default menu. */
export interface MenuPageChoice {
  /** Null: no mega menu on these pages. */
  readonly menuId: string | null;
  /** Categories only: the categories below follow, unless a nearer one says otherwise. */
  readonly includeSubcategories: boolean;
  /** Categories only: the products of the covered categories follow too. */
  readonly includeProducts: boolean;
}

export interface MenuPageAssignment extends MenuPageChoice {
  readonly target: MenuPageTarget;
}

export const sameChoice = (a: MenuPageChoice | null, b: MenuPageChoice | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.menuId === b.menuId &&
    a.includeSubcategories === b.includeSubcategories &&
    a.includeProducts === b.includeProducts);

/** Reads one `<kind>:<key>`; the problem is pushed with its path. Null when there is any. */
export function parseMenuPageRef(
  problems: Problems,
  path: string,
  value: unknown,
): MenuPageTarget | null {
  if (typeof value !== 'string') {
    problem(problems, path, value === undefined || value === null ? 'required' : 'type');
    return null;
  }
  const split = value.indexOf(':');
  const kind = MENU_PAGE_KINDS.find((entry) => entry === value.slice(0, split));
  const key = value.slice(split + 1);
  if (kind === undefined) {
    problem(problems, path, 'enum');
    return null;
  }
  const target = { kind, key };
  if (hasRecord(target)) {
    return uuid(problems, path, key) === null ? null : target;
  }
  if (kind === 'group' ? GROUPS.has(key) : FIXED.has(value)) return target;
  problem(problems, path, 'enum');
  return null;
}

/** One change of a save: a choice, or null to follow the default menu again. */
export interface MenuPageChange {
  readonly target: MenuPageTarget;
  readonly choice: MenuPageChoice | null;
}

function parseChoice(
  problems: Problems,
  path: string,
  target: MenuPageTarget | null,
  value: unknown,
): MenuPageChoice | null {
  if (!isRecord(value)) {
    problem(problems, path, 'type');
    return null;
  }
  const before = problems.length;
  if (!closedObject(problems, path, value, ['menuId', 'includeSubcategories', 'includeProducts'])) {
    return null;
  }
  let menuId: string | null = null;
  if (value['menuId'] !== null) menuId = uuid(problems, at(path, 'menuId'), value['menuId']);
  const flag = (key: 'includeSubcategories' | 'includeProducts'): boolean => {
    const raw = value[key];
    if (raw === undefined) return false;
    if (typeof raw !== 'boolean') problem(problems, at(path, key), 'type');
    else if (raw && target !== null && target.kind !== 'category') {
      problem(problems, at(path, key), 'not-allowed');
    }
    return raw === true;
  };
  const includeSubcategories = flag('includeSubcategories');
  const includeProducts = flag('includeProducts');
  return problems.length > before ? null : { menuId, includeSubcategories, includeProducts };
}

/** The changes of one save: 1 to {@link MENU_PAGE_LIMITS.changes}, each target once. */
export function parseMenuPageChanges(
  problems: Problems,
  path: string,
  value: unknown,
): readonly MenuPageChange[] | null {
  const seen = new Set<string>();
  return list(problems, path, value, 1, MENU_PAGE_LIMITS.changes, (itemPath, entry) => {
    const before = problems.length;
    if (!closedObject(problems, itemPath, entry, ['target', 'choice'])) return null;
    const target = parseMenuPageRef(problems, at(itemPath, 'target'), entry['target']);
    if (entry['choice'] === undefined) problem(problems, at(itemPath, 'choice'), 'required');
    const choice =
      entry['choice'] === undefined || entry['choice'] === null
        ? null
        : parseChoice(problems, at(itemPath, 'choice'), target, entry['choice']);
    if (target !== null && seen.has(menuPageRef(target))) {
      problem(problems, at(itemPath, 'target'), 'duplicate');
    }
    if (problems.length > before || target === null) return null;
    seen.add(menuPageRef(target));
    return { target, choice };
  });
}

/** The settings version an archive was confirmed from (1 before the first change). */
export const settingsVersionOf = (problems: Problems, value: unknown): number | null =>
  wholeNumber(problems, 'settingsVersion', value, 1, Number.MAX_SAFE_INTEGER);

// ---- the precedence rule --------------------------------------------------------------------

/** A page of the buyer site, once its address is resolved to what it shows. */
export type MenuPage =
  | { readonly kind: 'site-page' | 'info-page'; readonly key: string }
  | { readonly kind: 'landing-page' | 'seller' | 'brand'; readonly id: string }
  /** `categoryIds`: the category itself, then its parents, nearest first. */
  | { readonly kind: 'category'; readonly categoryIds: readonly string[] }
  /** `categoryIds`: the product's own category, then its parents, nearest first. */
  | { readonly kind: 'product'; readonly categoryIds: readonly string[] }
  | { readonly kind: 'checkout' }
  /** Any other address, an unpublished or unknown record included: the default menu. */
  | { readonly kind: 'other' };

interface Candidate {
  readonly target: MenuPageTarget;
  /** Whether a choice on this target reaches the page. */
  readonly covers: (choice: MenuPageChoice) => boolean;
}

const always = () => true;
const one = (kind: MenuPageKind, key: string): Candidate => ({
  target: { kind, key },
  covers: always,
});
const group = (key: MenuPageGroup): Candidate => one('group', key);

/** Everything that may decide a page's menu, the strongest first (design section 9). */
function candidates(page: MenuPage): readonly Candidate[] {
  switch (page.kind) {
    case 'site-page':
      return [one('site-page', page.key)];
    case 'info-page': {
      const own = one('info-page', page.key);
      const path = assignablePage(own.target)?.path ?? '';
      return path === '/help' || path.startsWith('/help/') ? [own, group('all-help-pages')] : [own];
    }
    case 'landing-page':
      return [one('landing-page', page.id), group('all-landing-pages')];
    case 'seller':
      return [one('seller', page.id), group('all-sellers')];
    case 'brand':
      return [one('brand', page.id), group('all-brands')];
    case 'category':
      return page.categoryIds.map((key, depth) => ({
        target: { kind: 'category', key },
        covers: (choice) => depth === 0 || choice.includeSubcategories,
      }));
    case 'product':
      return [
        ...page.categoryIds.map((key, depth): Candidate => ({
          target: { kind: 'category', key },
          covers: (choice) =>
            choice.includeProducts && (depth === 0 || choice.includeSubcategories),
        })),
        group('all-products'),
      ];
    case 'checkout':
    case 'other':
      return [];
  }
}

/** The targets whose choices decide this page: all a read has to load, a handful of rows. */
export const menuPageTargets = (page: MenuPage): readonly MenuPageTarget[] =>
  candidates(page).map((candidate) => candidate.target);

/**
 * The menu a page shows, or null for none: the page's own choice; else the nearest category above
 * that covers it; else the group of its kind; else the default menu. Checkout never has one, so
 * nothing leads a buyer out of it. `assignments` may hold more than the page needs.
 */
export function menuOfPage(
  page: MenuPage,
  defaultMenuId: string | null,
  assignments: readonly MenuPageAssignment[],
): string | null {
  if (page.kind === 'checkout') return null;
  const byRef = new Map(assignments.map((entry) => [menuPageRef(entry.target), entry]));
  for (const { target, covers } of candidates(page)) {
    const choice = byRef.get(menuPageRef(target));
    if (choice !== undefined && covers(choice)) return choice.menuId;
  }
  return defaultMenuId;
}
