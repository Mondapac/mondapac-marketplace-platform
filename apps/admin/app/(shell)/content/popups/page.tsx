import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../src/content/content-no-access.tsx';
import { POPUP_READ_PERMISSION } from '../../../../src/content/popups/popup-types.ts';
import {
  POPUP_SETTINGS_API_PATH,
  type PopupSettings,
} from '../../../../src/content/popups/popup-settings.ts';
import { PopupsView } from '../../../../src/content/popups/popups-view.tsx';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { PopupPreviewFrame } from '../../../../src/content/popups/popup-preview-frame.tsx';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';
import { localZone } from '../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('popups.title') };
}

export default async function PopupsPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, csrfToken, accountId, timezone, marketTimezone } = gate.session;
  if (!permissionKeys.includes(POPUP_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="popups" />;
  }
  // List paging (settings): page numbers only when the Market says so; unreadable means Previous and next.
  const [mode, settings] = await Promise.all([
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    serverGet<PopupSettings>(POPUP_SETTINGS_API_PATH),
  ]);
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const title = t('content.popups.title');
  return (
    <AdminShell session={gate.session} activeId="popups" title={title}>
      <PageHeader title={title} className="mb-4" />
      <PopupPreviewFrame>
        <PopupsView
          permissionKeys={permissionKeys}
          csrfToken={csrfToken}
          paging={paging}
          off={settings.kind === 'ok' && !settings.body.enabled}
          accountId={accountId}
          marketId={marketId}
          zone={localZone(timezone, marketTimezone)}
        />
      </PopupPreviewFrame>
    </AdminShell>
  );
}
