import { Banner, LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ORDERS_VIEW } from '../../../src/customers/page-types.ts';
import { VIEW_KEY } from '../../../src/customers/security-types.ts';
import { PROMOTIONS_SETTINGS_VIEW } from '../../../src/promotions-settings/types.ts';
import { PROMOTIONS_SETTINGS_HREF } from '../../../src/promotions/types.ts';
import { ReferralsView } from '../../../src/referrals/referrals-view.tsx';
import {
  PROGRAM_PATH,
  REFERRAL_DECIDE,
  REFERRAL_PUBLISH,
  REFERRAL_TABS,
  REFERRAL_VIEW,
  type Program,
} from '../../../src/referrals/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations('buyer-referral');
  return { title: t('title') };
}

/** Marketing › Buyer referral; `?tab=` opens a list, `?customer=` is one customer's referrals. */
export default async function BuyerReferralPage({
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
  const title = t('buyer-referral.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="buyer-referral" title={title}>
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
  const denied = <p className="text-fg-muted">{t('buyer-referral.no-access')}</p>;
  if (!keys.has(REFERRAL_VIEW)) return notice(denied);
  const [mode, program] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<Program>(PROGRAM_PATH),
  ]);
  if (program.kind === 'signed-out') redirect('/session-ended');
  if (program.kind === 'forbidden') return notice(denied);
  // The routes do not exist while promotions are off.
  if (program.kind === 'not-found') {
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
  if (program.kind !== 'ok') {
    return notice(
      <LoadError message={t('buyer-referral.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  const { customer, tab } = await searchParams;
  const customers = keys.has(VIEW_KEY);
  return shell(
    <ReferralsView
      initialTab={REFERRAL_TABS.find((one) => one === tab) ?? 'rewards'}
      program={program.body}
      gates={{
        publisher: keys.has(REFERRAL_PUBLISH),
        decider: keys.has(REFERRAL_DECIDE),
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
