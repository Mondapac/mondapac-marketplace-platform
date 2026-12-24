// The campaign link a buyer came by (`/go/<slug>`, marketing plan PR 4.3). It is remembered for
// seven days, to tell which place brought an order, and only for a buyer who agreed to it in the
// cookie bar (owner decision 24 Dec 2026: a switch of its own). Before the choice it is only in the
// address of the page and in the page's memory, never stored.

export const CAMPAIGN_COOKIE = 'sf-campaign';
export const CAMPAIGN_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

/** The query parameter that carries a link to a page whose buyer has not chosen yet. */
export const PENDING_LINK_PARAM = 'cl';

const SLUG = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/u;
const REMEMBERED = /^[a-z0-9-]{3,40}\.\d{10}$/u;

export const isLinkSlug = (value: unknown): value is string =>
  typeof value === 'string' && SLUG.test(value);

/** `<slug>.<unix seconds>`: the cookie, and the header checkout reads. */
export const rememberedLink = (slug: string, nowMilliseconds: number): string =>
  `${slug}.${Math.floor(nowMilliseconds / 1000)}`;

/** The value of the cookie when it is one of ours; the API checks the link and the time itself. */
export const rememberedLinkOf = (value: string | null | undefined): string | null =>
  typeof value === 'string' && REMEMBERED.test(value) ? value : null;

export const CAMPAIGN_COOKIE_OPTIONS = {
  path: '/',
  sameSite: 'lax',
  secure: true,
  httpOnly: true,
} as const;

// The link of a page whose buyer has not chosen yet. A module variable of the browser: a reload
// forgets it, which is the point.
let pending: string | null = null;

/**
 * Takes the link out of the address (so it is not shared, bookmarked or reported with it) into the
 * page's memory. An effect: the answer undoes what still waits. The link is read at once; the
 * address changes a moment later and without Next.js's own history state, because only then does the
 * router learn of it: otherwise it puts the parameter back after the next server action.
 */
export function takePendingLink(): (() => void) | undefined {
  const slug = new URL(window.location.href).searchParams.get(PENDING_LINK_PARAM);
  if (slug === null) return undefined;
  if (isLinkSlug(slug)) pending = slug;
  const timer = setTimeout(() => {
    const url = new URL(window.location.href);
    url.searchParams.delete(PENDING_LINK_PARAM);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, 0);
  return () => clearTimeout(timer);
}

export const pendingLink = (): string | null => pending;
/** After the choice was saved, whatever it was. */
export const forgetPendingLink = (): void => {
  pending = null;
};
