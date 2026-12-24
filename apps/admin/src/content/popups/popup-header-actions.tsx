'use client';

import { Button, Menu, toast, type MenuItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useId, useState, type ReactNode } from 'react';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { usePopupCommand } from './popup-commands.ts';
import { CommandProblemView, PopupConfirmDialog } from './popup-dialogs.tsx';
import { PopupReviewDialog } from './popup-review-dialog.tsx';
import { isServed, popupPath, type PopupDetail, type PopupGates } from './popup-types.ts';

/** Which dialog the editor header has open, if any. */
type ConfirmAsk = 'pause' | 'resume' | 'duplicate' | 'archive' | 'approve' | null;

/** Which commands the header offers for a popup in this state, for a holder of these keys. */
export function actionsFor(popup: PopupDetail, gates: PopupGates) {
  const archived = popup.status === 'archived';
  return {
    submit: gates.edit && !archived && popup.draft !== null && !popup.pending,
    review: gates.approve && !archived && popup.pending && popup.draft !== null,
    pause: gates.pause && isServed(popup.status),
    resume: gates.approve && popup.status === 'paused',
    /** An archived popup too: the copy is a new draft. */
    duplicate: gates.edit,
    archive: gates.edit && !archived,
  };
}

/**
 * The buttons at the top of a popup's editor: Send for approval, Review (a platform admin, for a
 * popup that is waiting) and the More menu with Pause, Resume…, Duplicate… and Archive…. A control is absent
 * without its key; the API checks every command again.
 */
export function PopupHeaderActions({
  popup,
  gates,
  csrfToken,
  zone,
  categories,
  marketId,
  unsaved,
  startReview,
  preview,
  onChange,
  onDone,
}: {
  readonly popup: PopupDetail;
  readonly gates: PopupGates;
  readonly csrfToken: string;
  readonly zone: string;
  /** The buyer site's tree, held by the editor: the names of the categories a page names. */
  readonly categories: SiteCategories;
  /** The Market whose library holds the pictures the review shows. */
  readonly marketId: string;
  /** The form has changes that are not saved to the draft yet. */
  readonly unsaved: boolean;
  /** Open the approval dialog at once (the list's Review link). */
  readonly startReview: boolean;
  /** The editor's Preview button, first in the row; it needs the form. */
  readonly preview: ReactNode;
  readonly onChange: (detail: PopupDetail) => void;
  /** Said once a command has worked. */
  readonly onDone: (message: string) => void;
}) {
  const t = useTranslations('content.popups.actions');
  const router = useRouter();
  const whyId = useId();
  const can = actionsFor(popup, gates);
  const [asking, setAsking] = useState<ConfirmAsk>(startReview && can.review ? 'approve' : null);
  const submit = usePopupCommand(csrfToken);
  const name = popup.internalName;

  async function send() {
    const detail = await submit.run(popup.id, 'submit');
    if (detail === null) return;
    onChange(detail);
    onDone(t('done.submit', { name }));
  }

  const finished = (kind: 'pause' | 'resume' | 'archive' | 'approve') => (detail: PopupDetail) => {
    setAsking(null);
    onChange(detail);
    onDone(t(`done.${kind}`, { name }));
  };
  const stale = () => router.refresh();
  function duplicated(copy: PopupDetail) {
    setAsking(null);
    toast.flash('success', t('done.duplicate', { name }));
    router.push(popupPath(copy.id));
  }

  const items: MenuItem[] = [];
  if (can.pause) items.push({ id: 'pause', label: t('pause'), onSelect: () => setAsking('pause') });
  if (can.resume) {
    items.push({ id: 'resume', label: t('resume'), onSelect: () => setAsking('resume') });
  }
  if (can.duplicate) {
    items.push({
      id: 'duplicate',
      label: t('duplicate'),
      ...(unsaved ? { disabled: true, reason: t('duplicate-unsaved') } : {}),
      onSelect: () => setAsking('duplicate'),
    });
  }
  if (can.archive) {
    items.push({
      id: 'archive',
      label: t('archive'),
      tone: 'critical',
      onSelect: () => setAsking('archive'),
    });
  }

  const confirm = (kind: 'pause' | 'resume' | 'duplicate' | 'archive', allowed: boolean) =>
    allowed ? (
      <PopupConfirmDialog
        kind={kind}
        open={asking === kind}
        popup={{ id: popup.id, name }}
        csrfToken={csrfToken}
        onClose={() => setAsking(null)}
        onDone={kind === 'duplicate' ? duplicated : finished(kind)}
        onStale={stale}
      />
    ) : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {preview}
        {can.review ? (
          <Button
            variant={popup.ownDraft ? 'secondary' : 'primary'}
            onClick={() => setAsking('approve')}
          >
            {t('review')}
          </Button>
        ) : null}
        {can.submit ? (
          <Button
            variant={can.review ? 'secondary' : 'primary'}
            loading={submit.pending}
            disabled={unsaved}
            aria-describedby={unsaved ? whyId : undefined}
            onClick={() => void send()}
          >
            {t('submit')}
          </Button>
        ) : null}
        {items.length === 0 ? null : <Menu label={t('more')} items={items} />}
      </div>
      {can.submit && unsaved ? (
        <p id={whyId} className="m-0 basis-full text-sm text-fg-muted sm:text-end">
          {t('submit-unsaved')}
        </p>
      ) : null}
      {submit.problem === null ? null : (
        <div className="basis-full">
          <CommandProblemView problem={submit.problem} />
        </div>
      )}
      {confirm('pause', can.pause)}
      {confirm('resume', can.resume)}
      {confirm('duplicate', can.duplicate)}
      {confirm('archive', can.archive)}
      {can.review ? (
        <PopupReviewDialog
          open={asking === 'approve'}
          popup={popup}
          zone={zone}
          categories={categories}
          marketId={marketId}
          csrfToken={csrfToken}
          onClose={() => setAsking(null)}
          onDone={finished('approve')}
          onStale={stale}
        />
      ) : null}
    </>
  );
}
