import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { HomeSections } from '../home/home-sections.tsx';
import { SectionFailed } from '../home/section-failed.tsx';
import { pageMetadata } from '../seo/metadata.ts';
import { loadPlanPage, PLAN_PAGES, type PlanPageKey } from '../storefront/plan-page-source.ts';

// The plan pages: `/club` and `/sell/plans` draw the modules of their page in the page editor's
// order, the way a landing page does. Off or unpublished: 404.

export async function planMetadata(key: PlanPageKey): Promise<Metadata> {
  const read = await loadPlanPage(key);
  if (read.kind !== 'page') return {};
  const t = await getTranslations('plans');
  return pageMetadata({
    name: read.title === '' ? t(`pages.${key}`) : read.title,
    description: read.description ?? t(`descriptions.${key}`),
    path: PLAN_PAGES[key],
    noindex: read.noindex,
  });
}

export async function PlanRoute({ page: key }: { readonly page: PlanPageKey }) {
  const read = await loadPlanPage(key);
  if (read.kind === 'none') notFound();
  const t = await getTranslations('plans');
  if (read.kind === 'failed') {
    return (
      <>
        <h1>{t(`pages.${key}`)}</h1>
        <SectionFailed />
      </>
    );
  }
  const { content } = read;
  return (
    <HomeSections
      sections={content.sections}
      categories={content.categories}
      sellers={content.sellers}
      layout={content.layout}
      heading={read.title === '' ? t(`pages.${key}`) : read.title}
    />
  );
}
