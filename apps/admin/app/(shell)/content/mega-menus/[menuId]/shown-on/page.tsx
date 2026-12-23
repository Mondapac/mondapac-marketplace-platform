import { getTranslations } from 'next-intl/server';
import { MenusRoute } from '../../../../../../src/content/mega-menus/menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('mega-menus.title') };
}

/** The pages that show one mega menu instead of the default one. */
export default async function MegaMenuShownOnPage({
  params,
}: {
  readonly params: Promise<{ readonly menuId: string }>;
}) {
  return MenusRoute({ menuId: (await params).menuId, tab: 'shown-on' });
}
