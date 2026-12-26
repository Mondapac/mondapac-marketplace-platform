import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { instantToLocal } from '../../../../src/content/slides/zone-time.ts';
import { OccasionsPage } from '../../../../src/marketing/occasions-page.tsx';
import {
  CAMPAIGNS_MANAGE,
  CAMPAIGNS_VIEW,
  occasionsPath,
  planningYear,
  yearOf,
  type MarketOccasions,
} from '../../../../src/marketing/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('occasions.title') };
}

/** The occasions of the Market with their days in `?year=`, or in the year being planned. */
export default async function CampaignOccasionsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { year: asked } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, marketTimezone } = gate.session;
  const title = t('campaigns.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <PageHeader title={title} className="mb-4" />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('campaigns.list.no-access')}</p>;
  if (!permissionKeys.includes(CAMPAIGNS_VIEW)) return shell(denied);
  const today = instantToLocal(new Date().toISOString(), localZone(null, marketTimezone));
  const year = yearOf(asked) ?? planningYear(today);
  const read = await serverGet<MarketOccasions>(occasionsPath(year));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return shell(denied);
  if (read.kind === 'not-found' || read.kind === 'invalid') notFound();
  if (read.kind !== 'ok') {
    return shell(<LoadError message={t('campaigns.unavailable')} retryLabel={t('load.retry')} />);
  }
  return (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <OccasionsPage
        key={year}
        year={year}
        initial={read.body}
        manager={permissionKeys.includes(CAMPAIGNS_MANAGE)}
        csrfToken={csrfToken}
      />
    </AdminShell>
  );
}
