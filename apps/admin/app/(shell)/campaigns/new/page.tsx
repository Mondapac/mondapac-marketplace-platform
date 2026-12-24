import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CampaignFormPage } from '../../../../src/marketing/campaign-form-page.tsx';
import {
  duplicateCampaign,
  emptyCampaign,
  fromOccasion,
} from '../../../../src/marketing/campaign-form.ts';
import {
  CAMPAIGNS_MANAGE,
  CAMPAIGN_OPTIONS_PATH,
  calendarPath,
  campaignPath,
  isCampaignId,
  yearOf,
  type CampaignDetail,
  type CampaignOptions,
  type MarketingCalendar,
} from '../../../../src/marketing/types.ts';
import { SELLERS_VIEW } from '../../../../src/promotions-settings/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('form.title-new') };
}

/** A new campaign: empty, a copy (`?from=`), or from an occasion (`?occasion=&year=`). */
export default async function NewCampaignPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { from, occasion, year: yearText } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken } = gate.session;
  const title = t('campaigns.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <PageHeader title={title} className="mb-4" />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('campaigns.form.no-access')}</p>;
  if (!permissionKeys.includes(CAMPAIGNS_MANAGE)) return shell(denied);
  const source = typeof from === 'string' ? from : null;
  if (source !== null && !isCampaignId(source)) notFound();
  const year = yearOf(yearText);
  const [options, copied, calendar] = await Promise.all([
    serverGet<CampaignOptions>(CAMPAIGN_OPTIONS_PATH),
    source === null ? null : serverGet<CampaignDetail>(campaignPath(source)),
    source !== null || typeof occasion !== 'string' || year === null
      ? null
      : serverGet<MarketingCalendar>(calendarPath(year)),
  ]);
  for (const read of [options, copied, calendar]) {
    if (read === null || read.kind === 'ok') continue;
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'forbidden') return shell(denied);
    if (read.kind === 'not-found' || read.kind === 'invalid') notFound();
    return shell(<LoadError message={t('campaigns.unavailable')} retryLabel={t('load.retry')} />);
  }
  if (options.kind !== 'ok') notFound();
  const now = new Date().toISOString();
  const template =
    calendar?.kind === 'ok'
      ? calendar.body.occasions.find((one) => one.key === occasion && one.year === year)
      : undefined;
  const initial =
    copied?.kind === 'ok'
      ? duplicateCampaign(
          copied.body,
          options.body,
          now,
          t('campaigns.form.copy-name', { name: copied.body.name }),
        )
      : template !== undefined
        ? fromOccasion(options.body, template, now)
        : emptyCampaign(options.body, now);
  return (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <CampaignFormPage
        initial={initial}
        saved={null}
        options={options.body}
        canReadZones={permissionKeys.includes(SELLERS_VIEW)}
        csrfToken={csrfToken}
      />
    </AdminShell>
  );
}
