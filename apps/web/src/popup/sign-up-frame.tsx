'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { CodeBoxes } from '../account/code-boxes.tsx';
import { AcField } from '../account/fields.tsx';
import { useDialog } from '../account/use-dialog.ts';
import { Icon } from '../icons/icon.tsx';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { PopupSignUp } from './popup-answer.ts';

export type SignUpStep = 'email' | 'code' | 'welcome';

/** What a step says went wrong: an address that is not one, or a wrong code with the tries left. */
export type SignUpProblem =
  | { readonly kind: 'email-invalid' }
  | { readonly kind: 'format' }
  | { readonly kind: 'invalid'; readonly attemptsLeft: number };

/** A pull of the sheet this far closes it (as the other popups). */
const DRAG_CLOSE_PX = 80;

// The form stays open while these are read, so they open beside it.
const legalLinks = {
  terms: (chunks: ReactNode) => (
    <Link href="/terms" target="_blank" rel="noopener">
      {chunks}
    </Link>
  ),
  privacy: (chunks: ReactNode) => (
    <Link href="/privacy" target="_blank" rel="noopener">
      {chunks}
    </Link>
  ),
};

/**
 * The sign-up form as a popup (guest sign-up PR 1.1): the admin's title, text and benefits over an
 * email field, then the emailed code and the Welcome step, all in one window. This is its look and
 * its keyboard only: it sends nothing and remembers nothing. Which step it is on and what each
 * button does come from outside, so the admin's preview walks through it without an email.
 *
 * Every step names the dialog with its own title and starts there. Once an email is on its way a
 * press beside the window or a pull does nothing: only the close button and Esc close it.
 */
export function SignUpFrame({
  view,
  step,
  email: sentTo,
  problem,
  resendIn,
  note,
  onClose: close,
  onEmail,
  onCode,
  onEdit,
  onChangeEmail,
  onUsePassword,
  onCreate,
}: {
  readonly view: PopupSignUp;
  readonly step: SignUpStep;
  /** The address the code went to. */
  readonly email: string;
  readonly problem: SignUpProblem | null;
  /** Seconds until a new code can be asked for. */
  readonly resendIn: number;
  /** A line under the step. */
  readonly note?: ReactNode;
  readonly onClose: () => void;
  readonly onEmail: (email: string) => void;
  readonly onCode: (digits: string) => void;
  /** Something was typed: what went wrong before is over. */
  readonly onEdit: () => void;
  readonly onChangeEmail: () => void;
  readonly onUsePassword: () => void;
  readonly onCreate: (answer: { readonly firstName: string; readonly marketing: boolean }) => void;
}) {
  const tform = useTranslations('popup.sign-up');
  const tcode = useTranslations('account.auth.code');
  const { setDialogOpen } = useStore();
  const id = useId();
  const panel = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const drag = useRef<number | null>(null);
  const [dragged, setDragged] = useState(0);
  const [email, setEmail] = useState('');
  const [digits, setDigits] = useState('');
  const [firstName, setFirstName] = useState('');
  const [marketing, setMarketing] = useState(false);
  const closable = step === 'email';

  // The page behind is inert and does not scroll, and the assistant bubble hides (as `PopupFrame`).
  useEffect(() => {
    document.documentElement.dataset.popup = 'open';
    setDialogOpen(true);
    return () => {
      delete document.documentElement.dataset.popup;
      setDialogOpen(false);
    };
  }, [setDialogOpen]);
  // Not the field: a phone would open its keyboard over a window nobody asked for.
  useDialog(true, close, panel, () => title.current);
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    // The digits belong to the code of one address.
    setDigits('');
    title.current?.focus({ preventScroll: true });
    title.current?.closest('.pu-scroll')?.scrollTo?.({ top: 0 });
  }, [step]);
  // What went wrong is put right in the first field; a wrong code is typed again from the start.
  useEffect(() => {
    if (problem === null) return;
    if (problem.kind === 'invalid') setDigits('');
    panel.current?.querySelector('input')?.focus();
  }, [problem]);

  const onDown = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType === 'mouse') return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = event.clientY;
  };
  const onMove = (event: PointerEvent<HTMLElement>) => {
    if (drag.current !== null) setDragged(Math.max(0, event.clientY - drag.current));
  };
  const onUp = () => {
    const far = dragged >= DRAG_CLOSE_PX;
    drag.current = null;
    setDragged(0);
    if (far) close();
  };

  const heading = (text: string) => (
    <h2 id="pu-title" ref={title} tabIndex={-1}>
      <bdi>{text}</bdi>
    </h2>
  );
  // On the button and not on the form: Enter in a field presses it too, and the frame of the admin's
  // preview has no permission to submit forms, so there a form never gets its submit event.
  const send = (go: () => void) => (event: MouseEvent) => {
    event.preventDefault();
    go();
  };
  const typed = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      set(value);
      if (problem !== null) onEdit();
    };
  };

  return (
    <div className="pu-scrim" onClick={closable ? close : undefined}>
      <div
        className="pu-dialog pu-sign"
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pu-title"
        aria-describedby={
          step === 'code'
            ? `${id}-sent`
            : step === 'email' && view.body !== undefined
              ? 'pu-body'
              : undefined
        }
        onClick={(event) => event.stopPropagation()}
        style={dragged > 0 ? { transform: `translateY(${dragged}px)` } : undefined}
      >
        {closable ? (
          <span
            className="pu-handle"
            aria-hidden="true"
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onUp}
          />
        ) : null}
        <button className="iconbtn pu-x" type="button" aria-label={tform('close')} onClick={close}>
          <Icon name="close" />
        </button>
        <div className="pu-scroll">
          {step === 'email' ? (
            <>
              <div className="pu-text">
                {heading(view.headline)}
                {view.body === undefined ? null : (
                  <p className="pu-body" id="pu-body">
                    <bdi>{view.body}</bdi>
                  </p>
                )}
                {view.benefits.length === 0 ? null : (
                  <ul className="pu-benefits">
                    {view.benefits.map((benefit) => (
                      <li key={benefit}>
                        <Icon name="check" />
                        <bdi>{benefit}</bdi>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <form className="ac-f" noValidate>
                <AcField
                  label={tcode('email')}
                  name="email"
                  type="email"
                  dir="ltr"
                  autoComplete="email"
                  inputMode="email"
                  placeholder="name@example.com"
                  required
                  value={email}
                  onText={typed(setEmail)}
                  error={
                    problem?.kind === 'email-invalid' ? tcode('problem.email-invalid') : undefined
                  }
                />
                <button className="btn" type="submit" onClick={send(() => onEmail(email.trim()))}>
                  {tform('submit')}
                </button>
                <p className="legal">
                  {tform.rich('agree', legalLinks)}
                  <EnglishOnlyLinks />
                </p>
                <button className="pu-no" type="button" onClick={close}>
                  {view.dismissLabel ?? tform('keep-browsing')}
                </button>
              </form>
            </>
          ) : step === 'code' ? (
            <>
              <div className="pu-text">
                {heading(tcode('title'))}
                <p className="pu-sent" id={`${id}-sent`}>
                  {tform.rich('sent', {
                    // An address reads from left to right in every language.
                    address: (chunks) => <bdi dir="ltr">{chunks}</bdi>,
                    email: sentTo,
                  })}
                </p>
              </div>
              <form className="ac-f">
                <div className={problem === null ? 'ac-fld ac-code' : 'ac-fld ac-code bad'}>
                  <CodeBoxes
                    groupId={`${id}-code`}
                    value={digits}
                    label={tcode('code-label')}
                    digitLabel={(position, total) => tcode('code-digit', { position, total })}
                    invalid={problem !== null}
                    describedBy={problem === null ? `${id}-sent` : `${id}-sent ${id}-problem`}
                    onChange={(next) => {
                      typed(setDigits)(next);
                      if (next.length === 6) onCode(next);
                    }}
                  />
                  {problem === null ? null : (
                    <p className="ac-note ac-warn" role="alert" id={`${id}-problem`}>
                      <Icon name="info" />
                      <span>
                        {problem.kind === 'invalid'
                          ? tcode('problem.invalid-left', { count: problem.attemptsLeft })
                          : tcode('problem.format')}
                      </span>
                    </p>
                  )}
                </div>
                <button className="btn" type="submit" onClick={send(() => onCode(digits))}>
                  {tcode('continue')}
                </button>
                <div className="pu-ways">
                  <button className="btn ghost" type="button" disabled>
                    {tcode('resend-in', { seconds: resendIn })}
                  </button>
                  <button className="lnk" type="button" onClick={onChangeEmail}>
                    {tcode('change-email')}
                  </button>
                  <button className="lnk" type="button" onClick={onUsePassword}>
                    {tcode('use-password')}
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <div className="pu-text">{heading(tcode('welcome.title'))}</div>
              <form className="ac-f">
                <AcField
                  label={tcode('welcome.first-name')}
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  maxLength={60}
                  value={firstName}
                  onText={setFirstName}
                />
                <label className="ac-check">
                  <input
                    type="checkbox"
                    checked={marketing}
                    onChange={(event) => setMarketing(event.currentTarget.checked)}
                  />
                  <span>{tcode('welcome.marketing')}</span>
                </label>
                <p className="legal">
                  {tcode.rich('welcome.agree', legalLinks)}
                  <EnglishOnlyLinks />
                </p>
                <button
                  className="btn"
                  type="submit"
                  onClick={send(() => onCreate({ firstName: firstName.trim(), marketing }))}
                >
                  {tcode('welcome.submit')}
                </button>
              </form>
            </>
          )}
          {note === undefined ? null : (
            <p className="ac-note">
              <Icon name="info" />
              <span>{note}</span>
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
