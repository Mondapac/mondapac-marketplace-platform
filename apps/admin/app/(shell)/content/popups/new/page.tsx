import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { PopupNew } from '../../../../../src/content/popups/popup-new.tsx';
import {
  POPUP_EDIT_PERMISSION,
  POPUP_READ_PERMISSION,
  gatesOf,
  pictureAccessOf,
} from '../../../../../src/content/popups/popup-types.ts';
import { PopupPreviewFrame } from '../../../../../src/content/popups/popup-preview-frame.tsx';
import { panelConfig } from '../../../../../src/server/config.ts';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('popups.editor.title-new') };
}

/** A new popup: the start window, then the form. Needs both the read and the edit permission. */
export default async function NewPopupPage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (
    !permissionKeys.includes(POPUP_READ_PERMISSION) ||
    !permissionKeys.includes(POPUP_EDIT_PERMISSION)
  ) {
    return <ContentNoAccess session={gate.session} activeId="popups" />;
  }
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={gate.session} activeId="popups" title={t('content.popups.title')}>
      <PopupPreviewFrame>
        <PopupNew
          gates={gatesOf(permissionKeys)}
          csrfToken={csrfToken}
          zone={localZone(timezone, marketTimezone)}
          pictures={pictureAccessOf(permissionKeys, marketId)}
        />
      </PopupPreviewFrame>
    </AdminShell>
  );
}
