'use client';

import { Banner, Button, CheckboxRow, Dialog } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import { shortInstantInZone } from '../../shared/format.ts';
import { languageName } from '../../shared/intl.ts';
import type { SiteCategories } from '../../shared/picker/site-category-picker-field.tsx';
import { pictureUrlOf } from '../sliders/slider-tools.ts';
import { artLanguages, draftToApprove } from './popup-changes.ts';
import { usePopupCommand } from './popup-commands.ts';
import { CommandProblemView } from './popup-dialogs.tsx';
import { PopupOfferState } from './popup-offer.tsx';
import { savedSubject } from './popup-preview-subject.ts';
import { PopupPreviewWindow } from './popup-preview-window.tsx';
import { PopupReviewChanges } from './popup-review-changes.tsx';
import {
  popupOfferKey,
  type PopupDetail,
  type PopupPicture,
  type SignUpArt,
} from './popup-types.ts';

/**
 * Review the draft an editor sent (storefront.popup.approve): who sent it, what it changes against
 * the approved version, its preview and what the system checks, then Approve. An admin who saved a
 * version since the last approval or sent the draft can read it all; Approve is then off with the
 * reason, as the API refuses it. A finding of the checks comes back as the answer to the approval
 * and the draft stays unapproved. `versionNo` goes with the request: if the editor changed the draft
 * meanwhile, it is refused.
 */
export function PopupReviewDialog({
  open,
  popup,
  zone,
  categories,
  marketId,
  csrfToken,
  onClose,
  onDone,
  onStale,
}: {
  readonly open: boolean;
  readonly popup: PopupDetail;
  readonly zone: string;
  /** The buyer site's tree, held by the editor: the names of the categories a page names. */
  readonly categories: SiteCategories;
  /** The Market whose library holds the pictures of a picture-only popup. */
  readonly marketId: string;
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
  const [wordless, setWordless] = useState(false);
  const [sureError, setSureError] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const checksId = useId();
  const sureErrorId = useId();
  const whyOffId = useId();
  const own = popup.ownDraft;
  const draft = draftToApprove(popup);
  const signUp = draft?.content?.layout === 'sign-up';
  // The topic Sign-up forms for guests of Adviser answers: the API refuses the approval while it is off.
  const off = signUp && popup.signUpForms === false;
  const art = draft?.content?.art ?? null;
  // Only a person can see that a picture sent without its words has none.
  const askWordless =
    art !== null && artLanguages(art).some(([, { description }]) => description === null);
  const design = draft?.content?.picture ?? null;
  const draftRef = draft?.content?.offer ?? null;
  const draftOffer = draftRef === null ? undefined : popup.offers[popupOfferKey(draftRef)];

  useEffect(() => {
    if (!open) {
      reset();
      setSure(false);
      setWordless(false);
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
    if (!sure || (askWordless && !wordless)) {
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
        size="form"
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
              <Button
                loading={command.pending}
                softDisabled={own || off || draft === null}
                aria-describedby={own || off ? whyOffId : undefined}
                onClick={() => void approve()}
              >
                {t('action')}
              </Button>
            </>
          )
        }
        actionsNote={
          (own || off) && !stale ? (
            <span id={whyOffId}>{t(own ? 'own' : 'sign-up-off-note')}</span>
          ) : null
        }
      >
        {draft === null ? (
          <Banner tone="info">{t('no-draft')}</Banner>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm">
              {t('sent', {
                version: draft.versionNo,
                named: popup.submittedBy?.displayName == null ? 'no' : 'yes',
                name: popup.submittedBy?.displayName ?? '',
                when: shortInstantInZone(draft.createdAt, locale, zone),
              })}
            </p>
            <p className="text-sm">
              {t(draft.noEnd === true ? 'window-no-end' : 'window', {
                from: shortInstantInZone(draft.startsAt, locale, zone),
                to: shortInstantInZone(draft.endsAt, locale, zone),
                zone,
              })}{' '}
              {draft.endsWithOffer ? t('ends-with-offer') : null}
            </p>
            {design === null ? null : <PopupReviewPictures picture={design} marketId={marketId} />}
            {art === null ? null : (
              <PopupReviewArt
                art={art}
                marketId={marketId}
                phones={draft.targeting?.devices !== 'desktop'}
                offer={
                  draftRef === null
                    ? null
                    : draftOffer?.offerText == null
                      ? 'unknown'
                      : `${draftOffer.offerText}. ${draftOffer.terms ?? ''}`
                }
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3">
              <div className="min-w-0 text-sm wrap-anywhere">
                <p dir="auto" className="font-medium text-fg">
                  {draft.content?.headline ?? design?.description ?? popup.internalName}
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
            <PopupReviewChanges
              popup={popup}
              zone={zone}
              categories={categories}
              csrfToken={csrfToken}
            />
            {draftOffer === undefined ? null : (
              <PopupOfferState
                view={draftOffer}
                zone={zone}
                signUp={signUp}
                changed={popup.signUpOfferChanged === true}
              />
            )}
            <section aria-labelledby={checksId} className="flex flex-col gap-2">
              <h3 id={checksId} className="text-sm font-semibold text-fg">
                {t('checks')}
              </h3>
              <p className="text-sm">{t('checks-body')}</p>
              {signUp ? <p className="text-sm">{t('checks-sign-up')}</p> : null}
            </section>
            {signUp ? (
              <Banner tone="attention" title={t(off ? 'sign-up-off-title' : 'sign-up-first-title')}>
                {t(off ? 'sign-up-off-body' : 'sign-up-first-body')}
              </Banner>
            ) : null}
            {own || off ? null : (
              <div className="flex flex-col gap-1">
                {askWordless ? (
                  <CheckboxRow
                    label={t('confirm-wordless')}
                    checked={wordless}
                    aria-invalid={sureError && !wordless ? true : undefined}
                    aria-describedby={sureError && !wordless ? sureErrorId : undefined}
                    onChange={(event) => {
                      setWordless(event.target.checked);
                      setSureError(false);
                    }}
                  />
                ) : null}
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
                {sureError ? (
                  <p id={sureErrorId} role="alert" className="ps-7 text-sm text-critical-fg">
                    {t(askWordless ? 'confirm-needed-all' : 'confirm-needed')}
                  </p>
                ) : null}
              </div>
            )}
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

/**
 * The pictures of a sign-up form in every language, each with the words a screen reader says: the
 * approver may read only some of the languages, but sees that none was left out.
 */
function PopupReviewArt({
  art,
  marketId,
  phones,
  offer,
}: {
  readonly art: SignUpArt;
  readonly marketId: string;
  /** The form shows on phones at all. */
  readonly phones: boolean;
  /** The discount the pictures may promise, with its terms; null: none. */
  readonly offer: 'unknown' | (string & {}) | null;
}) {
  const t = useTranslations('content.popups.dialog.approve');
  const tr = useTranslations('content.popups.review');
  const locale = useLocale();
  const id = useId();
  const url = (ref: string, size: 'mobile-small' | 'desktop-small') =>
    pictureUrlOf(ref, new Map(), marketId, size);
  return (
    <div className="flex flex-col gap-3">
      {artLanguages(art).map(([code, { desktop, phone, description }]) => {
        const alt = description ?? '';
        const key = code ?? 'main';
        return (
          <section
            key={key}
            aria-labelledby={`${id}-${key}`}
            className="flex min-w-0 flex-col gap-2 rounded-md border border-line p-3"
          >
            <h3 id={`${id}-${key}`} className="m-0 text-sm font-semibold text-fg">
              {code === null ? tr('main-language') : languageName(code, locale)}
            </h3>
            <div className="flex min-w-0 flex-wrap items-start gap-4">
              <figure className="m-0 min-w-0 flex-[1_1_9rem]">
                <img
                  src={url(desktop.ref, 'mobile-small')}
                  alt={alt}
                  className="h-auto w-full rounded-md bg-muted"
                />
                <figcaption className="mt-1 text-sm text-fg-muted">
                  {t('picture-desktop')}
                </figcaption>
              </figure>
              {phone === null ? (
                <p className="m-0 flex-[2_1_14rem] text-sm text-fg-muted">
                  {t(phones ? 'art-no-phone' : 'art-desktop-only')}
                </p>
              ) : (
                <figure className="m-0 min-w-0 flex-[2_1_14rem]">
                  <img
                    src={url(phone.ref, 'desktop-small')}
                    alt={alt}
                    className="h-auto w-full rounded-md bg-muted"
                  />
                  <figcaption className="mt-1 text-sm text-fg-muted">
                    {t('picture-phone')}
                  </figcaption>
                </figure>
              )}
            </div>
            <p dir="auto" className="m-0 text-sm text-fg wrap-anywhere">
              {description ?? t('art-wordless')}
            </p>
          </section>
        );
      })}
      <p className="m-0 text-sm text-fg">
        {offer === null
          ? t('art-words')
          : offer === 'unknown'
            ? t('art-words-offer-unknown')
            : t('art-words-offer', { offer })}
      </p>
    </div>
  );
}

/** The pictures that are the whole popup, large enough to read the words on them. */
function PopupReviewPictures({
  picture,
  marketId,
}: {
  readonly picture: PopupPicture;
  readonly marketId: string;
}) {
  const t = useTranslations('content.popups.dialog.approve');
  const url = (ref: string, size: 'popup' | 'mobile-small') =>
    pictureUrlOf(ref, new Map(), marketId, size);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-start gap-4">
        <figure className="m-0 min-w-0 flex-[2_1_16rem]">
          <img
            src={url(picture.desktop.ref, 'popup')}
            alt={picture.description}
            className="h-auto w-full rounded-md bg-muted"
          />
          <figcaption className="mt-1 text-sm text-fg-muted">
            {picture.phone === null ? t('picture-both') : t('picture-desktop')}
          </figcaption>
        </figure>
        {picture.phone === null ? null : (
          <figure className="m-0 min-w-0 flex-[1_1_9rem]">
            <img
              src={url(picture.phone.ref, 'mobile-small')}
              alt={picture.description}
              className="h-auto w-full rounded-md bg-muted"
            />
            <figcaption className="mt-1 text-sm text-fg-muted">{t('picture-phone')}</figcaption>
          </figure>
        )}
      </div>
      <p className="m-0 text-sm text-fg">{t('picture-words')}</p>
    </div>
  );
}
