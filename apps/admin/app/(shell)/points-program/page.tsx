import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import {
  POINTS_MEMBERS_HREF,
  POINTS_MEMBER_VIEW,
} from '../../../src/points-program/members/types.ts';
import { PointsView } from '../../../src/points-program/points-view.tsx';
import { LIABILITY_PATH, type PointsLiability } from '../../../src/points-program/report/types.ts';
import {
  POINTS_PROGRAM_PATH,
  POINTS_PUBLISH,
  POINTS_TABS,
  POINTS_VIEW,
  SHOP_POINTS_PATH,
  type PointsProgram,
  type ShopPointsPriceView,
} from '../../../src/points-program/types.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('points-program');
  return { title: t('title') };
}

/** Marketing › Points program; `?tab=rewards` opens the rewards. */
export default async function PointsProgramPage({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, timezone, marketTimezone } = gate.session;
  const keys = new Set(permissionKeys);
  const title = t('points-program.title');
  const shell = (content: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="points-program" title={title}>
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
  const denied = <p className="text-fg-muted">{t('points-program.no-access')}</p>;
  if (!keys.has(POINTS_VIEW)) {
    // An admin who may only see the members starts there.
    if (keys.has(POINTS_MEMBER_VIEW)) redirect(POINTS_MEMBERS_HREF);
    return notice(denied);
  }
  const [program, liability, shopPrice] = await Promise.all([
    serverGet<PointsProgram>(POINTS_PROGRAM_PATH),
    serverGet<PointsLiability>(LIABILITY_PATH),
    serverGet<ShopPointsPriceView>(SHOP_POINTS_PATH),
  ]);
  if (program.kind === 'signed-out') redirect('/session-ended');
  if (program.kind === 'forbidden') return notice(denied);
  if (program.kind !== 'ok') {
    return notice(
      <LoadError message={t('points-program.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  const { tab } = await searchParams;
  return shell(
    <PointsView
      initialTab={POINTS_TABS.find((one) => one === tab) ?? 'earning'}
      initial={program.body}
      liability={liability.kind === 'ok' ? liability.body : null}
      shopPrice={shopPrice.kind === 'ok' ? shopPrice.body : null}
      permissionKeys={permissionKeys}
      publisher={keys.has(POINTS_PUBLISH)}
      csrfToken={csrfToken}
      zone={localZone(timezone, marketTimezone)}
    />,
  );
}
