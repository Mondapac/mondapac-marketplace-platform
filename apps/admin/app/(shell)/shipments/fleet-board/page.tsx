import { LinkButton, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { FleetBoardView } from '../../../../src/sales/shipments/fleet-board.tsx';
import { FLEET_BOARD_PERMISSION } from '../../../../src/sales/shipments/fleet-board-types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('shipments.fleet-board.title') };
}

/** Per fleet, how deliveries are going; a second view of Shipments. */
export default async function FleetBoardPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('shipments.fleet-board.title');
  const allowed = gate.session.permissionKeys.includes(FLEET_BOARD_PERMISSION);
  return (
    <AdminShell session={gate.session} activeId="shipments" title={title}>
      <PageHeader
        title={title}
        className="mb-4"
        actions={
          <LinkButton variant="secondary" href="/shipments">
            {t('shipments.fleet-board.back')}
          </LinkButton>
        }
      />
      {allowed ? (
        <FleetBoardView zone={localZone(gate.session.timezone, gate.session.marketTimezone)} />
      ) : (
        <p className="text-fg-muted">{t('shipments.fleet-board.no-access')}</p>
      )}
    </AdminShell>
  );
}
