import { LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CampaignsView } from '../../../src/marketing/campaigns-view.tsx';
import {
  CALENDAR_HREF,
  CAMPAIGNS_MANAGE,
  CAMPAIGNS_VIEW,
  CAMPAIGN_OPTIONS_PATH,
  NEW_CAMPAIGN_HREF,
  type CampaignOptions,
} from '../../../src/marketing/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('list.title') };
}

/** Marketing › Campaigns: the Market's campaigns, with the way to the calendar and the form. */
export default async function CampaignsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  const title = t('campaigns.list.title');
  const manager = permissionKeys.includes(CAMPAIGNS_MANAGE);
  const shell = (content: React.ReactNode, actions?: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="campaigns" title={title}>
      <PageHeader title={title} className="mb-4" actions={actions} />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('campaigns.list.no-access')}</p>;
  if (!permissionKeys.includes(CAMPAIGNS_VIEW)) return shell(denied);
  const [mode, options] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    // The occasions of the filter, the hidden ones older campaigns have with them.
    serverGet<CampaignOptions>(CAMPAIGN_OPTIONS_PATH),
  ]);
  if (options.kind === 'signed-out') redirect('/session-ended');
  return shell(
    <CampaignsView
      manager={manager}
      occasions={
        options.kind === 'ok' ? [...options.body.occasions, ...options.body.earlierOccasions] : []
      }
      csrfToken={csrfToken}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
      zone={localZone(timezone, marketTimezone)}
    />,
    <>
      <LinkButton variant="secondary" href={CALENDAR_HREF}>
        {t('campaigns.calendar.link')}
      </LinkButton>
      {manager ? <LinkButton href={NEW_CAMPAIGN_HREF}>{t('campaigns.new')}</LinkButton> : null}
    </>,
  );
}
