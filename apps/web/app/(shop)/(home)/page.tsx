import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { InviteInvalidNote } from '../../../src/invite/invite-ui.tsx';
import { HomeSections } from '../../../src/home/home-sections.tsx';
import { JsonLd } from '../../../src/seo/json-ld.tsx';
import { pageMetadata, requestOrigin, seoDescription } from '../../../src/seo/metadata.ts';
import { businessOf, verificationOf } from '../../../src/seo/home-seo.ts';
import { loadSiteSeo } from '../../../src/seo/seo-settings.ts';
import { homeStructuredData } from '../../../src/seo/structured-data.ts';
import { loadHomeContent, loadStorefrontContent } from '../../../src/storefront/source.ts';
import { loadSystemPageSeo } from '../../../src/storefront/system-page-seo.ts';

export async function generateMetadata(): Promise<Metadata> {
  const [fallback, own, site] = await Promise.all([
    seoDescription('home'),
    loadSystemPageSeo('home'),
    loadSiteSeo(),
  ]);
  const metadata = await pageMetadata({
    // What the admin wrote in the page editor wins over the page type's template and the code text.
    description: own.description ?? fallback,
    ...(own.title === undefined ? {} : { absoluteTitle: own.title }),
    template: {
      type: 'home',
      values: {},
      title: own.title === undefined,
      description: own.description === undefined,
    },
    path: '/',
  });
  return { ...metadata, ...verificationOf(site) };
}

export default async function HomePage({
  searchParams,
}: {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const invalidInvite = (await searchParams)?.['invite'] === 'invalid';
  const [content, origin, store, site, shell] = await Promise.all([
    loadHomeContent(),
    requestOrigin(),
    getTranslations('store'),
    loadSiteSeo(),
    loadStorefrontContent(),
  ]);
  const name = site.siteName ?? store('title');
  return (
    <>
      <JsonLd
        data={
          origin === undefined ? null : homeStructuredData(name, origin, businessOf(site, shell))
        }
      />
      {invalidInvite ? <InviteInvalidNote /> : null}
      <HomeSections
        sections={content.sections}
        categories={content.categories}
        sellers={content.sellers}
        layout={content.layout}
      />
    </>
  );
}
