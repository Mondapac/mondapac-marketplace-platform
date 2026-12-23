import type { IconName } from '../icons/icon-paths.tsx';

/** One link of the left menu, as the server hands it to the browser. */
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
