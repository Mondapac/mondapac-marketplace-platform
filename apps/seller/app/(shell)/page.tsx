import { LoadError, marketToday } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { BuyingNotice } from '../../src/buying/buying-notice.tsx';
import { SellerDashboard } from '../../src/dashboard/dashboard.tsx';
import { startSellerDashboard } from '../../src/dashboard/load.ts';
import { GET_READY_COOKIE } from '../../src/dashboard/get-ready/types.ts';
import { startSellerKpis } from '../../src/dashboard/kpis/load.ts';
import { rangeZoneOf, selectionOf } from '../../src/dashboard/kpis/range.ts';
import { DEFAULT_PERIOD } from '../../src/dashboard/kpis/types.ts';
import { RegistrationWarning } from '../../src/registration-warning/registration-warning.tsx';
import { PayoutAccountNotice } from '../../src/payout/account-notice.tsx';
import { TermsNotice } from '../../src/seller-terms/terms-notice.tsx';
import { TeamAccessUpdate } from '../../src/team/team-access-update.tsx';
import { GST_STATUS_PERMISSION } from '../../src/gst-status/types.ts';
import { SETUP_CONTINUE } from '../../src/setup/steps.ts';
import { readSellerZone } from '../../src/server/seller-zone.ts';
import { requireSession } from '../../src/server/session.ts';
import { SellerShell } from '../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('home.title') };
}

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{
    readonly period?: string | string[];
    readonly from?: string | string[];
    readonly to?: string | string[];
  }>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  // Until the seller is approved the limited shell has only the account setup (ID-UX F5). Home opens
  // it where the seller stopped; every other page opens its account page.
  if (gate.session.sellerAccessState !== 'approved') redirect(SETUP_CONTINUE);
  // Not awaited: each card streams in with its own read (panel loading L4).
  const data = startSellerDashboard(gate.session);
  const selection = selectionOf(await searchParams, DEFAULT_PERIOD);
  // The Market's day now, the day the API judges a range on: a range may end today at the latest.
  // Without the Market zone in the session, the seller's working zone (UTC when it cannot be read).
  const zone = await readSellerZone();
  const today = marketToday(rangeZoneOf(gate.session.marketTimezone, zone));
  const kpiSources = startSellerKpis(gate.session, selection, today);
  return (
    <SellerShell session={gate.session} activeId="s_home" title={t('home.title')}>
      <div className="flex flex-col gap-6">
        <TermsNotice permissionKeys={gate.session.permissionKeys} />
        <PayoutAccountNotice permissionKeys={gate.session.permissionKeys} />
        <BuyingNotice
          zone={zone}
          canReport={gate.session.permissionKeys.includes(GST_STATUS_PERMISSION)}
        />
        <RegistrationWarning permissionKeys={gate.session.permissionKeys} />
        <TeamAccessUpdate session={gate.session} />
        <SellerDashboard
          title={t('home.title')}
          data={data}
          permissionKeys={gate.session.permissionKeys}
          kpis={kpiSources}
          selection={selection}
          today={today}
          zone={zone}
          getReadyCookie={(await cookies()).get(GET_READY_COOKIE)?.value}
        />
      </div>
    </SellerShell>
  );
}
