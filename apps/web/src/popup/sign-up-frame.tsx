'use client';

import { useTranslations } from 'next-intl';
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
import { useLegalLinks } from '../account/legal-links.tsx';
import { useDialog } from '../account/use-dialog.ts';
import { codeIsWrong, type CodeProblem, type CodeStep } from '../account/use-email-code.ts';
import { Icon } from '../icons/icon.tsx';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import { useStore } from '../shell/store-context.tsx';
import type { PopupSignUp, SignUpPicture } from './popup-answer.ts';
import { useArtPlace } from './use-art-place.ts';
import { useVisibleRoom } from './use-visible-room.ts';

/** The kinds of problem that are put right in the field of the step. */
const IN_FIELD: ReadonlySet<CodeProblem['kind']> = new Set([
  'email-invalid',
  'format',
  'invalid',
  'name-invalid',
]);

/** What "Send a new code" is doing. */
export interface ResendState {
  /** Seconds until it can be pressed. */
  readonly wait: number;
  readonly state: 'idle' | 'sending' | 'sent';
  /** The wait has just ended, which is said once. */
  readonly ready: boolean;
}

/** The picture of the form, whole or nothing: one that does not load gives its place to the text. */
function ArtPicture({
  picture: { src, set },
  alt,
  id,
  onFail,
}: {
  readonly picture: SignUpPicture;
  readonly alt: string;
  readonly id: string;
  readonly onFail: () => void;
}) {
  return (
    <div className="pu-art">
      <picture>
        {(set?.sources ?? []).map((source) => (
          <source
            key={source.type}
            type={source.type}
            srcSet={source.srcSet}
            {...(set?.sizes === undefined ? {} : { sizes: set.sizes })}
          />
        ))}
        <img
          id={id}
          alt={alt}
          onError={onFail}
          {...(set?.srcSet === undefined ? {} : { srcSet: set.srcSet })}
          {...(set?.sizes === undefined ? {} : { sizes: set.sizes })}
          src={src}
        />
      </picture>
    </div>
  );
}

/** A pull of the sheet this far closes it (as the other popups). */
const DRAG_CLOSE_PX = 80;

/**
 * The sign-up form as a popup (guest sign-up PR 1.1): the admin's title, text and benefits over an
 * email field, then the emailed code and the Welcome step, all in one window. This is its look and
 * its keyboard only: it sends nothing and remembers nothing. Which step it is on and what each
 * button does come from outside: from the emailed-code sign-in for a guest (./sign-up-popup.tsx),
 * and from nothing at all in the admin's preview, which walks through it without an email.
 *
 * On the email step a picture may stand beside the form, or above it on a phone (guest sign-up PR
 * 1.4). It is only ever an addition: without the room for it, or when it does not load, the window
 * is the text look, and a designed picture then gives its place to the text and the benefits.
 *
 * A discount (guest sign-up PR 3.1) is always said in words the API wrote from the discount itself,
 * with its terms right under it; beside a designed picture, which says it large, in one small line.
 *
 * Every step names the dialog with its own title and starts there. Once an email is on its way a
 * press beside the window or a pull does nothing: only the close button and Esc close it.
 */
export function SignUpFrame({
  view,
  step,
  email: sentTo,
  startEmail = '',
  mailed = false,
  problem,
  busy = false,
  resend,
  social,
  note,
  onClose: close,
  onEmail,
  onCode,
  onEdit,
  onChangeEmail,
  onResend,
  onUsePassword,
  onResetPassword,
  onCreate,
}: {
  readonly view: PopupSignUp;
  readonly step: CodeStep;
  /** The address the code went to. */
  readonly email: string;
  /** The address the email field starts with. */
  readonly startEmail?: string;
  /** A code was asked for before, also when the guest is back on the email step. */
  readonly mailed?: boolean;
  readonly problem: CodeProblem | null;
  /** A call is on its way. */
  readonly busy?: boolean;
  readonly resend: ResendState;
  /** Google and the like, under the email button; absent: none. */
  readonly social?: ReactNode;
  /** A line under the step. */
  readonly note?: ReactNode;
  readonly onClose: () => void;
  readonly onEmail: (email: string) => void;
  readonly onCode: (digits: string) => void;
  /** Something was typed: what went wrong before is over. */
  readonly onEdit: () => void;
  readonly onChangeEmail: () => void;
  readonly onResend: () => void;
  readonly onUsePassword: () => void;
  readonly onResetPassword: () => void;
  readonly onCreate: (answer: { readonly firstName: string; readonly marketing: boolean }) => void;
}) {
  const tform = useTranslations('popup.sign-up');
  const tcode = useTranslations('account.auth.code');
  const { setDialogOpen } = useStore();
  // Beside this form: leaving would lose what was typed.
  const legalLinks = useLegalLinks(true);
  const id = useId();
  const scrim = useRef<HTMLDivElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const title = useRef<HTMLHeadingElement | null>(null);
  const drag = useRef<number | null>(null);
  const pressedInside = useRef(false);
  const [dragged, setDragged] = useState(0);
  const [email, setEmail] = useState(startEmail);
  const [digits, setDigits] = useState('');
  const [firstName, setFirstName] = useState('');
  const [marketing, setMarketing] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const art = step === 'email' ? view.art : undefined;
  const place = useArtPlace(art !== undefined);
  const wanted = place === 'side' ? art?.desktop : place === 'top' ? art?.phone : undefined;
  const picture = wanted?.src === failed ? undefined : wanted;
  // The message is on the picture, so the words that stand in for it would say it twice.
  const told = picture !== undefined && art?.look === 'designed';
  const drawn =
    picture === undefined || art === undefined ? null : (
      <ArtPicture
        key={picture.src}
        picture={picture}
        alt={art.alt}
        id={`${id}-art`}
        onFail={() => setFailed(picture.src)}
      />
    );
  const locked = step === 'code' && problem?.kind === 'locked';
  const offer = step === 'email' && view.terms !== undefined ? view.offerText : undefined;
  // What a screen reader reads after the title.
  const described =
    step === 'code'
      ? [locked ? null : `${id}-sent`]
      : step === 'email'
        ? [
            told ? `${id}-art` : null,
            offer === undefined || told ? null : `${id}-offer`,
            offer === undefined ? null : `${id}-terms`,
            told || view.body === undefined ? null : 'pu-body',
          ]
        : [];
  const describedBy = described.filter((each) => each !== null).join(' ');
  const closable = step === 'email' && !mailed && !busy;
  // The dialog's keyboard is set up once; it closes with what is known when it is asked to.
  const latestClose = useRef(close);
  useEffect(() => {
    latestClose.current = close;
  });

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
  useDialog(
    true,
    () => latestClose.current(),
    panel,
    () => title.current,
  );
  useVisibleRoom(scrim);
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    // The digits belong to the code of one address.
    setDigits('');
    title.current?.focus({ preventScroll: true });
    title.current?.closest('.pu-scroll')?.scrollTo?.({ top: 0 });
  }, [step]);
  // A wrong code is typed again from the start, and so is the code of a newer email.
  useEffect(() => {
    if (problem?.kind === 'invalid') setDigits('');
  }, [problem]);
  useEffect(() => {
    if (resend.state === 'sent') setDigits('');
  }, [resend.state]);
  // What is put right in a field starts there. With codes locked the field is gone, so the reason
  // takes the keyboard. Anything else is read out and leaves the keyboard where it is.
  useEffect(() => {
    if (problem === null) return;
    if (IN_FIELD.has(problem.kind)) panel.current?.querySelector('input')?.focus();
    else if (locked) panel.current?.querySelector<HTMLElement>('[role="alert"]')?.focus();
  }, [problem, locked]);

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
    if (!busy) go();
  };
  // Not `disabled`: the pressed button keeps the keyboard while it waits.
  const waiting = busy ? ({ 'aria-disabled': true } as const) : {};
  const alert =
    problem === null ? null : (
      <p className="ac-note ac-warn" role="alert" id={`${id}-problem`} tabIndex={-1}>
        <Icon name="info" />
        <span>
          {problem.kind === 'invalid' && problem.attemptsLeft !== null
            ? tcode('problem.invalid-left', { count: problem.attemptsLeft })
            : problem.kind === 'locked'
              ? tcode('problem.locked', { hours: problem.hours })
              : tcode(`problem.${problem.kind}`)}
        </span>
      </p>
    );
  const typed = <T,>(set: (value: T) => void) => {
    return (value: T) => {
      set(value);
      if (problem !== null) onEdit();
    };
  };

  return (
    <div
      className="pu-scrim pu-form"
      ref={scrim}
      onPointerDown={(event) => {
        pressedInside.current = event.target !== event.currentTarget;
      }}
      onClick={() => {
        // A press that began in the window and ended beside it, as when text is marked with the mouse
        // or the keyboard moves the window under the finger, is no press beside it.
        if (closable && !pressedInside.current) close();
        pressedInside.current = false;
      }}
    >
      <div
        className={`pu-dialog pu-sign${drawn === null ? '' : ` pu-${place}`}`}
        data-look={drawn === null ? undefined : art?.look}
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pu-title"
        aria-describedby={describedBy === '' ? undefined : describedBy}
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
        {place === 'side' ? drawn : null}
        <div className="pu-scroll">
          {place === 'top' ? drawn : null}
          {step === 'email' ? (
            <>
              <div className="pu-text">
                {heading(view.headline)}
                {offer === undefined || told ? null : (
                  <p className="pu-offer" id={`${id}-offer`}>
                    <bdi>{offer}</bdi>
                  </p>
                )}
                {offer === undefined ? null : (
                  <p className="pu-terms" id={`${id}-terms`}>
                    {told ? (
                      <>
                        <strong>
                          <bdi>{offer}</bdi>
                        </strong>
                        {' · '}
                      </>
                    ) : null}
                    <bdi>{view.terms}</bdi>
                  </p>
                )}
                {told || view.body === undefined ? null : (
                  <p className="pu-body" id="pu-body">
                    <bdi>{view.body}</bdi>
                  </p>
                )}
                {told || view.benefits.length === 0 ? null : (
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
              <form method="post" className="ac-f" noValidate>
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
                {problem === null || problem.kind === 'email-invalid' ? null : alert}
                <button
                  className="btn"
                  type="submit"
                  {...waiting}
                  onClick={send(() => onEmail(email.trim()))}
                >
                  {busy ? tcode('sending') : tform('submit')}
                </button>
                <p className="legal">
                  {tform.rich('agree', legalLinks)}
                  <EnglishOnlyLinks />
                </p>
                {social}
                <button className="pu-no" type="button" onClick={close}>
                  {view.dismissLabel ?? tform('keep-browsing')}
                </button>
              </form>
            </>
          ) : locked ? (
            <>
              <div className="pu-text">{heading(tcode('locked-title'))}</div>
              <div className="ac-f">
                {alert}
                <button className="btn" type="button" onClick={onUsePassword}>
                  {tcode('use-password')}
                </button>
                <p id={`${id}-reset`}>{tcode('reset-hint')}</p>
                <button
                  className="btn ghost"
                  type="button"
                  aria-describedby={`${id}-reset`}
                  onClick={onResetPassword}
                >
                  {tcode('reset-password')}
                </button>
                <button className="lnk" type="button" onClick={onChangeEmail}>
                  {tcode('change-email')}
                </button>
                {social}
              </div>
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
              <form method="post" className="ac-f">
                <div className={codeIsWrong(problem) ? 'ac-fld ac-code bad' : 'ac-fld ac-code'}>
                  <CodeBoxes
                    groupId={`${id}-code`}
                    value={digits}
                    label={tcode('code-label')}
                    digitLabel={(position, total) => tcode('code-digit', { position, total })}
                    invalid={codeIsWrong(problem)}
                    describedBy={problem === null ? `${id}-sent` : `${id}-sent ${id}-problem`}
                    onChange={(next) => {
                      typed(setDigits)(next);
                      if (next.length === 6) onCode(next);
                    }}
                  />
                  {alert}
                </div>
                <button
                  className="btn"
                  type="submit"
                  {...waiting}
                  onClick={send(() => onCode(digits))}
                >
                  {busy ? tcode('checking') : tcode('continue')}
                </button>
                <div className="pu-ways">
                  <button
                    className="btn ghost"
                    type="button"
                    aria-disabled={
                      resend.wait > 0 || resend.state === 'sending' || busy || undefined
                    }
                    onClick={() => {
                      if (resend.wait <= 0 && resend.state !== 'sending' && !busy) onResend();
                    }}
                  >
                    {resend.state === 'sending'
                      ? tcode('sending')
                      : resend.wait > 0
                        ? tcode('resend-in', { seconds: resend.wait })
                        : tcode('resend')}
                  </button>
                  <div role="status" className="ac-live">
                    {resend.state === 'sent' && resend.wait > 0 ? (
                      <p className="ac-note">
                        <Icon name="info" />
                        <span>{tcode('resent-maybe')}</span>
                      </p>
                    ) : resend.ready && resend.wait === 0 ? (
                      <p>{tcode('resend-ready')}</p>
                    ) : null}
                  </div>
                  <p className="pu-spam">{tcode('spam')}</p>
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
              <form method="post" className="ac-f">
                <AcField
                  label={tcode('welcome.first-name')}
                  name="firstName"
                  type="text"
                  autoComplete="given-name"
                  maxLength={60}
                  value={firstName}
                  onText={typed(setFirstName)}
                  error={
                    problem?.kind === 'name-invalid' ? tcode('problem.name-invalid') : undefined
                  }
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
                {problem === null || problem.kind === 'name-invalid' ? null : alert}
                <button
                  className="btn"
                  type="submit"
                  {...waiting}
                  onClick={send(() => onCreate({ firstName: firstName.trim(), marketing }))}
                >
                  {busy ? tcode('welcome.creating') : tcode('welcome.submit')}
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
