'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../icons/icon.tsx';
import type { RankedPopup } from './popup-answer.ts';
import { PopupFrame } from './promo-popup.tsx';
import { POPUP_PREVIEW_PATH } from './preview-path.ts';
import type { PreviewOffer } from './preview-read.ts';
import { SignUpPreview, type SignUpPreviewEnd } from './sign-up-preview.tsx';

/**
 * Takes the one-time token out of the address once the page is drawn: it is spent, so the address
 * bar, the history and later reads of `location` see the route alone (as the page preview does).
 */
export function ForgetPopupPreviewToken() {
  useEffect(() => {
    if (window.location.search !== '') {
      window.history.replaceState(window.history.state, '', POPUP_PREVIEW_PATH);
    }
  }, []);
  return null;
}

/** The offer states buyers do not see the popup in, or a sign-up form only without its discount. */
const OFFER_NOTES = ['hidden', 'missing', 'unavailable'] as const;

/**
 * A previewed popup over a real page of the site (popup upgrade PR 2.3): the popup buyers get
 * (`PopupFrame`), open at once and again as often as asked. No memory, schedule, other panel or
 * count takes part, and its button stays here and says where it leads. The strip in the page says
 * this is a preview and what buyers do not get. A sign-up form can be walked through to its end
 * (./sign-up-preview.tsx), and sends nothing.
 */
export function PopupPreviewStage({
  popup,
  offer,
  pageMissing,
}: {
  readonly popup: RankedPopup;
  readonly offer: PreviewOffer;
  readonly pageMissing: boolean;
}) {
  const t = useTranslations('popup-preview');
  // The popup sits beside the page frame, as on every page: a modal makes the frame inert.
  const [host, setHost] = useState<Element | null>(null);
  const [open, setOpen] = useState(true);
  const [pressed, setPressed] = useState(false);
  const [ended, setEnded] = useState<SignUpPreviewEnd>('closed');

  useEffect(() => {
    setHost(document.querySelector('.page') ?? document.body);
  }, []);

  const close = () => {
    setPressed(false);
    setOpen(false);
  };
  // The button leaves neither the preview nor a count: it only says where a buyer would go.
  const used = (event: MouseEvent) => {
    event.preventDefault();
    setPressed(true);
    setOpen(false);
  };
  const note = OFFER_NOTES.find((state) => state === offer);

  return (
    <>
      <ForgetPopupPreviewToken />
      <div className="page-preview-bar" role="status" aria-label={t('label')}>
        <p className="ac-note">
          <Icon name="info" />
          <span>
            <strong>{t('label')}</strong> · {t('only-you')}
          </span>
        </p>
        {pageMissing ? (
          <p className="ac-note ac-warn">
            <Icon name="info" />
            <span>{t('page-missing')}</span>
          </p>
        ) : null}
        {note === undefined ? null : (
          <p className="ac-note ac-warn">
            <Icon name="info" />
            <span>{t('signUp' in popup ? `sign-up.offer.${note}` : `offer.${note}`)}</span>
          </p>
        )}
        {open ? null : (
          <p className="ac-note">
            <Icon name="info" />
            <span>
              {'signUp' in popup
                ? t(ended === 'closed' ? 'closed' : `sign-up.${ended}`)
                : pressed && popup.href !== undefined
                  ? t(popup.design === undefined ? 'leads-to' : 'picture-leads-to', {
                      path: popup.href,
                    })
                  : t('closed')}{' '}
              <button className="lnk" type="button" onClick={() => setOpen(true)}>
                {t('show-again')}
              </button>
            </span>
          </p>
        )}
      </div>
      {open && host !== null
        ? createPortal(
            'signUp' in popup ? (
              <SignUpPreview
                view={popup}
                onEnd={(end) => {
                  setEnded(end);
                  setOpen(false);
                }}
              />
            ) : (
              <PopupFrame
                view={popup}
                onClose={close}
                onUse={used}
                onUseInNewTab={(event) => {
                  if (event.button === 1) used(event);
                }}
              />
            ),
            host,
          )
        : null}
    </>
  );
}
