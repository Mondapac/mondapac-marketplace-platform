import { getTranslations } from 'next-intl/server';
import { LibraryRoute } from '../../../../src/memberships/builder/builder-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('memberships.builder');
  return { title: t('library') };
}

/** Memberships › Library: the conditions and benefits a plan can be made of. */
export default function PlanLibraryPage() {
  return LibraryRoute();
}
