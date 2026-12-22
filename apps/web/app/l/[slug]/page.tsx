import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { HomeSections } from '../../../src/home/home-sections.tsx';
import { InfoBody } from '../../../src/info/info-page.tsx';
import { pageMetadata } from '../../../src/seo/metadata.ts';
import { loadLanding } from '../../../src/storefront/landing-source.ts';
import { SectionFailed } from '../../../src/home/section-failed.tsx';
import { getTranslations } from 'next-intl/server';

interface Props {
  readonly params: Promise<{ slug: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const landing = await loadLanding(slug);
  if (landing.kind !== 'page') return {};
  return pageMetadata({
    ...(landing.title === '' ? {} : { name: landing.title }),
    description: landing.description ?? landing.title,
    path: `/l/${slug}`,
    noindex: landing.noindex,
  });
}

/**
 * A landing page the Content editor published (`/l/<slug>`): its banner, shelves and showcases as
 * the home page draws them, then its text and questions. An old or archived slug goes to the
 * page's new address; an unknown or unpublished one is a 404 (it never tells which).
 */
export default async function LandingRoute({ params }: Props) {
  const { slug } = await params;
  const landing = await loadLanding(slug);
  // An old or archived slug moved for good: a permanent redirect, never back to the same page.
  if (landing.kind === 'redirect') {
    if (landing.to === `/l/${slug}`) notFound();
    permanentRedirect(landing.to);
  }
  if (landing.kind === 'none') notFound();
  if (landing.kind === 'failed') return <SectionFailed />;
  const [t, home] = await Promise.all([getTranslations('info-page'), getTranslations('home')]);
  return (
    <>
      <HomeSections
        sections={landing.content.sections}
        categories={landing.content.categories}
        sellers={landing.content.sellers}
        heading={landing.title === '' ? home('title') : landing.title}
      />
      <article className="state policy info-page">
        <InfoBody sections={landing.sections} faq={landing.faq} faqLabel={t('faq')} />
      </article>
    </>
  );
}
