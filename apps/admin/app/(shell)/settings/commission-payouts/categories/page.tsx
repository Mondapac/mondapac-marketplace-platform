import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';
import { CategoriesPanel } from '../../../../../src/commission-settings/categories-panel.tsx';
import {
  CATEGORIES_PATH,
  type CategoriesPage,
} from '../../../../../src/commission-settings/category-types.ts';
import {
  COMMISSION_MANAGE_PERMISSION,
  COMMISSION_VIEW_PERMISSION,
} from '../../../../../src/commission-settings/types.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('commission-settings.categories.title') };
}

export default async function CommissionByCategoryPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('commission-settings.categories.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} nested linkId="commission-payouts" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(COMMISSION_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('commission-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<CategoriesPage>(CATEGORIES_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind !== 'ok') {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('commission-settings.unavailable')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <CategoriesPanel
      initial={read.body}
      canManage={permissionKeys.includes(COMMISSION_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
