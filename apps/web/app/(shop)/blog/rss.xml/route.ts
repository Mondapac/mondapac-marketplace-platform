import { getTranslations } from 'next-intl/server';
import { BlogReadFailed, feedCards, rssXml } from '../../../../src/blog/blog-feed.ts';
import { DEFAULT_LOCALE } from '../../../../src/i18n/locale.ts';
import { requestOrigin } from '../../../../src/seo/metadata.ts';
import { loadSiteSeo } from '../../../../src/seo/seo-settings.ts';
import { cached } from '../../../../src/seo/sitemap.ts';
import { apiGet } from '../../../../src/storefront/api.ts';
import { storefrontApiConfig } from '../../../../src/storefront/config.ts';

// The blog's RSS feed (blog upgrade PR 4.4): the newest live posts of the host's Market, in the
// default language. It exists on a listed host with the API on; it is for feed readers, so it
// asks search engines not to list the feed itself (the posts it links to are indexed on their own).
export const dynamic = 'force-dynamic';

const PLAIN = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' };

export async function GET(): Promise<Response> {
  const origin = await requestOrigin();
  if (origin === undefined || storefrontApiConfig() === null)
    return new Response('Not found', { status: 404, headers: PLAIN });
  try {
    // One build per Market origin for ten minutes: a reader polling the feed costs no API reads.
    const body = await cached(`${origin}|rss`, async () => {
      const [cards, site, store, blog] = await Promise.all([
        feedCards((path) => apiGet<unknown>(path)),
        loadSiteSeo(),
        getTranslations({ locale: DEFAULT_LOCALE, namespace: 'store' }),
        getTranslations({ locale: DEFAULT_LOCALE, namespace: 'blog' }),
      ]);
      const name = site.siteName ?? store('title');
      return rssXml(
        {
          origin,
          title: blog('feed-title', { store: name }),
          description: blog('intro'),
          language: DEFAULT_LOCALE,
        },
        cards,
      );
    });
    return new Response(body, {
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': 'public, max-age=300',
        'X-Robots-Tag': 'noindex',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    if (!(error instanceof BlogReadFailed)) throw error;
    return new Response('Unavailable', {
      status: 503,
      headers: { ...PLAIN, 'Retry-After': '300' },
    });
  }
}
