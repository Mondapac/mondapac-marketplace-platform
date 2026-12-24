import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CampaignFormPage } from '../../../../../src/marketing/campaign-form-page.tsx';
import { campaignFormOf } from '../../../../../src/marketing/campaign-form.ts';
import {
  CAMPAIGNS_MANAGE,
  CAMPAIGN_OPTIONS_PATH,
  campaignPath,
  isCampaignId,
  canEditCampaign,
  type CampaignDetail,
  type CampaignOptions,
} from '../../../../../src/marketing/types.ts';
import { SELLERS_VIEW } from '../../../../../src/promotions-settings/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('form.title-edit') };
}

/** Edits a campaign; its kind is fixed once it is scheduled and its start once it runs. */
export default async function EditCampaignPage({
  params,
}: {
  readonly params: Promise<{ readonly campaignId: string }>;
}) {
  const { campaignId } = await params;
  if (!isCampaignId(campaignId)) notFound();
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
  const [options, read] = await Promise.all([
    serverGet<CampaignOptions>(CAMPAIGN_OPTIONS_PATH),
    serverGet<CampaignDetail>(campaignPath(campaignId)),
  ]);
  for (const answer of [options, read]) {
    if (answer.kind === 'ok') continue;
    if (answer.kind === 'signed-out') redirect('/session-ended');
    if (answer.kind === 'forbidden') return shell(denied);
    if (answer.kind === 'not-found' || answer.kind === 'invalid') notFound();
    return shell(<LoadError message={t('campaigns.unavailable')} retryLabel={t('load.retry')} />);
  }
  if (options.kind !== 'ok' || read.kind !== 'ok') notFound();
  const saved = read.body;
  if (!canEditCampaign(saved.state)) {
    return shell(<p className="text-fg-muted">{t('campaigns.form.cannot-edit')}</p>);
  }
  return (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <CampaignFormPage
        // After a reload of the page's data the form starts again from the new version.
        key={saved.version}
        initial={campaignFormOf(saved, options.body)}
        saved={saved}
        options={options.body}
        canReadZones={permissionKeys.includes(SELLERS_VIEW)}
        csrfToken={csrfToken}
      />
    </AdminShell>
  );
}
