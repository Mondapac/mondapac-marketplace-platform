import { getLocale, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { InfoFailed, InfoPage } from '../../../src/info/info-page.tsx';
import { pageMetadata, seoDescription } from '../../../src/seo/metadata.ts';
import { POLICY_SECTIONS } from '../../../src/reviews/policy-sections.ts';
import { loadInfoPage } from '../../../src/storefront/info-page-source.ts';

// How reviews work on the shop (the ACCC guide to online reviews asks a platform to publish its
// moderation policy). The page is an information page of Content › Pages (template `system.info`,
// key `review-policy`): once an admin publishes it, that text is shown, translated like the footer
// pages. Until then the route shows the text the owner approved on 7 Dec 2026, kept in the message
// catalogue, never "coming soon": the reviews on every product page link here.

export async function generateMetadata() {
  const [t, read] = await Promise.all([
    getTranslations('review-policy'),
    loadInfoPage('review-policy', await getLocale()),
  ]);
  const description =
    read.kind === 'page' && read.page.description !== undefined
      ? read.page.description
      : await seoDescription('review-policy');
  return pageMetadata({ name: t('title'), description, path: '/review-policy' });
}

export default async function ReviewPolicyPage() {
  const [t, read] = await Promise.all([
    getTranslations('review-policy'),
    loadInfoPage('review-policy', await getLocale()),
  ]);
  if (read.kind === 'page') {
    return InfoPage({ name: t('title'), content: read.page, legal: false, showHelp: true });
  }
  if (read.kind === 'failed') return InfoFailed({ name: t('title'), path: '/review-policy' });
  const links = {
    privacy: (chunks: ReactNode) => <Link href="/privacy">{chunks}</Link>,
    contact: (chunks: ReactNode) => <Link href="/help/contact">{chunks}</Link>,
  };
  return (
    <div className="state policy">
      <h1>{t('title')}</h1>
      <p dir="auto">{t('intro')}</p>
      {POLICY_SECTIONS.map(([key, blocks]) => (
        <section key={key} aria-labelledby={`policy-${key}`}>
          <h2 id={`policy-${key}`} dir="auto">
            {t(`${key}.title`)}
          </h2>
          {blocks.map((block, i) =>
            typeof block === 'string' ? (
              <p key={i} dir="auto">
                {t.rich(`${key}.${block}`, links)}
              </p>
            ) : (
              <ul key={i} dir="auto">
                {block.map((item) => (
                  <li key={item} dir="auto">
                    {t(`${key}.${item}`)}
                  </li>
                ))}
              </ul>
            ),
          )}
        </section>
      ))}
      <div className="actions">
        <Link className="btn ghost" href="/">
          {t('home')}
        </Link>
      </div>
    </div>
  );
}
