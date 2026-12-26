import { LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { PointsSections } from '../../../../src/points-program/points-sections.tsx';
import { PointsReport } from '../../../../src/points-program/report/report-view.tsx';
import {
  LIABILITY_PATH,
  type PointsLiability,
} from '../../../../src/points-program/report/types.ts';
import { POINTS_PUBLISH, POINTS_VIEW } from '../../../../src/points-program/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('points-program.report');
  return { title: t('title') };
}

/** Marketing › Points program › Report: what the platform owes buyers in points. */
export default async function PointsReportPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const { permissionKeys } = session;
  const shell = (body: React.ReactNode) => (
    <AdminShell
      session={session}
      activeId="points-program"
      title={t('points-program.report.title')}
    >
      <div className="flex flex-col gap-4">
        <PageHeader title={t('points-program.title')} />
        <PointsSections active="report" permissionKeys={permissionKeys} />
        {body}
      </div>
    </AdminShell>
  );
  const denied = <p className="text-fg-muted">{t('points-program.no-access')}</p>;
  if (!permissionKeys.includes(POINTS_VIEW)) return shell(denied);
  const report = await serverGet<PointsLiability>(LIABILITY_PATH);
  if (report.kind === 'signed-out') redirect('/session-ended');
  if (report.kind === 'forbidden') return shell(denied);
  if (report.kind !== 'ok') {
    return shell(
      <LoadError message={t('points-program.report.failed')} retryLabel={t('load.retry')} />,
    );
  }
  return shell(
    <PointsReport
      initial={report.body}
      publisher={permissionKeys.includes(POINTS_PUBLISH)}
      zone={localZone(session.timezone, session.marketTimezone)}
      csrfToken={session.csrfToken}
    />,
  );
}
