import { LoadError, NoAccess, SettingsPage } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { ListingPanel } from '../../../../../src/storefront-listing/listing-panel.tsx';
import {
  LISTING_MANAGE_PERMISSION,
  LISTING_PATH,
  LISTING_VIEW_PERMISSION,
  listingAnswerOf,
} from '../../../../../src/storefront-listing/types.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { SettingsShell } from '../../../../../src/server/settings-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('storefront-listing-settings.title') };
}

/** Settings › Storefront › Product listings: how the buyer site's product lists load more. */
export default async function ListingSettingsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('storefront-listing-settings.title');
  const { permissionKeys, csrfToken } = gate.session;
  const shell = (body: React.ReactNode) => (
    <SettingsShell session={gate.session} linkId="appearance" title={title}>
      {body}
    </SettingsShell>
  );
  if (!permissionKeys.includes(LISTING_VIEW_PERMISSION)) {
    return shell(
      <NoAccess
        title={t('settings.no-access-title')}
        body={t('settings.no-access-needs', {
          page: title,
          permission: t('storefront-listing-settings.permission-view'),
        })}
        backHref="/"
        backLabel={t('settings.back-home')}
      />,
    );
  }
  const read = await serverGet<unknown>(LISTING_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const answer = read.kind === 'ok' ? listingAnswerOf(read.body) : null;
  if (answer === null) {
    return shell(
      <SettingsPage title={title}>
        <LoadError
          message={t('storefront-listing-settings.load-failed')}
          retryLabel={t('load.retry')}
          className="flex flex-col items-start gap-3"
        />
      </SettingsPage>,
    );
  }
  return shell(
    <ListingPanel
      initial={answer}
      canManage={permissionKeys.includes(LISTING_MANAGE_PERMISSION)}
      csrfToken={csrfToken}
    />,
  );
}
