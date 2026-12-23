import { getTranslations } from 'next-intl/server';
import { MenusRoute } from '../../../../src/content/mega-menus/menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('mega-menus.title') };
}

/** CMS, Mega menus: the menus of the bar under the buyer site's header. */
export default function MegaMenusPage() {
  return MenusRoute({});
}
