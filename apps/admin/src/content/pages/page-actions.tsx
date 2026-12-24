'use client';

import { ActionMenu, Banner, Button, Dialog, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { PagePreview, canPreviewPage, previewVersions } from './page-preview.tsx';
import {
  ArchivePageDialog,
  DeletePageDialog,
  canArchivePage,
  canDeletePage,
} from './page-remove-dialogs.tsx';
import {
  LAYOUT_NAME_MAX,
  PAGES_PATH,
  copyPagePath,
  saveLayoutPath,
  type PageDetail,
  type PageStarts,
} from './page-types.ts';
import { PublishDialog, type ShowcaseAccess } from './publish-dialog.tsx';
import { usePageCommand, useProblemText } from './use-page-command.ts';

/** Whether the page has a draft a platform administrator may put in front of buyers. */
export const canPublishPage = (page: PageDetail): boolean =>
  page.status !== 'archived' &&
  page.editLevel !== 'locked' &&
  page.hasDraft &&
  page.draft.versionNo !== null &&
  page.draft.updatedAt !== null;

/** Why Publish is off for this reader; null: it is not offered, or it is on. */
export function publishBlockedReason(
  page: PageDetail,
  canPublish: boolean,
): 'legal-own-draft' | 'nothing-to-publish' | null {
  if (!canPublish || page.status === 'archived') return null;
  // A legal page needs a second person (john's Q5): not an admin who changed its draft.
  if (page.legal === true && page.draft.editedByYou === true) return 'legal-own-draft';
  return canPublishPage(page) ? null : 'nothing-to-publish';
}

/** The line under the header's buttons that Publish points to with `aria-describedby`. */
export function PublishHint({
  page,
  canPublish,
  id,
}: {
  readonly page: PageDetail;
  readonly canPublish: boolean;
  readonly id: string;
}) {
  const t = useTranslations('content.pages.actions');
  const reason = publishBlockedReason(page, canPublish);
  return reason === null ? null : (
    <p id={id} className="text-sm text-fg-muted sm:text-end">
      {t(reason)}
    </p>
  );
}

type Action = 'publish' | 'archive' | 'delete' | 'layout';

const NO_SHOWCASE_ACCESS: ShowcaseAccess = { read: false, publish: false };
const NO_STARTS: PageStarts = { copy: false, saveLayout: false };

/**
 * The header's More menu (with Archive and Delete), Preview and Publish, as siblings of the caller's row.
 * Preview needs only the read permission (page editor PR 1.1);
 * Publish, Archive and Delete (a page never published; the archive key) are the changes only a
 * platform administrator may make (their keys are protected). Each asks first, says what buyers will see, and refuses nothing itself: the API
 * judges the key, the slot minimums and a draft that changed since it was reviewed. Publish lists
 * what changes and the page's draft showcases (publish-dialog.tsx, page editor 1.2).
 */
export function PageActions({
  page,
  canPublish,
  canArchive,
  csrfToken,
  zone,
  showcases = NO_SHOWCASE_ACCESS,
  starts = NO_STARTS,
  hintId,
}: {
  readonly page: PageDetail;
  readonly canPublish: boolean;
  /** The archive key: archives a landing page, and deletes one that was never published. */
  readonly canArchive: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  /** The showcase keys: read lists the page's showcases, publish ticks them to go live too. */
  readonly showcases?: ShowcaseAccess;
  /** What the More menu offers (page editor PR 3.1): Duplicate and Save as layout. */
  readonly starts?: PageStarts;
  /** The id of the `PublishHint` that says why Publish is off. */
  readonly hintId: string;
}) {
  const t = useTranslations('content.pages.actions');
  const router = useRouter();
  const problemText = useProblemText();
  const command = usePageCommand(csrfToken);
  const [open, setOpen] = useState<Action | null>(null);
  const [touched, setTouched] = useState(false);
  const [layoutName, setLayoutName] = useState('');

  const showPublish = canPublish && page.status !== 'archived';
  const showArchive = canArchive && canArchivePage(page);
  const showDelete = canArchive && canDeletePage(page);
  const showPreview = canPreviewPage(page) && previewVersions(page).length > 0;
  // Duplicate and Save as layout are for a landing page; a system page of the app has no copy.
  const copyable = page.kind === 'dynamic' && page.id !== null;
  const showCopy = starts.copy && copyable;
  const showSaveLayout = starts.saveLayout && copyable;
  const showMore = showCopy || showSaveLayout || showArchive || showDelete;
  if (!showPublish && !showPreview && !showMore) return null;
  const publishable = showPublish && publishBlockedReason(page, canPublish) === null;
  const layoutNameBad = layoutName.trim() === '' || [...layoutName.trim()].length > LAYOUT_NAME_MAX;

  function close() {
    command.reset();
    setOpen(null);
    setTouched(false);
    setLayoutName('');
  }

  async function saveLayout() {
    if (page.id === null) return;
    const result = await command.run('POST', saveLayoutPath(page.id), { name: layoutName.trim() });
    if (result === null) return;
    if (!result.ok) return;
    toast.success(t('layout-saved'));
    close();
  }

  function reload() {
    close();
    // The page is read again: the tabs start from what the API now holds.
    router.refresh();
  }

  const problem = command.problem;

  return (
    <>
      {showMore ? (
        <ActionMenu
          label={t('more')}
          phoneIcon="more-horizontal"
          items={[
            ...(showCopy
              ? [
                  {
                    id: 'duplicate',
                    label: t('duplicate'),
                    icon: 'file' as const,
                    onSelect: () => router.push(copyPagePath(page.id as string)),
                  },
                ]
              : []),
            ...(showSaveLayout
              ? [
                  {
                    id: 'save-layout',
                    label: t('save-layout'),
                    icon: 'layout' as const,
                    onSelect: () => {
                      command.reset();
                      setOpen('layout');
                    },
                  },
                ]
              : []),
            ...(showArchive
              ? [
                  {
                    id: 'archive',
                    label: t('archive'),
                    icon: 'ban' as const,
                    tone: 'critical' as const,
                    onSelect: () => {
                      command.reset();
                      setOpen('archive');
                    },
                  },
                ]
              : []),
            ...(showDelete
              ? [
                  {
                    id: 'delete',
                    label: t('delete'),
                    icon: 'trash' as const,
                    tone: 'critical' as const,
                    onSelect: () => {
                      command.reset();
                      setOpen('delete');
                    },
                  },
                ]
              : []),
          ]}
        />
      ) : null}
      {showPreview ? <PagePreview page={page} csrfToken={csrfToken} /> : null}
      {showPublish ? (
        <Button
          disabled={!publishable}
          aria-describedby={publishable ? undefined : hintId}
          onClick={() => {
            command.reset();
            setOpen('publish');
          }}
        >
          {t('publish')}
        </Button>
      ) : null}
      {open === 'publish' ? (
        <PublishDialog
          page={page}
          csrfToken={csrfToken}
          showcases={showcases}
          zone={zone}
          onClose={close}
        />
      ) : open === 'layout' ? (
        <Dialog
          open
          title={t('layout-title')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              <Button
                loading={command.pending}
                onClick={() => {
                  setTouched(true);
                  if (!layoutNameBad) void saveLayout();
                }}
              >
                {t('layout-confirm')}
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {problem === null ? null : <Banner tone="critical">{problemText(problem)}</Banner>}
            <p>{t('layout-body')}</p>
            <TextField
              label={t('layout-name')}
              value={layoutName}
              autoComplete="off"
              help={t('layout-name-help', { max: LAYOUT_NAME_MAX })}
              error={
                touched && layoutNameBad
                  ? t('layout-name-bad', { max: LAYOUT_NAME_MAX })
                  : undefined
              }
              onChange={(event) => setLayoutName(event.target.value)}
            />
          </div>
        </Dialog>
      ) : open === 'archive' && page.id !== null ? (
        <ArchivePageDialog
          page={{ ...page, id: page.id }}
          csrfToken={csrfToken}
          onClose={close}
          onDone={reload}
          onReload={reload}
        />
      ) : open === 'delete' && page.id !== null ? (
        <DeletePageDialog
          page={{ ...page, id: page.id }}
          scheduled={page.schedule?.state === 'scheduled'}
          csrfToken={csrfToken}
          onClose={close}
          // The page is gone: back to the list, and the browser's Back does not return to it.
          onDone={() => router.replace(PAGES_PATH)}
          onReload={reload}
        />
      ) : null}
    </>
  );
}
