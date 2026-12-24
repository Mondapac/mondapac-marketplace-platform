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
 * Takes the link out of the address (so it is not shared or bookmarked with it) into the page's
 * memory. Browser only.
 */
export function takePendingLink(): void {
  const url = new URL(window.location.href);
  const slug = url.searchParams.get(PENDING_LINK_PARAM);
  if (slug === null) return;
  if (isLinkSlug(slug)) pending = slug;
  url.searchParams.delete(PENDING_LINK_PARAM);
  window.history.replaceState(window.history.state, '', url);
}

export const pendingLink = (): string | null => pending;
/** After the choice was saved, whatever it was. */
export const forgetPendingLink = (): void => {
  pending = null;
};
