import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { BrowseCrumb } from '../catalog/browse-crumb.tsx';
import { pageMetadata, seoDescription } from '../seo/metadata.ts';
import { COMING_SOON, type ComingSoonPage } from './coming-soon-pages.ts';

export { COMING_SOON, type ComingSoonPage };

export async function comingSoonMetadata(page: ComingSoonPage): Promise<Metadata> {
  const t = await getTranslations('coming-soon');
  const name = t(`pages.${page}`);
  const path = Object.entries(COMING_SOON).find(([, key]) => key === page)![0];
  return pageMetadata({
    name,
    description: await seoDescription('coming-soon', { name }),
    path,
    noindex: true,
  });
}

export async function ComingSoon({ page }: { readonly page: ComingSoonPage }) {
  const t = await getTranslations('coming-soon');
  return (
    <div className="state">
      <h1>{t(`pages.${page}`)}</h1>
      <p>{t('message')}</p>
      <div className="actions">
        <Link className="btn" href="/">
          {t('home')}
        </Link>
        {page === 'browse' ? null : <BrowseCrumb className="btn ghost" label={t('browse')} />}
      </div>
    </div>
  );
}
