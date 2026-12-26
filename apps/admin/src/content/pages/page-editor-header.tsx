'use client';

import { BackLink, Badge, Banner, Button, Tabs, PageHeader } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useId, type ComponentProps, type ReactNode } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { PageActions, PublishHint } from './page-actions.tsx';
import { PageStatusBadge } from './page-labels.tsx';
import {
  PAGES_PATH,
  detailRef,
  isKnownTemplate,
  pagePath,
  settingsPagePath,
  versionsPagePath,
  type PageDetail,
} from './page-types.ts';

export type EditorTab = 'content' | 'settings' | 'versions';

/**
 * The top of every tab of the page editor: back link; one row with the title, its status and the
 * page's buttons (Undo, More, Preview, Publish); a line with address, type and publish date; the
 * tab row.
 * `readOnly` says why the page takes no change (a note under the tabs).
 */
export function PageEditorHeader({
  page,
  tab,
  zone,
  canEdit,
  actions,
  undo,
  schedule,
}: {
  readonly page: PageDetail;
  readonly tab: EditorTab;
  /** The IANA zone dates are shown in. */
  readonly zone: string;
  readonly canEdit: boolean;
  /** What the More, Preview and Publish buttons need. */
  readonly actions: Omit<ComponentProps<typeof PageActions>, 'page' | 'zone' | 'hintId'>;
  /** The Content tab's Undo, on a page whose sections can be changed. */
  readonly undo?:
    | {
        /** What the next press takes back; the button itself only says Undo. */
        readonly description: string;
        readonly disabled: boolean;
        readonly onUndo: () => void;
      }
    | undefined;
  /** The page's schedule, under the tabs (schedule-banner.tsx, page editor PR 4.1). */
  readonly schedule?: ReactNode;
}) {
  const t = useTranslations('content.pages.editor');
  const templates = useTranslations('content.pages.template');
  const list = useTranslations('content.pages.list');
  const locale = useLocale();
  const ref = detailRef(page);
  const hintId = useId();
  const undoId = useId();
  const template = page.templateKey.startsWith('system.')
    ? templates('system')
    : isKnownTemplate(page.templateKey)
      ? templates(page.templateKey)
      : page.templateKey;
  const note =
    page.status === 'archived'
      ? t('archived-note')
      : !canEdit
        ? t('read-only')
        : page.editLevel === 'locked'
          ? t('locked-note')
          : null;
  return (
    <>
      <div className="flex min-w-0 flex-col items-start gap-1">
        <BackLink href={PAGES_PATH} label={t('back')} />
        <div className="flex w-full flex-col gap-1">
          <PageHeader
            title={page.title}
            // The buttons keep to the right edge and on the title's row: the status badges go under
            // the title first. They drop a line only when the title has under 12rem left.
            className="sm:[&>div:first-child]:flex-1 sm:[&>div:first-child]:basis-48 sm:[&>div:last-child]:ms-auto"
            badges={
              <>
                <PageStatusBadge status={page.status} />
                {page.hasDraft && page.status !== 'draft' ? (
                  <Badge tone="attention">{list('unpublished-changes')}</Badge>
                ) : null}
              </>
            }
            actions={
              <>
                {undo === undefined ? null : (
                  <>
                    <Button
                      variant="secondary"
                      disabled={undo.disabled}
                      title={undo.description}
                      aria-describedby={undoId}
                      onClick={undo.onUndo}
                    >
                      {t('layout.undo.label')}
                    </Button>
                    <span id={undoId} className="sr-only">
                      {undo.description}
                    </span>
                  </>
                )}
                <PageActions {...actions} page={page} zone={zone} hintId={hintId} />
              </>
            }
          />
          {/* Meta line on the left, the reason Publish is off on the right; on a phone the reason
              comes first, right under the buttons. */}
          <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="sm:order-last sm:min-w-0">
              <PublishHint page={page} canPublish={actions.canPublish} id={hintId} />
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-muted">
              {page.path === '/' ? null : (
                <code className="break-all text-xs">
                  <bdi>{page.path}</bdi>
                </code>
              )}
              <span>{template}</span>
              {page.publishedAt === null ? null : (
                <span>
                  {t('published-at', { when: shortInstantInZone(page.publishedAt, locale, zone) })}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
      <Tabs
        label={t('tabs')}
        activeId={tab}
        items={[
          { id: 'content', href: pagePath(ref), label: t('tab-content') },
          { id: 'settings', href: settingsPagePath(ref), label: t('tab-settings') },
          { id: 'versions', href: versionsPagePath(ref), label: t('tab-versions') },
        ]}
      />
      {note === null ? null : <Banner tone="info">{note}</Banner>}
      {schedule}
    </>
  );
}
