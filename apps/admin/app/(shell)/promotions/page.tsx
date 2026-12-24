import { Banner, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PROMOTIONS_SETTINGS_VIEW, SELLERS_VIEW } from '../../../src/promotions-settings/types.ts';
import { VIEW_PERMISSION } from '../../../src/catalog/types.ts';
import { NewPromotion } from '../../../src/promotions/form/new-promotion.tsx';
import { PromotionsView } from '../../../src/promotions/promotions-view.tsx';
import {
  PROMOTIONS_LIST_PATH,
  PROMOTIONS_MANAGE,
  PROMOTIONS_SETTINGS_HREF,
  PROMOTIONS_VIEW,
} from '../../../src/promotions/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('promotions');
  return { title: t('list.title') };
}

/** Marketing › Promotions: the Market's promotions, the sellers' own included. */
export default async function PromotionsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  const title = t('promotions.list.title');
  const shell = (content: React.ReactNode, actions?: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="promotions" title={title}>
      <PageHeader title={title} className="mb-4" actions={actions} />
      {content}
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('promotions.list.no-access')}</p>;
  if (!permissionKeys.includes(PROMOTIONS_VIEW)) return shell(denied);
  // One row is enough to learn whether promotions are on: the routes do not exist while they are off.
  const [mode, probe] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<unknown>(`${PROMOTIONS_LIST_PATH}?pageSize=1`),
  ]);
  if (probe.kind === 'signed-out') redirect('/session-ended');
  if (probe.kind === 'forbidden') return shell(denied);
  if (probe.kind === 'not-found') {
    return shell(
      <Banner tone="info" title={t('promotions.off.title', { market: panelConfig().marketName })}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('promotions.off.body')}</span>
          {permissionKeys.includes(PROMOTIONS_SETTINGS_VIEW) ? (
            <LinkButton variant="secondary" href={PROMOTIONS_SETTINGS_HREF}>
              {t('promotions.off.action')}
            </LinkButton>
          ) : null}
        </div>
      </Banner>,
    );
  }
  if (probe.kind !== 'ok') {
    return shell(<LoadError message={t('promotions.unavailable')} retryLabel={t('load.retry')} />);
  }
  return shell(
    <PromotionsView
      manager={permissionKeys.includes(PROMOTIONS_MANAGE)}
      canOpenSellers={permissionKeys.includes(SELLERS_VIEW)}
      canOpenProducts={permissionKeys.includes(VIEW_PERMISSION)}
      csrfToken={csrfToken}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
      zone={localZone(timezone, marketTimezone)}
    />,
    permissionKeys.includes(PROMOTIONS_MANAGE) ? <NewPromotion /> : null,
  );
}
