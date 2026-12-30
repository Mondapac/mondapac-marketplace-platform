import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { EVIDENCE_PERMISSION } from '../../../../../src/disputes/case-types.ts';
import { EvidencePackView } from '../../../../../src/disputes/evidence-pack.tsx';
import { VIEW_PERMISSION } from '../../../../../src/disputes/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('disputes.pack.title') };
}

/**
 * The evidence pack of one dispute, to print or save as a PDF. The page itself reads nothing: a
 * pack is recorded when it is made, so the browser asks for it, and a prefetch never can.
 */
export default async function EvidencePackPage({
  params,
}: {
  readonly params: Promise<{ readonly disputeId: string }>;
}) {
  const { disputeId } = await params;
  if (!UUID.test(disputeId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    // No session, so no shell; the page still has its heading.
    return (
      <div className="flex flex-col gap-4 p-4">
        <PageHeader title={t('disputes.pack.title')} />
        <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />
      </div>
    );
  }
  const { session } = gate;
  const allowed = [VIEW_PERMISSION, EVIDENCE_PERMISSION].every((key) =>
    session.permissionKeys.includes(key),
  );
  return (
    <AdminShell session={session} activeId="disputes" title={t('disputes.title')}>
      {allowed ? (
        <EvidencePackView
          disputeId={disputeId}
          zone={localZone(session.timezone, session.marketTimezone)}
          csrfToken={session.csrfToken}
        />
      ) : (
        <div className="flex flex-col gap-4">
          <BackLink href={`/disputes/${disputeId}`} label={t('disputes.pack.back')} />
          <PageHeader title={t('disputes.no-access-title')} />
          <p className="text-fg-muted">{t('disputes.pack.error.denied')}</p>
        </div>
      )}
    </AdminShell>
  );
}
