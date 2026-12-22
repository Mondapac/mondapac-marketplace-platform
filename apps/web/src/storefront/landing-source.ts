import 'server-only';
import { apiGet, type ApiRead } from './api.ts';
import { getLocale } from 'next-intl/server';
import { isObject, loadLayoutContent, textOf, safeHref, type HomeContent } from './home-source.ts';
import {
  keepInfoAnswer,
  landingTextOf,
  type InfoFaq,
  type InfoSection,
} from './info-page-source.ts';

// A landing page, `/l/<slug>` (showcases phase 4). The Content editor builds and publishes it from
// a template (campaign landing, brand page, product spotlight, information page); the buyer site
// reads `GET storefront/landing/<slug>`: the live layout, or where an old or archived slug goes.
// The modules the home page draws (banner, shelves, showcases, seller tiles) are drawn the same
// way; the text modules (text, image and text, questions) follow them. A module the buyer site
// does not draw yet (brand header, product spotlight, info strip) is left out, never half drawn.

export type LandingRead =
  | {
      readonly kind: 'page';
      readonly title: string;
      readonly description?: string;
      readonly noindex: boolean;
      readonly content: HomeContent;
      readonly sections: readonly InfoSection[];
      readonly faq: InfoFaq | null;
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

export async function loadLanding(slug: string): Promise<LandingRead> {
  const path = landingPath(slug);
  if (path === null) return { kind: 'none' };
  const answer: ApiRead<unknown> = await apiGet<unknown>(path, { share: keepInfoAnswer });
  if (answer.kind === 'off') return { kind: 'none' };
  if (answer.kind === 'failed') {
    return answer.code === 'storefront.page-not-found' ? { kind: 'none' } : { kind: 'failed' };
  }
  const facts = landingFrom(answer.body);
  if ('kind' in facts) return facts;
  const [content] = await Promise.all([
    loadLayoutContent(
      answer,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      await getLocale(),
    ),
  ]);
  const text = landingTextOf(answer.body);
  return { kind: 'page', ...facts, content, ...text };
}
