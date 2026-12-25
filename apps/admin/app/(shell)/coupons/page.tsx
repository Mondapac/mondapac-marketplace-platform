import { Banner, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CouponsView } from '../../../src/coupons/coupons-view.tsx';
import { APOLOGY_APPROVE, COUPONS_LIST_PATH, givesOf } from '../../../src/coupons/types.ts';
import { ORDERS_VIEW } from '../../../src/customers/page-types.ts';
import { VIEW_KEY } from '../../../src/customers/security-types.ts';
import { PROMOTIONS_SETTINGS_VIEW } from '../../../src/promotions-settings/types.ts';
import {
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations('coupons');
  return { title: t('list.title') };
}

/** Marketing › Coupons: the platform's codes and its customers' coupons; `?customer=` is one customer's. */
export default async function CouponsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  const keys = new Set(permissionKeys);
  const title = t('coupons.list.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="coupons" title={title}>
      {content}
    </AdminShell>
  );
  const notice = (content: React.ReactNode) =>
    shell(
      <>
        <PageHeader title={title} className="mb-4" />
        {content}
      </>,
    );
  const denied = <p className="text-fg-muted">{t('coupons.list.no-access')}</p>;
  if (!keys.has(PROMOTIONS_VIEW)) return notice(denied);
  // One row is enough to learn whether promotions are on: the routes do not exist while they are off.
  const [mode, probe] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<unknown>(`${COUPONS_LIST_PATH}?pageSize=1`),
  ]);
  if (probe.kind === 'signed-out') redirect('/session-ended');
  if (probe.kind === 'forbidden') return notice(denied);
  if (probe.kind === 'not-found') {
    return notice(
      <Banner tone="info" title={t('promotions.off.title', { market: panelConfig().marketName })}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t('promotions.off.body')}</span>
          {keys.has(PROMOTIONS_SETTINGS_VIEW) ? (
            <LinkButton variant="secondary" href={PROMOTIONS_SETTINGS_HREF}>
              {t('promotions.off.action')}
            </LinkButton>
          ) : null}
        </div>
      </Banner>,
    );
  }
  if (probe.kind !== 'ok') {
    return notice(<LoadError message={t('coupons.unavailable')} retryLabel={t('load.retry')} />);
  }
  const { customer } = await searchParams;
  const customers = keys.has(VIEW_KEY);
  return shell(
    <CouponsView
      title={title}
      gates={{
        manager: keys.has(PROMOTIONS_MANAGE),
        gives: customers ? givesOf(keys) : [],
        approver: keys.has(APOLOGY_APPROVE),
        customers,
        orders: keys.has(ORDERS_VIEW),
      }}
      customer={customers && typeof customer === 'string' && UUID.test(customer) ? customer : null}
      csrfToken={csrfToken}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
      zone={localZone(timezone, marketTimezone)}
    />,
  );
}
