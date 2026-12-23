import { getTranslations } from 'next-intl/server';
import { SiteMenusRoute } from '../../../../src/content/site-menus/site-menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('site-menus.title') };
}

/** CMS › Menus: the buyer site's left menu and Browse menu. */
export default function SiteMenusPage() {
  return SiteMenusRoute({});
}
