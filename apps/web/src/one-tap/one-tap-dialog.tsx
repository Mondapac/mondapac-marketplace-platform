'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useEffect, useId, useLayoutEffect, useRef } from 'react';
import { useLegalLinks } from '../account/legal-links.tsx';
import { useDialog } from '../account/use-dialog.ts';
import { Icon } from '../icons/icon.tsx';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { useStore } from '../shell/store-context.tsx';

export type OneTapProblem =
  'expired' | 'failed' | 'throttled' | 'account-disabled' | 'not-configured';

export type OneTapStep =
  /** Nobody has an account with this address yet. */
  | {
      readonly at: 'confirm';
      readonly email: string;
      readonly busy: boolean;
      readonly problem: OneTapProblem | null;
    }
  /** Somebody has: they log in their usual way once, then connect Google. */
  | { readonly at: 'link'; readonly email: string | null }
  | { readonly at: 'problem'; readonly why: OneTapProblem };

/**
 * Our own window after a press in Google's (guest sign-up PR 4.1c), in the look of the sign-up form.
 * The keyboard starts at the title. Esc and the close button are "Not now"; a press beside the window
 * does nothing, because the buyer has just pressed Google's window and may press again.
 */
export function OneTapDialog({
  step,
  onClose: close,
  onCreate,
  onLogIn,
}: {
  readonly step: OneTapStep;
  readonly onClose: () => void;
  readonly onCreate: () => void;
  readonly onLogIn: () => void;
}) {
  const t = useTranslations('account.auth.one-tap');
  const tgoogle = useTranslations('account.auth.google');
  const tcode = useTranslations('account.auth.code');
  const { setDialogOpen } = useStore();
  const legalLinks = useLegalLinks(true);
  const id = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  // The dialog's keyboard is set up once; it closes with what is known when it is asked to.
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });

  // The page behind is inert and does not scroll, and the assistant bubble hides (as the popup).
  useEffect(() => {
    document.documentElement.dataset.popup = 'open';
    setDialogOpen(true);
    return () => {
      delete document.documentElement.dataset.popup;
      setDialogOpen(false);
    };
  }, [setDialogOpen]);
  useDialog(
    true,
    () => latestClose.current(),
    panel,
    () => title.current,
  );
  const shown = useRef(step.at);
  useLayoutEffect(() => {
    if (shown.current === step.at) return;
    shown.current = step.at;
    title.current?.focus({ preventScroll: true });
  }, [step.at]);

  const words = (why: OneTapProblem) =>
    why === 'throttled'
      ? tcode('problem.throttled')
      : why === 'expired' || why === 'failed'
        ? t(why)
        : tgoogle(why);
  const address = (chunks: React.ReactNode) => <bdi dir="ltr">{chunks}</bdi>;

  return (
    <div className="pu-scrim pu-form">
      <div
        className="pu-dialog pu-sign"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={`${id}-text`}
      >
        <button className="iconbtn pu-x" type="button" aria-label={t('close')} onClick={close}>
          <Icon name="close" />
        </button>
        <div className="pu-scroll">
          <div className="pu-text">
            <h2 id={`${id}-title`} ref={title} tabIndex={-1}>
              {t(
                step.at === 'problem' && step.why === 'expired'
                  ? 'expired-title'
                  : `${step.at}-title`,
              )}
            </h2>
            <p className="pu-sent" id={`${id}-text`}>
              {step.at === 'confirm'
                ? t.rich('confirm-text', { address, email: step.email })
                : step.at === 'problem'
                  ? step.why === 'throttled'
                    ? t('throttled')
                    : words(step.why)
                  : step.email === null
                    ? tgoogle('link-required')
                    : t.rich('link-text', { address, email: step.email })}
            </p>
          </div>
          <div className="ac-f">
            {step.at === 'confirm' ? (
              <>
                <p className="legal">
                  {tcode.rich('welcome.agree', legalLinks)}
                  <EnglishOnlyLinks />
                </p>
                {step.problem === null ? null : (
                  <p className="ac-note ac-warn" role="alert">
                    <Icon name="info" />
                    {/* What waits is still there, so here it is worth a second press. */}
                    <span>
                      {step.problem === 'failed' ? tcode('problem.failed') : words(step.problem)}
                    </span>
                  </p>
                )}
                {/* Not `disabled`: the pressed button keeps the keyboard while it waits. */}
                <button
                  className="btn"
                  type="button"
                  aria-disabled={step.busy || undefined}
                  onClick={onCreate}
                >
                  {step.busy ? tcode('welcome.creating') : tcode('welcome.submit')}
                </button>
              </>
            ) : step.at === 'link' || step.why !== 'account-disabled' ? (
              <button className="btn" type="button" onClick={onLogIn}>
                {t(step.at === 'link' ? 'log-in' : 'other-way')}
              </button>
            ) : (
              <Link className="btn" href="/help/contact" onClick={close}>
                {t('support')}
              </Link>
            )}
            <button className="pu-no" type="button" onClick={close}>
              {t(step.at === 'problem' ? 'close' : 'not-now')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
