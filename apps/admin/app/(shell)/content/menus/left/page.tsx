import { getTranslations } from 'next-intl/server';
import { SiteMenusRoute } from '../../../../../src/content/site-menus/site-menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('site-menus.left.title') };
}

/** CMS › Menus › Left menu: its draft, versions and preview. */
export default function LeftMenuPage() {
  return SiteMenusRoute({ menu: 'left' });
}
