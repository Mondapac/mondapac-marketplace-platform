import { getTranslations } from 'next-intl/server';
import { SlidersRoute } from '../../../../../src/content/sliders/sliders-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('sliders.title') };
}

/** One slider: its slides, display settings and versions. */
export default async function SliderPage({
  params,
}: {
  readonly params: Promise<{ readonly sliderId: string }>;
}) {
  return SlidersRoute({ sliderId: (await params).sliderId });
}
