'use client';

import { Banner, Button, ConfirmAction, Dialog, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { archivePath, pageApiPath, type PageSummary } from './page-types.ts';
import { STALE_CODES, usePageCommand, useProblemText } from './use-page-command.ts';

/** The address an archived page's URL may send buyers to: a site path (storefront `parseArchive`). */
const REDIRECT_PATTERN = /^\/(?!\/)[A-Za-z0-9/_.~-]*$/u;
export const REDIRECT_MAX = 200;
export const redirectProblem = (value: string): boolean =>
  value !== '' &&
  (value.length > REDIRECT_MAX || !REDIRECT_PATTERN.test(value) || value.split('/').includes('..'));

/** Only a landing page is archived; a system page of the app is not. */
export const canArchivePage = (page: PageSummary): boolean =>
  page.kind === 'dynamic' && page.status !== 'archived' && page.id !== null;

/**
 * Only a landing page buyers never saw is deleted, archived or not: publishing always leaves a
 * published version, so a page without a publish time was never published. The API judges it again.
 */
export const canDeletePage = (page: PageSummary): boolean =>
  page.kind === 'dynamic' && page.id !== null && page.publishedAt === null;

interface RemoveDialogProps {
  readonly page: PageSummary & { readonly id: string };
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** The change went through; the caller closes the dialog and reads what it shows again. */
  readonly onDone: () => void;
  /** The page is not what the caller shows any more: close and read it again. */
  readonly onReload: () => void;
}

/** Archive a landing page, from its editor or its row in the Pages list; asks for a redirect. */
export function ArchivePageDialog({
  page,
  csrfToken,
  onClose,
  onDone,
  onReload,
}: RemoveDialogProps) {
  const t = useTranslations('content.pages.actions');
  const problemText = useProblemText();
  const { pending, problem, run } = usePageCommand(csrfToken);
  const [redirect, setRedirect] = useState('');
  const [touched, setTouched] = useState(false);
  const target = redirect.trim();
  const redirectBad = redirectProblem(target);
  const stale = problem !== null && STALE_CODES.has(problem.code);

  async function archive() {
    const result = await run(
      'POST',
      archivePath(page.id),
      target === '' ? {} : { redirectTo: target },
    );
    if (result === null || !result.ok) return;
    toast.success(t('archived'));
    onDone();
  }

  return (
    <Dialog
      open
      title={t('archive-title', { title: page.title })}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          {stale ? (
            <Button onClick={onReload}>{t('reload')}</Button>
          ) : (
            <Button
              variant="destructive-solid"
              loading={pending}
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
  );
}

/** Refusals that no second try changes: the page has to be read again first. */
const DELETE_REFUSALS: Readonly<Record<string, string>> = {
  'storefront.page-published': 'delete-published',
  'storefront.page-scheduled': 'delete-scheduled',
  'storefront.page-not-found': 'delete-gone',
};

/** Delete for good a landing page that was never published: its title is typed to confirm. */
export function DeletePageDialog({
  page,
  scheduled = false,
  csrfToken,
  onClose,
  onDone,
  onReload,
}: RemoveDialogProps & {
  /** The editor knows a publish is waiting: said before the title is typed. */
  readonly scheduled?: boolean;
}) {
  const t = useTranslations('content.pages.actions');
  const problemText = useProblemText();
  const { pending, problem, run } = usePageCommand(csrfToken);
  const refusal = problem === null ? undefined : DELETE_REFUSALS[problem.code];
  const error = scheduled
    ? t('delete-scheduled')
    : problem === null
      ? null
      : refusal === undefined
        ? problemText(problem)
        : t(refusal);

  async function remove() {
    const result = await run('DELETE', pageApiPath(page.id));
    if (result === null || !result.ok) return;
    toast.success(t('deleted'));
    onDone();
  }

  return (
    <ConfirmAction
      open
      level={3}
      title={t('delete-title', { title: page.title })}
      body={
        <p className="m-0">
          {t(page.status === 'archived' ? 'delete-body-archived' : 'delete-body', {
            path: page.path,
          })}
        </p>
      }
      rowName={page.title}
      typeLabel={t('delete-type')}
      confirmLabel={t('delete-confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      confirmDisabled={scheduled || refusal !== undefined}
      error={error}
      onConfirm={() => void remove()}
      // After such a refusal the page or the list behind the dialog is out of date.
      onCancel={refusal === undefined ? onClose : onReload}
    />
  );
}
