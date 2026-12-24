import 'server-only';
import en from '../../messages/en.json';
import { ICON_PATHS, type IconName } from '../icons/icon-paths.tsx';
import { COMING_SOON } from '../shell/coming-soon-pages.ts';
import { isObject, safeHref, textOf } from './checks.ts';
import { categoryOf, type TreeRow } from './category-tree.ts';
import type { LeftMenuLink } from './left-menu.ts';
import type { Category } from './types.ts';

// The left menu and the Browse menu (`GET storefront/menus?language=`, storefront module, Menus
// PR 2.2): what an admin published of each, or the default menus. Every link comes with its ready
// address and only while it is live (the API leaves the others out). A Browse category is named by
// id, so each id must be in the live tree; one that is not (gone since the read) is dropped. An
// empty or automatic category list is the live tree's top level, which the shell draws itself.

/** Most chosen categories read (the menu allows 30). */
export const MAX_BROWSE_CATEGORIES = 200;

/** A label as the API answers it: the admin's (at most 40) or its translation (at most twice that). */
const LABEL_MAX = 80;

/**
 * The Browse drawer's chosen categories of a menus answer, in the admin's order, each with its
 * subcategories; empty for the top level. Null when the answer is not a menus answer.
 */
export function browseCategoriesOf(body: unknown, rows: readonly TreeRow[]): Category[] | null {
  if (!isObject(body) || !isObject(body.browse) || !isObject(body.browse.categories)) return null;
  const { automatic, items } = body.browse.categories;
  if (automatic === true || !Array.isArray(items)) return [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const out: Category[] = [];
  for (const item of items.slice(0, MAX_BROWSE_CATEGORIES) as unknown[]) {
    if (!isObject(item) || typeof item.categoryId !== 'string') continue;
    const node = byId.get(item.categoryId);
    if (node === undefined || seen.has(node.id)) continue;
    seen.add(node.id);
    out.push(categoryOf(rows, node, textOf(item.label, LABEL_MAX)?.trim()));
  }
  return out;
}

/** Most links the left menu draws (the template allows 12). */
export const MAX_LEFT_MENU_LINKS = 12;

interface PageName {
  readonly message: string;
  readonly english: string;
}

/**
 * The pages whose name the site has in every language: address -> the message that names it. The
 * English text is the "own English name" an admin's label is compared with.
 */
const PAGE_NAMES: ReadonlyMap<string, PageName> = new Map<string, PageName>([
  ...Object.entries(COMING_SOON).map(
    ([path, page]) =>
      [
        path,
        { message: `coming-soon.pages.${page}`, english: en['coming-soon'].pages[page] },
      ] as const,
  ),
  ['/brands', { message: 'brands.title', english: en.brands.title }] as const,
  ['/blog', { message: 'blog.title', english: en.blog.title }] as const,
  ['/club', { message: 'plans.pages.club', english: en.plans.pages.club }] as const,
  [
    '/sell/plans',
    { message: 'plans.pages.sell-plans', english: en.plans.pages['sell-plans'] },
  ] as const,
  ...(
    [
      ['/', 'home'],
      ['/offers', 'offers'],
      ['/express', 'express'],
      ['/sellers', 'sellers'],
      ['/recipes', 'recipes'],
      ['/gift-cards', 'gift-cards'],
      ['/sell', 'sell'],
    ] as const
  ).map(([path, key]) => [path, { message: `rail.${key}`, english: en.rail[key] }] as const),
]);

const iconOf = (value: unknown): IconName | null =>
  typeof value === 'string' && Object.hasOwn(ICON_PATHS, value) ? (value as IconName) : null;

/** The site's own name of each shortcut the drawer always had: an admin who keeps it keeps its translation. */
const SHORTCUT_NAMES: ReadonlyMap<string, PageName> = new Map<string, PageName>(
  (
    [
      ['/offers', 'specials'],
      ['/best-sellers', 'best-sellers'],
      ['/new', 'new'],
      ['/certified', 'certified'],
    ] as const
  ).map(([path, key]) => [path, { message: `browse.${key}`, english: en.browse[key] }] as const),
);

/**
 * One link of a menus answer (a left menu link or a Browse shortcut), or null when it has no label or
 * no safe address. A site path or an https address only (the API sends no other; it is checked again
 * here). A page's name follows the buyer's language: the API answers its English name (`ownName`), or
 * an admin wrote exactly that name, or (`names`) the name the site has for that link.
 */
function linkOf(
  entry: unknown,
  fallbackId: string,
  names?: ReadonlyMap<string, PageName>,
): LeftMenuLink | null {
  if (!isObject(entry)) return null;
  const label = textOf(entry.label, LABEL_MAX)?.trim();
  const href = safeHref(entry.href);
  if (label === undefined || href === undefined) return null;
  const external = !href.startsWith('/');
  const page = external ? undefined : PAGE_NAMES.get(href);
  const own = external ? undefined : names?.get(href);
  const message =
    page !== undefined && (entry.ownName === true || page.english === label)
      ? page.message
      : own !== undefined && own.english === label
        ? own.message
        : undefined;
  return {
    id: typeof entry.id === 'string' ? entry.id : fallbackId,
    href,
    icon: iconOf(entry.icon),
    label,
    ...(message === undefined ? {} : { message }),
    ...(external
      ? { external: true as const }
      : entry.newTab === true
        ? { newTab: true as const }
        : {}),
  };
}

/**
 * The left menu's live links of a menus answer, in the admin's order; none when there are none (see
 * `linkOf`). The links below the admin's "Show more" line are marked `more`, counted among the links
 * kept, as the API counts the live ones: none is marked when none stays above it.
 */
export function leftMenuOf(body: unknown): LeftMenuLink[] {
  if (!isObject(body) || !isObject(body.left) || !Array.isArray(body.left.links)) return [];
  const after = body.left.showMoreAfter;
  const line =
    typeof after === 'number' && Number.isInteger(after) && after >= 1 ? after : Infinity;
  const links: { readonly link: LeftMenuLink; readonly below: boolean }[] = [];
  let at = 0;
  for (const entry of body.left.links as unknown[]) {
    if (links.length >= MAX_LEFT_MENU_LINKS) break;
    const index = at;
    at += 1;
    const link = linkOf(entry, `left-${links.length}`);
    if (link !== null) links.push({ link, below: index >= line });
  }
  // Nothing above the line: every link shows, with no button.
  const above = links.some(({ below }) => !below);
  return links.map(({ link, below }) => (below && above ? { ...link, more: true } : link));
}

/** Most shortcuts the drawer draws (the menu allows 8). */
export const MAX_BROWSE_SHORTCUTS = 8;

/**
 * The Browse drawer's live shortcuts of a menus answer, in the admin's order (see `linkOf`); empty
 * when the admin left none or none is live. Null when the answer is not a menus answer: the drawer
 * then keeps its usual shortcuts.
 */
export function browseShortcutsOf(body: unknown): LeftMenuLink[] | null {
  if (!isObject(body) || !isObject(body.browse) || !Array.isArray(body.browse.shortcuts))
    return null;
  const out: LeftMenuLink[] = [];
  for (const entry of body.browse.shortcuts as unknown[]) {
    if (out.length >= MAX_BROWSE_SHORTCUTS) break;
    const link = linkOf(entry, `shortcut-${out.length}`, SHORTCUT_NAMES);
    if (link !== null) out.push(link);
  }
  return out;
}
