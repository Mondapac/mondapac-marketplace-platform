import 'server-only';
import en from '../../messages/en.json';
import { ICON_PATHS, type IconName } from '../icons/icon-paths.tsx';
import { COMING_SOON } from '../shell/coming-soon-pages.ts';
import { isObject, safeHref, textOf } from './checks.ts';
import { categoryOf, type TreeRow } from './category-tree.ts';
import type { LeftMenuLink } from './left-menu.ts';
import type { Category } from './types.ts';

// The approved navigation (`GET storefront/navigation`, storefront module): the page of template
// system.navigation, slots `rail` (nav-link), `drawer-popular` and `drawer-categories`
// (nav-category: `{ categoryId, label? }`). It is empty until a platform admin approves one.
// A rail entry comes with its ready address and only while it is live (the API leaves the others
// out). A drawer category is named by id, so each id must be in the live tree; one that is not
// (removed since the approval) is dropped.

export interface Navigation {
  /** The Browse drawer's category list, in the admin's order. */
  readonly categories: readonly Category[];
  /** The names of the drawer's popular entries, which the search panel offers as search words. */
  readonly popular: readonly string[];
}

/** Most entries read from one slot (the template allows 30 at most). */
export const MAX_SLOT_ENTRIES = 200;

/** The category entries of one slot of a published page, in order. */
function entriesOf(page: Record<string, unknown>, key: string) {
  const entries: { readonly id: string; readonly label?: string }[] = [];
  if (!Array.isArray(page.slots)) return entries;
  for (const slot of page.slots as unknown[]) {
    if (!isObject(slot) || slot.key !== key || !Array.isArray(slot.modules)) continue;
    for (const entry of slot.modules as unknown[]) {
      if (entries.length >= MAX_SLOT_ENTRIES) break;
      if (!isObject(entry) || entry.module !== 'nav-category' || !isObject(entry.config)) continue;
      const { categoryId } = entry.config;
      if (typeof categoryId !== 'string') continue;
      const label = textOf(entry.config.label, 40);
      entries.push({ id: categoryId, ...(label === undefined ? {} : { label }) });
    }
  }
  return entries;
}

/** The drawer lists of a navigation answer, or null when the answer is not a page. */
export function navigationOf(body: unknown, rows: readonly TreeRow[]): Navigation | null {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const known = (entries: ReturnType<typeof entriesOf>) => {
    const seen = new Set<string>();
    return entries.flatMap((entry) => {
      const node = byId.get(entry.id);
      if (node === undefined || seen.has(node.id)) return [];
      seen.add(node.id);
      return [{ node, label: entry.label }];
    });
  };
  return {
    categories: known(entriesOf(body.page, 'drawer-categories')).map(({ node, label }) =>
      categoryOf(rows, node, label),
    ),
    popular: [
      ...new Set(known(entriesOf(body.page, 'drawer-popular')).map((e) => e.label ?? e.node.name)),
    ],
  };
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

/** The left menu's live links of a navigation answer, in the admin's order; none when there are none. */
export function leftMenuOf(body: unknown): LeftMenuLink[] {
  if (!isObject(body) || !isObject(body.page) || !Array.isArray(body.page.slots)) return [];
  const links: LeftMenuLink[] = [];
  for (const slot of body.page.slots as unknown[]) {
    if (!isObject(slot) || slot.key !== 'rail' || !Array.isArray(slot.modules)) continue;
    for (const entry of slot.modules as unknown[]) {
      if (links.length >= MAX_LEFT_MENU_LINKS) return links;
      if (!isObject(entry) || entry.module !== 'nav-link' || !isObject(entry.config)) continue;
      const label = textOf(entry.config.label, 40)?.trim();
      const href = safeHref(entry.config.href);
      // Site paths only: this menu has no outside links yet.
      if (label === undefined || href === undefined || !href.startsWith('/')) continue;
      const name = PAGE_NAMES.get(href);
      links.push({
        id: typeof entry.id === 'string' ? entry.id : `rail-${links.length}`,
        href,
        icon: iconOf(entry.config.icon),
        label,
        ...(name !== undefined && name.english === label ? { message: name.message } : {}),
      });
    }
  }
  return links;
}
