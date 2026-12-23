'use client';

import { Banner, Button, Dialog, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';
import { PagePreview, canPreviewPage, previewVersions } from './page-preview.tsx';
import { archivePath, detailRef, type PageDetail } from './page-types.ts';
import { PublishDialog, type ShowcaseAccess } from './publish-dialog.tsx';
import { STALE_CODES, usePageCommand, useProblemText } from './use-page-command.ts';

/** The address an archived page's URL may send buyers to: a site path (storefront `parseArchive`). */
const REDIRECT_PATTERN = /^\/(?!\/)[A-Za-z0-9/_.~-]*$/u;
export const REDIRECT_MAX = 200;
export const redirectProblem = (value: string): boolean =>
  value !== '' &&
  (value.length > REDIRECT_MAX || !REDIRECT_PATTERN.test(value) || value.split('/').includes('..'));

/** Whether the page has a draft a platform administrator may put in front of buyers. */
export const canPublishPage = (page: PageDetail): boolean =>
  page.status !== 'archived' &&
  page.editLevel !== 'locked' &&
  page.hasDraft &&
  page.draft.versionNo !== null &&
  page.draft.updatedAt !== null;

/** Only a landing page is archived; a system page of the app is not. */
export const canArchivePage = (page: PageDetail): boolean =>
  page.kind === 'dynamic' && page.status !== 'archived' && page.id !== null;

type Action = 'publish' | 'archive';

const NO_SHOWCASE_ACCESS: ShowcaseAccess = { read: false, publish: false };

/**
 * Preview, Publish and Archive. Preview needs only the read permission (page editor PR 1.1);
 * Publish and Archive are the two changes only a platform administrator may make (their keys are
 * protected). Each asks first, says what buyers will see, and refuses nothing itself: the API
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
}: {
  readonly page: PageDetail;
  readonly canPublish: boolean;
  readonly canArchive: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  /** The showcase keys: read lists the page's showcases, publish ticks them to go live too. */
  readonly showcases?: ShowcaseAccess;
}) {
  const t = useTranslations('content.pages.actions');
  const router = useRouter();
  const problemText = useProblemText();
  const command = usePageCommand(csrfToken);
  const [open, setOpen] = useState<Action | null>(null);
  const [redirect, setRedirect] = useState('');
  const [touched, setTouched] = useState(false);
  const hintId = useId();

  const showPublish = canPublish && page.status !== 'archived';
  const showArchive = canArchive && canArchivePage(page);
  const showPreview = canPreviewPage(page) && previewVersions(page).length > 0;
  if (!showPublish && !showArchive && !showPreview) return null;
  // A legal page needs a second person (john's Q5): not an admin who changed its draft.
  const ownLegalDraft = page.legal === true && page.draft.editedByYou === true;
  const publishable = canPublishPage(page) && !ownLegalDraft;
  const ref = detailRef(page);
  const redirectBad = redirectProblem(redirect.trim());

  function close() {
    command.reset();
    setOpen(null);
    setRedirect('');
    setTouched(false);
  }

  async function archive() {
    const body = redirect.trim() === '' ? {} : { redirectTo: redirect.trim() };
    const result = await command.run('POST', archivePath(ref), body);
    if (result === null) return;
    if (!result.ok) return;
    toast.success(t('archived'));
    close();
    // The page is read again: the tabs start from what the API now holds.
    router.refresh();
  }

  const problem = command.problem;
  const stale =
    problem !== null &&
    (STALE_CODES.has(problem.code) || problem.code === 'storefront.draft-changed');

  return (
    <>
      <div className="mb-1 flex flex-wrap items-center gap-2">
        {showArchive ? (
          <Button
            variant="secondary"
            onClick={() => {
              command.reset();
              setOpen('archive');
            }}
          >
            {t('archive')}
          </Button>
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
        {showPublish && !publishable ? (
          <p id={hintId} className="basis-full text-sm text-fg-muted">
            {ownLegalDraft ? t('legal-own-draft') : t('nothing-to-publish')}
          </p>
        ) : null}
      </div>
      {open === 'publish' ? (
        <PublishDialog
          page={page}
          csrfToken={csrfToken}
          showcases={showcases}
          zone={zone}
          onClose={close}
        />
      ) : open === 'archive' ? (
        <Dialog
          open
          title={t('archive-title')}
          onClose={close}
          actions={
            <>
              <Button variant="secondary" onClick={close}>
                {t('cancel')}
              </Button>
              {stale ? (
                <Button
                  onClick={() => {
                    close();
                    router.refresh();
                  }}
                >
                  {t('reload')}
                </Button>
              ) : (
                <Button
                  variant="destructive-solid"
                  loading={command.pending}
                  onClick={() => {
                    setTouched(true);
                    if (!redirectBad) void archive();
                  }}
                >
                  {t('archive-confirm')}
                </Button>
              )}
            </>
          }
        >
          <div className="flex flex-col gap-3">
            {problem === null ? null : <Banner tone="critical">{problemText(problem)}</Banner>}
            <p>{t('archive-body', { path: page.path })}</p>
            <TextField
              label={t('redirect')}
              value={redirect}
              autoComplete="off"
              placeholder="/offers"
              help={t('redirect-help')}
              error={touched && redirectBad ? t('redirect-bad') : undefined}
              onChange={(event) => setRedirect(event.target.value)}
            />
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
