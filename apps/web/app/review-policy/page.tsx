import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { pageMetadata, seoDescription } from '../../src/seo/metadata.ts';

export async function generateMetadata() {
  const [t, description] = await Promise.all([
    getTranslations('review-policy'),
    seoDescription('review-policy'),
  ]);
  return pageMetadata({ name: t('title'), description, path: '/review-policy' });
}

const SECTIONS = ['who', 'honest', 'incentives', 'moderation', 'sellers', 'yours'] as const;

/**
 * How reviews work on the shop, in plain words (the ACCC guide to online reviews asks a platform
 * to publish its moderation policy). The words are in the message catalogue.
 */
export default async function ReviewPolicyPage() {
  const t = await getTranslations('review-policy');
  return (
    <div className="state policy">
      <h1>{t('title')}</h1>
      <p dir="auto">{t('intro')}</p>
      {SECTIONS.map((key) => (
        <section key={key} aria-labelledby={`policy-${key}`}>
          <h2 id={`policy-${key}`} dir="auto">
            {t(`${key}.title`)}
          </h2>
          <p dir="auto">{t(`${key}.body`)}</p>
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
