import { getTranslations } from 'next-intl/server';
import { SlidersRoute } from '../../../../src/content/sliders/sliders-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('sliders.title') };
}

/** CMS, Sliders: the sliders an admin places on pages of the buyer site. */
export default function SlidersPage() {
  return SlidersRoute({});
}
