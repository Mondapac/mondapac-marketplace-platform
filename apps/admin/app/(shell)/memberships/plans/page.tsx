import { getTranslations } from 'next-intl/server';
import { PlansRoute } from '../../../../src/memberships/builder/builder-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('memberships.builder');
  return { title: t('plans') };
}

/** Memberships › Plans: every plan under its program. */
export default function PlansPage() {
  return PlansRoute();
}
