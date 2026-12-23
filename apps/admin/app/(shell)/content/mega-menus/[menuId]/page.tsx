import { getTranslations } from 'next-intl/server';
import { MenusRoute } from '../../../../../src/content/mega-menus/menus-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('mega-menus.title') };
}

/** One mega menu: its draft, versions and preview. */
export default async function MegaMenuPage({
  params,
}: {
  readonly params: Promise<{ readonly menuId: string }>;
}) {
  return MenusRoute({ menuId: (await params).menuId });
}
