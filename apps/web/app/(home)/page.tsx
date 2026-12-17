import { getTranslations } from 'next-intl/server';
import { InviteInvalidNote } from '../../src/invite/invite-ui.tsx';
import { HomeSections } from '../../src/home/home-sections.tsx';
import { JsonLd } from '../../src/seo/json-ld.tsx';
import { pageMetadata, requestOrigin, seoDescription } from '../../src/seo/metadata.ts';
import { homeStructuredData } from '../../src/seo/structured-data.ts';
import { loadHomeContent } from '../../src/storefront/source.ts';
import { loadSystemPageSeo } from '../../src/storefront/system-page-seo.ts';

export async function generateMetadata() {
  const [fallback, own] = await Promise.all([seoDescription('home'), loadSystemPageSeo('home')]);
  return pageMetadata({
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
}

export default async function HomePage({
  searchParams,
}: {
  readonly searchParams?: Promise<Record<string, string | string[] | undefined>>;
} = {}) {
  const invalidInvite = (await searchParams)?.['invite'] === 'invalid';
  const [content, origin, store] = await Promise.all([
    loadHomeContent(),
    requestOrigin(),
    getTranslations('store'),
  ]);
  return (
    <>
      <JsonLd data={origin === undefined ? null : homeStructuredData(store('title'), origin)} />
      {invalidInvite ? <InviteInvalidNote /> : null}
      <HomeSections
        sections={content.sections}
        categories={content.categories}
        sellers={content.sellers}
      />
    </>
  );
}
