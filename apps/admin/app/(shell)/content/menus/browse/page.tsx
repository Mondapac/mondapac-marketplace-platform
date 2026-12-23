import { getTranslations } from 'next-intl/server';
import { SiteMenusRoute } from '../../../../../src/content/site-menus/site-menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('site-menus.browse.title') };
}

/** CMS › Menus › Browse menu: its shortcuts and categories, draft, versions and preview. */
export default function BrowseMenuPage() {
  return SiteMenusRoute({ menu: 'browse' });
}
