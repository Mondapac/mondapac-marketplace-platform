import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { CAMPAIGN_VIEW_PERMISSION } from '../../../../../src/content/campaign-dates/content-campaigns.ts';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { PopupEditor } from '../../../../../src/content/popups/popup-editor.tsx';
import {
  POPUPS_API_PATH,
  POPUP_READ_PERMISSION,
  POPUP_TRANSLATE_PERMISSION,
  gatesOf,
  pictureAccessOf,
  type PopupDetail,
} from '../../../../../src/content/popups/popup-types.ts';
import { PopupPreviewFrame } from '../../../../../src/content/popups/popup-preview-frame.tsx';
import { panelConfig } from '../../../../../src/server/config.ts';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('popups.title') };
}

/** One popup: editable with the edit permission and read-only without it. */
export default async function PopupPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly popupId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { popupId } = await params;
  const { review } = await searchParams;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(POPUP_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="popups" />;
  }
  const read = await serverGet<PopupDetail>(`${POPUPS_API_PATH}/${encodeURIComponent(popupId)}`);
  if (read.kind === 'signed-out') redirect('/session-ended');
  // An unknown id and a popup of another Market look the same.
  if (read.kind === 'not-found') notFound();
  const title = t('content.popups.title');
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={gate.session} activeId="popups" title={title}>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={gate.session} activeId="popups" title={title}>
      <PopupPreviewFrame>
        <PopupEditor
          // A new key after a refused command (the popup changed meanwhile) shows it as it is now.
          key={`${read.body.updatedAt}:${read.body.status}:${read.body.versions.length}`}
          popup={read.body}
          gates={gatesOf(permissionKeys)}
          csrfToken={csrfToken}
          zone={localZone(timezone, marketTimezone)}
          canTranslate={permissionKeys.includes(POPUP_TRANSLATE_PERMISSION)}
          canOpenCampaigns={permissionKeys.includes(CAMPAIGN_VIEW_PERMISSION)}
          pictures={pictureAccessOf(permissionKeys, marketId)}
          startReview={review === '1'}
        />
      </PopupPreviewFrame>
    </AdminShell>
  );
}
