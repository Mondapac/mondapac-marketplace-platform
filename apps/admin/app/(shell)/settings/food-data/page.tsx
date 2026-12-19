import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { FoodDataPanel } from '../../../../src/food-data-settings/food-data-panel.tsx';
import {
  FOOD_DATA_MANAGE_PERMISSION,
  FOOD_DATA_PATH,
  FOOD_DATA_VIEW_PERMISSION,
  foodDataAnswerOf,
} from '../../../../src/food-data-settings/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('food-data-settings.title') };
}

/** Settings › Catalogue › Allergen data entry: buyer site switch, entry methods, label thresholds. */
export default async function FoodDataSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('food-data-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="food-data" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(FOOD_DATA_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('food-data-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(FOOD_DATA_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? foodDataAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('food-data-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <FoodDataPanel
      initial={answer}
      canManage={permissionKeys.includes(FOOD_DATA_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
