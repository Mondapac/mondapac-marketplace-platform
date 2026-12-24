'use client';

import { Banner, Button, CheckboxRow, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import type { CommandProblem } from './popup-commands.ts';
import { usePopupCommand } from './popup-commands.ts';
import { PopupOfferState } from './popup-offer.tsx';
import { popupOfferKey, type PopupCommand, type PopupDetail } from './popup-types.ts';
import { savedSubject } from './popup-preview-subject.ts';
import { PopupPreviewWindow } from './popup-preview-window.tsx';

/** The refusal of a command as a banner. */
export function CommandProblemView({ problem }: { readonly problem: CommandProblem }) {
  const t = useTranslations('content.popups.dialog');
  return <Banner tone="critical">{t(`problem.${problem.message}`)}</Banner>;
}

/** The commands that only need a yes: each has its own words under `content.popups.dialog.<kind>`. */
export type ConfirmKind = Extract<PopupCommand, 'pause' | 'resume' | 'archive'>;

/**
 * Pause, resume and archive, each behind one confirmation. The panel shows the control only to a
 * holder of the key; the API checks it again.
 */
export function PopupConfirmDialog({
  kind,
  open,
  popup,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly kind: ConfirmKind;
  readonly open: boolean;
  readonly popup: { readonly id: string; readonly name: string };
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: PopupDetail) => void;
  /** The popup changed meanwhile and the dialog was closed: read it again. */
  readonly onStale: () => void;
}) {
  const t = useTranslations('content.popups.dialog');
  const command = usePopupCommand(csrfToken);
  const { reset } = command;
  const values = { name: popup.name };

  // A closed dialog starts clean next time: no old refusal.
  useEffect(() => {
    if (!open) reset();
  }, [open, reset]);

  const stale = command.problem?.stale === true;
  function close() {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  }

  async function confirm() {
    const detail = await command.run(popup.id, kind);
    if (detail !== null) onDone(detail);
  }

  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Dialog
      open={open}
      initialFocus={cancelButton}
      title={t(`${kind}.title`, values)}
      onClose={close}
      actions={
        stale ? (
          <Button onClick={close}>{t('close')}</Button>
        ) : (
          <>
            <Button
              ref={cancelButton}
              variant="secondary"
              onClick={close}
              disabled={command.pending}
            >
              {t('cancel')}
            </Button>
            <Button
              variant={kind === 'resume' ? 'primary' : 'destructive-solid'}
              loading={command.pending}
              onClick={() => void confirm()}
            >
              {t(`${kind}.action`)}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-3">
        <p>{t(`${kind}.body`, values)}</p>
        {command.problem === null ? null : <CommandProblemView problem={command.problem} />}
      </div>
    </Dialog>
  );
}

/**
 * Approve the draft an editor sent (storefront.popup.approve, a platform admin who is not the one
 * who saved or sent it). It shows the draft as buyers would see it and what the system checks when
 * the draft is approved; a finding comes back as the answer to the approval and the draft stays
 * unapproved. `versionNo` goes with the request: if the editor changed the draft meanwhile, it is
 * refused.
 */
export function PopupApproveDialog({
  open,
  popup,
  zone,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly open: boolean;
  readonly popup: PopupDetail;
  readonly zone: string;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onDone: (detail: PopupDetail) => void;
  readonly onStale: () => void;
}) {
  const t = useTranslations('content.popups.dialog.approve');
  const td = useTranslations('content.popups.dialog');
  const locale = useLocale();
  const command = usePopupCommand(csrfToken);
  const { reset } = command;
  const [sure, setSure] = useState(false);
  const [sureError, setSureError] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const checksId = useId();
  const sureErrorId = useId();
  const draft = popup.draft;
  const draftRef = draft?.content?.offer ?? null;
  const draftOffer = draftRef === null ? undefined : popup.offers[popupOfferKey(draftRef)];

  useEffect(() => {
    if (!open) {
      reset();
      setSure(false);
      setSureError(false);
      setPreviewing(false);
    }
  }, [open, reset]);

  const stale = command.problem?.stale === true;
  function close() {
    if (command.pending) return;
    onClose();
    if (stale) onStale();
  }

  async function approve() {
    if (draft === null) return;
    if (!sure) {
      setSureError(true);
      return;
    }
    const detail = await command.run(popup.id, 'approve', { versionNo: draft.versionNo });
    if (detail !== null) onDone(detail);
  }

  return (
    <>
      <Dialog
        open={open}
        title={t('title', { name: popup.internalName })}
        onClose={close}
        actions={
          stale ? (
            <Button onClick={close}>{td('close')}</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={close} disabled={command.pending}>
                {td('cancel')}
              </Button>
              <Button loading={command.pending} onClick={() => void approve()}>
                {t('action')}
              </Button>
            </>
          )
        }
      >
        {draft === null ? (
          <Banner tone="info">{t('no-draft')}</Banner>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              {t('sent', {
                version: draft.versionNo,
                when: shortInstantInZone(draft.createdAt, locale, zone),
              })}
            </p>
            <p className="text-sm">
              {t('window', {
                from: shortInstantInZone(draft.startsAt, locale, zone),
                to: shortInstantInZone(draft.endsAt, locale, zone),
                zone,
              })}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3">
              <div className="min-w-0 text-sm wrap-anywhere">
                <p dir="auto" className="font-medium text-fg">
                  {draft.content?.headline ?? popup.internalName}
                </p>
                {draftOffer?.offerText == null ? null : (
                  <p dir="auto" className="text-fg">
                    {draftOffer.offerText}
                  </p>
                )}
                {draftOffer?.terms == null ? null : (
                  <p dir="auto" className="text-fg-muted">
                    {draftOffer.terms}
                  </p>
                )}
              </div>
              <Button variant="secondary" onClick={() => setPreviewing(true)}>
                {t('preview')}
              </Button>
            </div>
            {draftOffer === undefined ? null : <PopupOfferState view={draftOffer} zone={zone} />}
            <section aria-labelledby={checksId} className="flex flex-col gap-2">
              <h3 id={checksId} className="text-sm font-semibold text-fg">
                {t('checks')}
              </h3>
              <p className="text-sm">{t('checks-body')}</p>
            </section>
            <div className="flex flex-col gap-1">
              <CheckboxRow
                label={t('confirm')}
                checked={sure}
                aria-invalid={sureError && !sure ? true : undefined}
                aria-describedby={sureError && !sure ? sureErrorId : undefined}
                onChange={(event) => {
                  setSure(event.target.checked);
                  setSureError(false);
                }}
              />
              {sureError && !sure ? (
                <p id={sureErrorId} role="alert" className="ps-7 text-sm text-critical-fg">
                  {t('confirm-needed')}
                </p>
              ) : null}
            </div>
            {command.problem === null ? null : <CommandProblemView problem={command.problem} />}
          </div>
        )}
      </Dialog>
      {open && previewing ? (
        <PopupPreviewWindow
          name={popup.internalName}
          subject={savedSubject(popup)}
          csrfToken={csrfToken}
          onClose={() => setPreviewing(false)}
        />
      ) : null}
    </>
  );
}
