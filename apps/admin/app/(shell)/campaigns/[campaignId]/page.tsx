import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { readableContent } from '../../../../src/marketing/campaign-content.ts';
import { CampaignPage } from '../../../../src/marketing/campaign-page.tsx';
import { canReadResults } from '../../../../src/marketing/report-types.ts';
import {
  CAMPAIGNS_MANAGE,
  CAMPAIGNS_VIEW,
  campaignPath,
  isCampaignId,
  type CampaignDetail,
} from '../../../../src/marketing/types.ts';
import { SELLERS_VIEW } from '../../../../src/promotions-settings/types.ts';
import { PROMOTIONS_MANAGE } from '../../../../src/promotions/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('list.title') };
}

/** One campaign with its results, parts, budget and time. */
export default async function CampaignDetailPage({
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
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  const title = t('campaigns.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <PageHeader title={title} className="mb-4" />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('campaigns.list.no-access')}</p>;
  if (!permissionKeys.includes(CAMPAIGNS_VIEW)) return shell(denied);
  const read = await serverGet<CampaignDetail>(campaignPath(campaignId));
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return shell(denied);
  if (read.kind === 'not-found' || read.kind === 'invalid') notFound();
  if (read.kind !== 'ok') {
    return shell(<LoadError message={t('campaigns.unavailable')} retryLabel={t('load.retry')} />);
  }
  return (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <CampaignPage
        initial={read.body}
        gates={{
          manage: permissionKeys.includes(CAMPAIGNS_MANAGE),
          promotions: permissionKeys.includes(PROMOTIONS_MANAGE),
          zones: permissionKeys.includes(SELLERS_VIEW),
          results: canReadResults(permissionKeys),
          content: readableContent(permissionKeys),
        }}
        csrfToken={csrfToken}
        siteOrigin={panelConfig().storefrontOrigin ?? null}
        zone={localZone(timezone, marketTimezone)}
      />
    </AdminShell>
  );
}
