import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CheckPhotoPanel } from '../../../../src/photo-cutout/check-photo-panel.tsx';
import { CutoutPanel } from '../../../../src/photo-cutout/cutout-panel.tsx';
import { ReprocessPanel } from '../../../../src/photo-cutout/reprocess-panel.tsx';
import { StudioPanel } from '../../../../src/photo-cutout/studio-panel.tsx';
import {
  PHOTO_STUDIO_REPROCESS_PATH,
  studioReprocessOf,
} from '../../../../src/photo-cutout/studio-reprocess.ts';
import {
  PHOTO_STUDIO_SETTINGS_PATH,
  studioSettingsOf,
} from '../../../../src/photo-cutout/studio-settings.ts';
import {
  PHOTO_CUTOUT_PATH,
  PHOTO_CUTOUT_PERMISSION,
  photoCutoutOf,
} from '../../../../src/photo-cutout/types.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { SettingsShell } from '../../../../src/server/settings-shell.tsx';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('photo-cutout.page.title') };
}

/**
 * Settings › Catalogue › Photo studio: the Market's studio settings with a live preview (phase 3a),
 * Re-process all (phase 3b), the photo cutout engine switch (phase 2c) and Check a photo (3g).
 */
export default async function PhotoStudioPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('photo-cutout.page.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="photo-studio" title={title}>
      {body}
    </SettingsShell>
  );
  // Only the protected manage key opens the page: a product viewer must not gain the Settings
  // menu for it. Every admin still sees the red banner while the engine is on.
  const canManage = permissionKeys.includes(PHOTO_CUTOUT_PERMISSION);
  if (!canManage) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('photo-cutout.page.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const [read, studioRead, reprocessRead] = await Promise.all([
    serverGet<unknown>(PHOTO_CUTOUT_PATH),
    serverGet<unknown>(PHOTO_STUDIO_SETTINGS_PATH),
    serverGet<unknown>(PHOTO_STUDIO_REPROCESS_PATH),
  ]);
  if (
    read.kind === 'signed-out' ||
    studioRead.kind === 'signed-out' ||
    reprocessRead.kind === 'signed-out'
  ) {
    redirect('/session-ended');
  }
  const answer = read.kind === 'ok' ? photoCutoutOf(read.body) : null;
  const studio = studioRead.kind === 'ok' ? studioSettingsOf(studioRead.body) : null;
  const reprocess = reprocessRead.kind === 'ok' ? studioReprocessOf(reprocessRead.body) : null;
  // A failed Re-process all read shows in its own section only (Reza): the cutout switch and the
  // studio settings stay usable.
  if (answer === null || studio === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('photo-cutout.page.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  const zone = localZone(gate.session.timezone, gate.session.marketTimezone);
  return shell(
    <SettingsPage title={title}>
      <StudioPanel initial={studio} csrfToken={csrfToken} zone={zone} />
      <ReprocessPanel initial={reprocess} csrfToken={csrfToken} />
      <CutoutPanel initial={answer} canManage={canManage} csrfToken={csrfToken} zone={zone} />
      <CheckPhotoPanel csrfToken={csrfToken} zone={zone} />
    </SettingsPage>,
  );
}
