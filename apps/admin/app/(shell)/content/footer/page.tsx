import { getTranslations } from 'next-intl/server';
import { FooterRoute } from '../../../../src/content/footer/footer-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('footer.page-title') };
}

/** CMS, Footer: the buyer site's footer (trust bar, about, link columns, bottom bar). */
export default function FooterPage() {
  return FooterRoute();
}
