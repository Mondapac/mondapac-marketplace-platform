import 'server-only';
import { apiGet } from './api.ts';
import { isObject, textOf } from './home-source.ts';
import { keepInfoAnswer, type InfoReader } from './info-page-source.ts';

// The search title and description an admin wrote for a system page in the page editor (Content ›
// Pages, the page's SEO fields). They are saved with the page and read from the same public route
// as its layout (`GET storefront/pages/<key>`, `page.seo`). The home page, Offers and Sellers
// keep fixed texts of their own when nothing is written; a written text wins. The read goes
// through the short page-read cache, so a page that also shows its content costs one API read.

export type SystemSeoKey = 'home' | 'offers' | 'sellers';

export interface SystemPageSeo {
  readonly title?: string;
  readonly description?: string;
}

/** The title (70) and description (160) of an API answer; nothing for one that is not a page. */
export function systemPageSeoOf(body: unknown): SystemPageSeo {
  if (!isObject(body) || body.kind !== 'page' || !isObject(body.page)) return {};
  const seo = body.page.seo;
  if (!isObject(seo)) return {};
  const title = textOf(seo.title, 70)?.trim();
  const description = textOf(seo.description, 160)?.trim();
  return {
    ...(title === undefined ? {} : { title }),
    ...(description === undefined ? {} : { description }),
  };
}

/** Never throws and never waits for more than the API read: a failed read is "nothing written". */
export async function loadSystemPageSeo(
  key: SystemSeoKey,
  read: InfoReader = apiGet,
): Promise<SystemPageSeo> {
  try {
    const answer = await read(`storefront/pages/${key}`, { share: keepInfoAnswer });
    return answer.kind === 'ok' ? systemPageSeoOf(answer.body) : {};
  } catch {
    return {};
  }
}
