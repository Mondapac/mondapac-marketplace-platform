import 'server-only';
import { apiGet, READ_TIMEOUT_MS, type ApiRead, type ReadOptions } from './api.ts';
import { getLocale } from 'next-intl/server';
import { isObject, loadLayoutContent, textOf, safeHref, type HomeContent } from './home-source.ts';
import { UUID } from './category-tree.ts';
import { keepInfoAnswer } from './info-page-source.ts';
import { languageQuery } from './language-query.ts';

// A landing page, `/l/<slug>` (showcases phase 4). The Content editor builds and publishes it from
// a template (campaign landing, brand page, product spotlight, information page); the buyer site
// reads `GET storefront/landing/<slug>`: the live layout, or where an old or archived slug goes.
// Every module is drawn in the order of the layout, the way the home page draws them: banner,
// shelves (a linked shelf reads the page's linked category), showcases, seller tiles, benefits
// strip, brand header, text, image and text, and questions. A product spotlight is not drawn yet,
// so its template is not offered to new pages (see the shared module registry).

export type LandingRead =
  | {
      readonly kind: 'page';
      readonly title: string;
      readonly description?: string;
      readonly noindex: boolean;
      readonly content: HomeContent;
    }
  /** An old or archived slug: the site path it now lives at. */
  | { readonly kind: 'redirect'; readonly to: string }
  | { readonly kind: 'none' }
  | { readonly kind: 'failed' };

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

/** The path of the landing read, or null for a slug no page can have. */
export const landingPath = (slug: string): string | null =>
  SLUG.test(slug) && slug.length <= 80 ? `storefront/landing/${slug}` : null;

/** What a published landing answer says, without the layout reads. Never trusts the answer. */
export function landingFrom(
  body: unknown,
):
  | Extract<LandingRead, { kind: 'redirect' | 'none' }>
  | { readonly title: string; readonly description?: string; readonly noindex: boolean } {
  if (!isObject(body)) return { kind: 'none' };
  if (body.kind === 'redirect') {
    const to = safeHref(body.to);
    // Only a path of this site: a redirect never leaves it.
    return to !== undefined && to.startsWith('/') && !to.startsWith('//')
      ? { kind: 'redirect', to }
      : { kind: 'none' };
  }
  if (body.kind !== 'page' || !isObject(body.page)) return { kind: 'none' };
  const seo = isObject(body.page.seo) ? body.page.seo : {};
  const title = textOf(seo.title, 120) ?? textOf(body.page.title, 120) ?? '';
  const description = textOf(seo.description, 300);
  return {
    title,
    ...(description === undefined ? {} : { description }),
    noindex: seo.noindex === true,
  };
}

/** The landing read in one language, through the short page-read cache. */
const readLanding = (
  path: string,
  language: string,
  options: ReadOptions = {},
): Promise<ApiRead<unknown>> =>
  // Another language asks for the page's Reviewed texts and section titles (page editor PR 5.1).
  apiGet<unknown>(`${path}${languageQuery(language)}`, { ...options, share: keepInfoAnswer });

/** The id of the landing page buyers can open at this slug now; undefined when there is none. */
export async function loadLandingId(slug: string): Promise<string | undefined> {
  const path = landingPath(slug);
  if (path === null) return undefined;
  const answer = await readLanding(path, await getLocale(), { timeoutMs: READ_TIMEOUT_MS });
  if (answer.kind !== 'ok' || !isObject(answer.body) || answer.body.kind !== 'page') {
    return undefined;
  }
  const id = isObject(answer.body.page) ? answer.body.page.id : undefined;
  return typeof id === 'string' && UUID.test(id) ? id.toLowerCase() : undefined;
}

export async function loadLanding(slug: string): Promise<LandingRead> {
  const path = landingPath(slug);
  if (path === null) return { kind: 'none' };
  const language = await getLocale();
  const answer = await readLanding(path, language);
  if (answer.kind === 'off') return { kind: 'none' };
  if (answer.kind === 'failed') {
    return answer.code === 'storefront.page-not-found' ? { kind: 'none' } : { kind: 'failed' };
  }
  const facts = landingFrom(answer.body);
  if ('kind' in facts) return facts;
  const content = await loadLayoutContent(
    answer,
    undefined,
    undefined,
    undefined,
    undefined,
    language,
    true,
  );
  return { kind: 'page', ...facts, content };
}
