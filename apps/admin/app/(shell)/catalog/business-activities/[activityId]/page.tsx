import { LoadError } from '@mondapac/ui';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ActivityPage } from '../../../../../src/business-activities/activity-page.tsx';
import { EDIT_PERMISSION, READ_PERMISSION } from '../../../../../src/business-activities/types.ts';
import { LIST_PERMISSION as SELLERS_LIST_PERMISSION } from '../../../../../src/sellers/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('business-activities.title') };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** One business activity (business activities v2, phase 2): details, categories, reach, sellers, history. */
export default async function BusinessActivityPage({
  params,
}: {
  readonly params: Promise<{ readonly activityId: string }>;
}) {
  const { activityId } = await params;
  if (!UUID.test(activityId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('business-activities.title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="business-activities" title={title}>
      {permissionKeys.includes(READ_PERMISSION) ? (
        <ActivityPage
          activityId={activityId}
          canEdit={permissionKeys.includes(EDIT_PERMISSION)}
          canSeeSellers={permissionKeys.includes(SELLERS_LIST_PERMISSION)}
          csrfToken={csrfToken}
        />
      ) : (
        <>
          <p className="text-fg-muted">{t('business-activities.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/">
              {t('business-activities.back-home')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
