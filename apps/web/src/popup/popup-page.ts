// Which page of the buyer site the popup read is asked for (design promo-popup v2, section 6). The
// API knows five kinds of page: home, category, product, seller (a store) and landing (a CMS page).
// Every other page (cart, checkout, sign-in, account, legal, search, offers ...) has no kind, so it
// never gets a popup. The browser only knows the path; a slug is turned into an id on the server
// (./popup-source.ts).

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/iu;
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/u;

export type PopupPageOf =
  | { readonly kind: 'home' }
  | { readonly kind: 'product'; readonly id: string }
  | { readonly kind: 'category' | 'seller' | 'landing'; readonly slug: string };

/** The pages named by one slug, by their first path segment, and the longest slug each may have. */
const BY_SLUG = {
  // A category at any depth is named by its own slug (categories C6: one segment).
  c: { kind: 'category', max: 80 },
  s: { kind: 'seller', max: 50 },
  l: { kind: 'landing', max: 80 },
} as const;

/** The page a path is, or null when no popup may be shown on it. A query or hash is ignored. */
export function popupPageOf(pathname: string): PopupPageOf | null {
  const path = pathname.split(/[?#]/u)[0] ?? '';
  if (path === '/' || path === '') return { kind: 'home' };
  const parts = path.split('/').filter((part) => part !== '');
  const [root, segment, ...rest] = parts;
  if (segment === undefined) return null;
  let text: string;
  try {
    text = decodeURIComponent(segment);
  } catch {
    return null;
  }
  if (root === 'p' && rest.length === 0) {
    // `/p/<slug>-<id>`: the id is the trailing UUID.
    const match = new RegExp(`(${UUID.source})$`, 'iu').exec(text);
    return match === null ? null : { kind: 'product', id: match[1]!.toLowerCase() };
  }
  if ((root === 'c' || root === 's' || root === 'l') && rest.length === 0) {
    const { kind, max } = BY_SLUG[root];
    return SLUG.test(text) && text.length <= max ? { kind, slug: text } : null;
  }
  return null;
}
