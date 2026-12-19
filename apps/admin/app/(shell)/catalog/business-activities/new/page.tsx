import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { ActivityPage } from '../../../../../src/business-activities/activity-page.tsx';
import { EDIT_PERMISSION } from '../../../../../src/business-activities/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('business-activities.page.new-title') };
}

/** A new business activity (business activities v2, phase 2): needs the edit key. */
export default async function NewBusinessActivityPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('business-activities.page.new-title');
  const { permissionKeys, csrfToken } = gate.session;
  return (
    <AdminShell session={gate.session} activeId="business-activities" title={title}>
      {permissionKeys.includes(EDIT_PERMISSION) ? (
        <ActivityPage activityId={null} canEdit canSeeSellers={false} csrfToken={csrfToken} />
      ) : (
        <>
          <p className="text-fg-muted">{t('business-activities.no-access')}</p>
          <p className="mt-4">
            <a className="font-medium text-link underline" href="/catalog/business-activities">
              {t('business-activities.page.back')}
            </a>
          </p>
        </>
      )}
    </AdminShell>
  );
}
