import { LoadError } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../server/admin-shell.tsx';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession } from '../../server/session.ts';
import { localZone } from '../../shared/format.ts';
import { ContentNoAccess } from '../content-no-access.tsx';
import { FooterEditor } from './footer-editor.tsx';
import {
  FOOTER_API_PATH,
  FOOTER_EDIT_PERMISSION,
  FOOTER_PUBLISH_PERMISSION,
  FOOTER_READ_PERMISSION,
  type FooterAdminView,
} from './footer-form.ts';

/**
 * CMS › Footer: the gate (the footer read permission), the read of the footer and the editor. The
 * edit and publish keys only turn the controls on; the API checks them.
 */
export async function FooterRoute() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(FOOTER_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="footer" />;
  }
  const title = t('content.footer.title');
  const read = await serverGet<FooterAdminView>(FOOTER_API_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  const body = read.kind === 'ok' ? read.body : null;
  return (
    <AdminShell session={gate.session} activeId="footer" title={title}>
      {body === null ? (
        <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
      ) : (
        <FooterEditor
          // A new key after a refresh shows the footer as it is now.
          key={`${body.version}:${body.published?.version ?? 0}`}
          view={body}
          canEdit={permissionKeys.includes(FOOTER_EDIT_PERMISSION)}
          canPublish={permissionKeys.includes(FOOTER_PUBLISH_PERMISSION)}
          csrfToken={csrfToken}
          zone={localZone(timezone, marketTimezone)}
        />
      )}
    </AdminShell>
  );
}
