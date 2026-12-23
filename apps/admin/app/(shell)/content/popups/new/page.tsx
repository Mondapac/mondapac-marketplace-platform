import { LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { PopupEditor } from '../../../../../src/content/popups/popup-editor.tsx';
import {
  POPUP_EDIT_PERMISSION,
  POPUP_READ_PERMISSION,
  gatesOf,
} from '../../../../../src/content/popups/popup-types.ts';
import { PopupPreviewFrame } from '../../../../../src/content/popups/popup-preview-frame.tsx';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('popups.editor.title-new') };
}

/** A new popup: the form, empty. Needs both the read and the edit permission. */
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
  return (
    <AdminShell session={gate.session} activeId="popups" title={t('content.popups.title')}>
      <PopupPreviewFrame>
        <PopupEditor
          popup={null}
          gates={gatesOf(permissionKeys)}
          csrfToken={csrfToken}
          zone={localZone(timezone, marketTimezone)}
        />
      </PopupPreviewFrame>
    </AdminShell>
  );
}
