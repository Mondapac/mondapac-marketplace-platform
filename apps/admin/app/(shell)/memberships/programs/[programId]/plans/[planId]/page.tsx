import { getTranslations } from 'next-intl/server';
import { ProgramRoute } from '../../../../../../../src/memberships/builder/builder-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('memberships.builder');
  return { title: t('plans') };
}

/** One plan of a program: its draft, tab by tab. */
export default async function PlanPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly programId: string; readonly planId: string }>;
  readonly searchParams: Promise<{ readonly tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  return ProgramRoute({ ...(await params), tab: typeof tab === 'string' ? tab : null });
}
