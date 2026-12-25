import { LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { CAMPAIGN_VIEW_PERMISSION } from '../../../../../src/content/campaign-dates/content-campaigns.ts';
import { ContentNoAccess } from '../../../../../src/content/content-no-access.tsx';
import { PAGE_EDIT_PERMISSION } from '../../../../../src/content/pages/page-types.ts';
import { ShowcaseEditor } from '../../../../../src/content/showcases/showcase-editor.tsx';
import {
  SHOWCASE_READ_PERMISSION,
  SHOWCASE_TRANSLATE_PERMISSION,
  detailPath,
  gatesOf,
  type ShowcaseDetail,
} from '../../../../../src/content/showcases/showcase-types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations('content');
  return { title: t('showcases.title') };
}

/** One showcase: editable with the edit permission and read-only without it. */
export default async function ShowcasePage({
  params,
}: {
  readonly params: Promise<{ readonly showcaseId: string }>;
}) {
  const { showcaseId } = await params;
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, marketTimezone, csrfToken } = gate.session;
  if (!permissionKeys.includes(SHOWCASE_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="showcases" />;
  }
  const read = await serverGet<ShowcaseDetail>(detailPath(encodeURIComponent(showcaseId)));
  if (read.kind === 'signed-out') redirect('/session-ended');
  // An unknown id and a showcase of another Market look the same.
  if (read.kind === 'not-found') notFound();
  const title = t('content.showcases.title');
  if (read.kind !== 'ok') {
    return (
      <AdminShell session={gate.session} activeId="showcases" title={title}>
        <PageHeader title={title} className="mb-4" />
        <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
      </AdminShell>
    );
  }
  return (
    <AdminShell session={gate.session} activeId="showcases" title={title}>
      <ShowcaseEditor
        // A new key after a command (the showcase changed meanwhile) shows it as it is now.
        key={`${read.body.updatedAt ?? ''}:${read.body.status}:${read.body.draft?.updatedAt ?? ''}:${read.body.live?.id ?? ''}`}
        showcase={read.body}
        gates={gatesOf(permissionKeys)}
        canAddToPage={permissionKeys.includes(PAGE_EDIT_PERMISSION)}
        canTranslate={permissionKeys.includes(SHOWCASE_TRANSLATE_PERMISSION)}
        canOpenCampaigns={permissionKeys.includes(CAMPAIGN_VIEW_PERMISSION)}
        csrfToken={csrfToken}
        zone={localZone(timezone, marketTimezone)}
      />
    </AdminShell>
  );
}
