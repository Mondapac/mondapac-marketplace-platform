import { LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { AdminShell } from '../../server/admin-shell.tsx';
import { panelHostFor } from '../../server/bff.ts';
import { panelConfig } from '../../server/config.ts';
import { serverGet } from '../../server/server-fetch.ts';
import { requireSession } from '../../server/session.ts';
import { localZone } from '../../shared/format.ts';
import { CAMPAIGN_VIEW_PERMISSION } from '../campaign-dates/content-campaigns.ts';
import { ContentNoAccess } from '../content-no-access.tsx';
import { PreviewFrameOrigin } from '../pages/page-preview.tsx';
import { PREVIEW_FRAME_PATH, previewFrameSource } from '../../server/security-headers.ts';
import { SliderEditor } from './slider-editor.tsx';
import { SliderSchedule, type SliderScheduleView } from './slider-schedule.tsx';
import {
  SLIDERS_API_PATH,
  SLIDERS_SCHEDULE_API_PATH,
  SLIDER_READ_PERMISSION,
  sliderApiPath,
  sliderGatesOf,
  type SliderList,
  type SliderView,
} from './slider-types.ts';
import { SlidersList } from './sliders-list.tsx';

/**
 * CMS › Sliders, the list or one slider (`sliderId`): the gate (the read permission), the read and
 * the screen. The edit, pause and publish keys only turn the controls on; the API checks them.
 */
export async function SlidersRoute({ sliderId }: { readonly sliderId?: string }) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys, timezone, csrfToken, marketTimezone, accountId } = gate.session;
  if (!permissionKeys.includes(SLIDER_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="sliders" />;
  }
  const screen = {
    gates: sliderGatesOf(permissionKeys),
    csrfToken,
    zone: localZone(timezone, marketTimezone),
  };
  let content = null;
  if (sliderId === undefined) {
    const read = await serverGet<SliderList>(SLIDERS_API_PATH);
    if (read.kind === 'signed-out') redirect('/session-ended');
    if (read.kind === 'ok') {
      // List paging (settings): page numbers only when the Market says so; unreadable: Previous and next.
      const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
      const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
      const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
      content = (
        <SlidersList
          list={read.body}
          paging={paging}
          accountId={accountId}
          marketId={marketId}
          {...screen}
        />
      );
    }
  } else {
    const read = await serverGet<SliderView>(sliderApiPath(encodeURIComponent(sliderId)));
    if (read.kind === 'signed-out') redirect('/session-ended');
    // An unknown id, an archived slider and a slider of another Market look the same.
    if (read.kind === 'not-found') notFound();
    if (read.kind === 'ok') {
      const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
      content = (
        // Preview page frames only the origin the panel's policy allows on these pages.
        <PreviewFrameOrigin
          origin={previewFrameSource(PREVIEW_FRAME_PATH, process.env['PANEL_STOREFRONT_ORIGIN'])}
        >
          <SliderEditor
            // A new key after a refresh shows the slider as it is now.
            key={`${read.body.id}:${read.body.version}:${read.body.name}`}
            view={read.body}
            marketId={marketId}
            marketZone={marketTimezone}
            canOpenCampaigns={permissionKeys.includes(CAMPAIGN_VIEW_PERMISSION)}
            {...screen}
          />
        </PreviewFrameOrigin>
      );
    }
  }
  const title = t('content.sliders.title');
  return (
    <AdminShell session={gate.session} activeId="sliders" title={title}>
      {content ?? (
        <>
          <PageHeader title={title} className="mb-4" />
          <LoadError message={t('content.unavailable')} retryLabel={t('load.retry')} />
        </>
      )}
    </AdminShell>
  );
}

/** CMS › Sliders › Schedule (PR 3.1): the same gate as the list, then the 30-day read. */
export async function SliderScheduleRoute() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { permissionKeys } = gate.session;
  if (!permissionKeys.includes(SLIDER_READ_PERMISSION)) {
    return <ContentNoAccess session={gate.session} activeId="sliders" />;
  }
  const read = await serverGet<SliderScheduleView>(SLIDERS_SCHEDULE_API_PATH);
  if (read.kind === 'signed-out') redirect('/session-ended');
  return (
    <AdminShell
      session={gate.session}
      activeId="sliders"
      title={t('content.sliders.schedule.title')}
    >
      <SliderSchedule schedule={read.kind === 'ok' ? read.body : null} />
    </AdminShell>
  );
}
