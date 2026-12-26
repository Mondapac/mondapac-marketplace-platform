import 'server-only';
import { Banner, LinkButton, LoadError, NoAccess, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { PROMOTIONS_MANAGE, PROMOTIONS_SETTINGS_VIEW } from '../promotions-settings/types.ts';
import { PROMOTIONS_SETTINGS_HREF } from '../promotions/types.ts';
import { panelHostFor } from '../server/bff.ts';
import { panelConfig } from '../server/config.ts';
import { serverGet } from '../server/server-fetch.ts';
import { requireSession } from '../server/session.ts';
import { SettingsShell } from '../server/settings-shell.tsx';
import { OwnAmountsList } from './own-amounts-list.tsx';
import { OWN_AMOUNTS_PATH, type OwnAmountAnswer, type OwnAmountKind } from './types.ts';

/**
 * The page of either list. The areas have a row of their own under Settings › Marketing; the
 * sellers are opened from Promotion rules and are shown below it.
 */
export async function OwnAmountsPage({ kind }: { readonly kind: OwnAmountKind }) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId } = gate.session;
  const title = t(`free-delivery-list.${kind}.title`);
  const shell = (body: ReactNode) => (
    <SettingsShell
      session={gate.session}
      linkId={kind === 'areas' ? 'free-delivery-areas' : 'promotions'}
      title={title}
      nested={kind === 'sellers'}
    >
      {body}
    </SettingsShell>
  );
  const noAccess = () =>
    shell(
      <NoAccess
        pageTitle={title}
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('free-delivery-list.page.permission'),
        })}
        backHref="/settings"
        backLabel={t('settings.sub.back')}
      />,
    );
  if (!permissionKeys.includes(PROMOTIONS_MANAGE)) return noAccess();
  const canOpenRules = permissionKeys.includes(PROMOTIONS_SETTINGS_VIEW);
  const [read, mode] = await Promise.all([
    // One row: only what stands over the list; the list reads its own pages.
    serverGet<OwnAmountAnswer>(`${OWN_AMOUNTS_PATH[kind]}?page=1&pageSize=1&paging=prev-next`),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
  ]);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return noAccess();
  const page = (body: ReactNode) =>
    shell(
      <>
        <PageHeader title={title} className="mb-4" />
        {body}
      </>,
    );
  // The routes do not exist while promotions are off.
  if (read.kind === 'not-found') {
    return page(
      <Banner tone="info" title={t('promotions.off.title', { market: panelConfig().marketName })}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('promotions.off.body')}</span>
          {canOpenRules ? (
            <LinkButton variant="secondary" href={PROMOTIONS_SETTINGS_HREF}>
              {t('promotions.off.action')}
            </LinkButton>
          ) : null}
        </div>
      </Banner>,
    );
  }
  if (read.kind !== 'ok') {
    return page(
      <LoadError
        message={t(`free-delivery-list.${kind}.error.unavailable`)}
        retryLabel={t('load.retry')}
      />,
    );
  }
  return page(
    <OwnAmountsList
      kind={kind}
      initial={{ settings: read.body.settings, regions: read.body.regions }}
      canOpenRules={canOpenRules}
      csrfToken={csrfToken}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
    />,
  );
}
