import { getTranslations } from 'next-intl/server';
import { SliderScheduleRoute } from '../../../../../src/content/sliders/sliders-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('sliders.schedule.title') };
}

/** CMS, Sliders, Schedule: the published sliders over the next 30 days (slider PR 3.1). */
export default function SliderSchedulePage() {
  return SliderScheduleRoute();
}
