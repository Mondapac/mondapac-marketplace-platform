import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ReviewsSettingsPanel } from '../../../../src/reviews-settings/reviews-settings-panel.tsx';
import {
  REVIEWS_SETTINGS_MANAGE_PERMISSION,
  REVIEWS_SETTINGS_PATH,
  REVIEWS_SETTINGS_VIEW_PERMISSION,
  reviewsSettingsOf,
} from '../../../../src/reviews-settings/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('reviews-settings.title') };
}

/** Settings › Catalogue › Buyer reviews: the Market's buyer reviews switch (reviews v2, phase 0). */
export default async function ReviewsSettingsRoute() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('reviews-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="reviews" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(REVIEWS_SETTINGS_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('reviews-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(REVIEWS_SETTINGS_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? reviewsSettingsOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('reviews-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <ReviewsSettingsPanel
      initial={answer}
      canManage={permissionKeys.includes(REVIEWS_SETTINGS_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
      zone={localZone(gate.session.timezone, gate.session.marketTimezone)}
    />,
  );
}
