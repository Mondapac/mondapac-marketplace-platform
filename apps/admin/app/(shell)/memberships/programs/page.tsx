import { getTranslations } from 'next-intl/server';
import { ProgramsRoute } from '../../../../src/memberships/builder/builder-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('memberships.builder');
  return { title: t('programs') };
}

/** Memberships › Programs: the buyer club, the seller plans and any other program. */
export default function ProgramsPage() {
  return ProgramsRoute();
}
