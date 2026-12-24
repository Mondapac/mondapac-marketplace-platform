import { getTranslations } from 'next-intl/server';
import { ProgramRoute } from '../../../../../src/memberships/builder/builder-route.tsx';

export async function generateMetadata() {
  const t = await getTranslations('memberships.builder');
  return { title: t('programs') };
}

/** One program: its levels and what is sold for them, on one page. */
export default async function ProgramPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly programId: string }>;
  readonly searchParams: Promise<{ readonly tab?: string | string[] }>;
}) {
  const { tab } = await searchParams;
  return ProgramRoute({ ...(await params), tab: typeof tab === 'string' ? tab : null });
}
