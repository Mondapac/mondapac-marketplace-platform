import type { ApiRead } from './api.ts';
import { brandMoveOf, brandReadPath, isBrandSlug } from './brands.ts';
import { keepBrandAnswer, type KeepRule } from './page-read-cache.ts';

// The redirect of a merged brand's page (brands upgrade PR 2.4), answered by the proxy: the brand
// page has a `loading.tsx`, so by the time the page itself knows, a 200 has been sent. The target
// is always a checked slug written into `/brands/`, never a URL from the answer.

export interface BrandRedirect {
  /** A site path under `/brands/`, with the request's query kept. */
  readonly location: string;
  /** 307 while the merge can still be undone; 308, which browsers keep, only after that. */
  readonly status: 307 | 308;
}

/** One read of a brand; `keep` lets the page reuse the answer (./page-read-cache.ts). */
export type BrandRead = (path: string, keep: KeepRule) => Promise<ApiRead<unknown>>;

export const brandLocation = (slug: string, query: string): string =>
  `/brands/${encodeURIComponent(slug)}${query}`;

/**
 * The redirect a `/brands/<slug>` path needs, or null to let the page answer: a live brand, an
 * unknown one, or an API that did not answer.
 */
export async function brandRedirect(
  pathname: string,
  search: string,
  read: BrandRead,
): Promise<BrandRedirect | null> {
  // A slug is plain ASCII, so a percent-encoded segment is not one and is left to the page.
  const slug = /^\/brands\/([^/]+)$/u.exec(pathname)?.[1];
  if (!isBrandSlug(slug)) return null;
  const answer = await read(brandReadPath(slug), keepBrandAnswer);
  const move = answer.kind === 'ok' ? brandMoveOf(answer.body, slug) : null;
  if (move === null) return null;
  return { location: brandLocation(move.movedTo, search), status: move.permanent ? 308 : 307 };
}
