import type { IconName } from '../icons/icon-paths.tsx';
import { COMING_SOON } from '../shell/coming-soon-pages.ts';

/** One link of the left menu or a Browse shortcut, as the server hands it to the browser. */
export interface LeftMenuLink {
  readonly id: string;
  readonly href: string;
  /** null keeps the place of the icon empty, so the labels stay in one line. */
  readonly icon: IconName | null;
  /** The admin's own words. */
  readonly label: string;
  /**
   * The message that names the page, when the label is that page's own English name: the page's
   * translation shows then, in every language.
   */
  readonly message?: string;
  /** An address outside the site (https only): opens in a new tab, with no opener or referrer. */
  readonly external?: true;
  /** A site page the admin asked to open in a new tab. */
  readonly newTab?: true;
  /** Below the admin's "Show more" line: behind the Show more button on a computer. */
  readonly more?: true;
}

/**
 * The left menu while no admin has approved one, its read failed or none of its links is live. It is
 * never empty. "Add the usual links" in the admin panel (apps/admin, left-menu-document.ts) adds
 * these four.
 */
export const DEFAULT_LEFT_MENU: readonly LeftMenuLink[] = [
  { id: 'home', href: '/', icon: 'home', label: 'Home', message: 'rail.home' },
  { id: 'offers', href: '/offers', icon: 'tag', label: 'Offers', message: 'rail.offers' },
  { id: 'sellers', href: '/sellers', icon: 'store', label: 'Sellers', message: 'rail.sellers' },
  { id: 'sell', href: '/sell', icon: 'store', label: 'Sell with us', message: 'rail.sell' },
];

/**
 * The Browse drawer's shortcuts while no Browse menu can be read: the four it always had, less those
 * whose page is not built yet. A published menu's shortcuts replace them, even an empty list.
 */
export const DEFAULT_BROWSE_SHORTCUTS: readonly LeftMenuLink[] = (
  [
    {
      id: 'offers',
      href: '/offers',
      icon: 'tag',
      label: 'Special prices',
      message: 'browse.specials',
    },
    {
      id: 'best-sellers',
      href: '/best-sellers',
      icon: 'bolt',
      label: 'Best sellers',
      message: 'browse.best-sellers',
    },
    { id: 'new', href: '/new', icon: 'leaf', label: 'New this week', message: 'browse.new' },
    {
      id: 'certified',
      href: '/certified',
      icon: 'store',
      label: 'Certified products',
      message: 'browse.certified',
    },
  ] as const satisfies readonly LeftMenuLink[]
).filter(({ href }) => !Object.hasOwn(COMING_SOON, href));

/** Where the phone and tablet bottom bar already goes: the drawer's own links do not repeat it. */
export const BOTTOM_BAR_PATHS: ReadonlySet<string> = new Set(['/', '/search', '/cart', '/account']);

/**
 * The left menu's links at the end of the phone and tablet Browse drawer ("More from Mondapac"): all
 * of them (Show more is for computers), less an address already above in the drawer or in the bottom
 * bar, and a repeat.
 */
export function phoneLinksOf(
  links: readonly LeftMenuLink[],
  above: Iterable<string>,
): LeftMenuLink[] {
  const seen = new Set<string>([...BOTTOM_BAR_PATHS, ...above]);
  const out: LeftMenuLink[] = [];
  for (const link of links) {
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    out.push(link);
  }
  return out;
}
