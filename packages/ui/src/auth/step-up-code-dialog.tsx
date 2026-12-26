'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Banner } from '../form/banner.tsx';
import { Button } from '../form/button.tsx';
import { OtpField } from '../form/otp-field.tsx';
import { TextField } from '../form/text-field.tsx';
import { Dialog } from '../overlay/dialog.tsx';

/** What the panel made of a code it sent; the dialog only shows it. */
export type StepUpCodeOutcome =
  /** The code was accepted. The dialog stays busy until its owner closes it or leaves the page. */
  | { readonly kind: 'verified' }
  /** A wrong code: the field clears and says so. */
  | { readonly kind: 'invalid' }
  /** Too many tries: the field is read-only and a clock counts the wait down. */
  | { readonly kind: 'locked'; readonly seconds: number }
  /** Any other refusal, shown under the field; what was typed is kept. */
  | { readonly kind: 'problem'; readonly message: string }
  /** The owner already acted (a redirect, another dialog): the dialog only stops being busy. */
  | { readonly kind: 'handled' };

/** Every text of the dialog, translated by the panel that opens it. */
export interface StepUpCodeDialogLabels {
  readonly title: string;
  readonly titleBackup: string;
  readonly body: string;
  readonly bodyBackup: string;
  /** Optional note above the field (for example, wait for a new code after signing in). */
  readonly waitNote?: string;
  readonly code: string;
  readonly backupCode: string;
  readonly digit: (position: number, total: number) => string;
  readonly verify: string;
  readonly checking: string;
  readonly cancel: string;
  readonly useBackup: string;
  readonly useApp: string;
  readonly required: string;
  readonly incomplete: (length: number) => string;
  readonly invalid: string;
  readonly throttled: (minutes: number) => string;
  readonly throttledClock: (clock: string) => string;
}

export interface StepUpCodeDialogProps {
  readonly labels: StepUpCodeDialogLabels;
  /**
   * Sends the code (spaces and hyphens removed). `backup` is true when a backup (recovery) code
   * was typed. Never called with a part of an app code.
   */
  readonly onSubmit: (code: string, backup: boolean) => Promise<StepUpCodeOutcome>;
  /** The member closed the dialog (Cancel or Escape); not called while a code is being checked. */
  readonly onCancel: () => void;
  /** Number of digits of an app code. */
  readonly length?: number;
}

/** The clock of the wait, as minutes and seconds (or hours) left. */
export function stepUpClockOf(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = String(seconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

/**
 * The two-step code dialog of the admin and seller panels: one box per digit that sends the code
 * when the last digit is typed, a link to switch to a backup (recovery) code, the wrong-code
 * message under the field and a ticking wait after too many tries. Mount it to open it and
 * unmount it to close it. The server decides every time; the dialog only shows its answer.
 */
export function StepUpCodeDialog({
  labels,
  onSubmit,
  onCancel,
  length = 6,
}: StepUpCodeDialogProps) {
  const [backup, setBackup] = useState(false);
  const [code, setCode] = useState('');
  // A new key remounts the code field: the boxes clear and the first one takes focus again.
  const [fieldKey, setFieldKey] = useState(0);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  // The wait in whole minutes as it was when the lock-out began: announced once, not every tick.
  const [waitMinutes, setWaitMinutes] = useState(1);
  const formRef = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    if (waitUntil === null) return undefined;
    const tick = () => {
      const left = Math.ceil((waitUntil - Date.now()) / 1000);
      if (left > 0) setSecondsLeft(left);
      else {
        setWaitUntil(null);
        setProblem(null);
        setFieldKey((key) => key + 1);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [waitUntil]);

  const waiting = waitUntil !== null;

  // While locked the boxes are read-only: focus goes where the member can act. An effect, so it
  // runs after the remounted code field has taken focus.
  useEffect(() => {
    if (!waiting) return;
    formRef.current
      ?.closest('dialog')
      ?.querySelector<HTMLButtonElement>('[data-step-up-cancel]')
      ?.focus();
  }, [waiting]);

  function clearField() {
    setCode('');
    setFieldKey((key) => key + 1);
  }

  async function verify(typed: string) {
    // A code pasted from the app may carry spaces; a backup code may carry spaces or hyphens.
    const clean = typed.replace(/[\s-]/g, '');
    if (inFlight.current || waiting) return;
    if (clean === '') {
      setProblem(labels.required);
      return;
    }
    // A part of an app code is never sent: it would only spend a try towards the lock-out.
    if (!backup && clean.length < length) {
      setProblem(labels.incomplete(length));
      return;
    }
    inFlight.current = true;
    setChecking(true);
    setProblem(null);
    let outcome: StepUpCodeOutcome;
    try {
      outcome = await onSubmit(clean, backup);
    } catch {
      outcome = { kind: 'handled' };
    }
    // Accepted: stay busy, so nothing is sent twice while the owner closes the dialog or leaves.
    if (outcome.kind === 'verified') return;
    inFlight.current = false;
    setChecking(false);
    if (outcome.kind === 'invalid') {
      setProblem(labels.invalid);
      clearField();
    } else if (outcome.kind === 'locked') {
      const seconds = Math.max(1, outcome.seconds);
      clearField();
      // Both at once: the first paint already shows the whole wait, not 0:00.
      setSecondsLeft(seconds);
      setWaitMinutes(Math.max(1, Math.ceil(seconds / 60)));
      setWaitUntil(Date.now() + seconds * 1000);
    } else if (outcome.kind === 'problem') {
      setProblem(outcome.message);
    }
  }

  function close() {
    if (!checking) onCancel();
  }

  return (
    <Dialog
      open
      title={backup ? labels.titleBackup : labels.title}
      onClose={close}
      actions={
        <>
          <Button data-step-up-cancel variant="secondary" onClick={close} disabled={checking}>
            {labels.cancel}
          </Button>
          <Button loading={checking} disabled={waiting} onClick={() => void verify(code)}>
            {checking ? labels.checking : labels.verify}
          </Button>
        </>
      }
    >
      <form
        method="post"
        ref={formRef}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          void verify(code);
        }}
        noValidate
        className="flex flex-col gap-4"
      >
        <p>{backup ? labels.bodyBackup : labels.body}</p>
        {labels.waitNote === undefined ? null : <Banner tone="info">{labels.waitNote}</Banner>}
        {backup ? (
          <TextField
            key={`backup-${fieldKey}`}
            label={labels.backupCode}
            name="code"
            autoComplete="one-time-code"
            autoFocus={!waiting}
            dir="ltr"
            value={code}
            readOnly={checking || waiting}
            onChange={(event) => setCode(event.target.value)}
            error={problem ?? undefined}
          />
        ) : (
          <OtpField
            key={`app-${fieldKey}`}
            label={labels.code}
            length={length}
            digitLabel={labels.digit}
            name="code"
            autoFocus={!waiting}
            readOnly={checking || waiting}
            onChange={setCode}
            onComplete={(full) => void verify(full)}
            error={problem ?? undefined}
          />
        )}
        {waiting ? (
          <Banner tone="attention">
            {labels.throttled(waitMinutes)}{' '}
            {/* The ticking clock is for the eye; the sentence above is announced once. */}
            <span aria-hidden="true" className="tabular-nums">
              {labels.throttledClock(stepUpClockOf(secondsLeft))}
            </span>
          </Banner>
        ) : null}
        <button
          type="button"
          className="inline-flex min-h-12 items-center self-start text-sm text-link hover:underline"
          disabled={checking}
          onClick={() => {
            setBackup(!backup);
            setProblem(null);
            clearField();
          }}
        >
          {backup ? labels.useApp : labels.useBackup}
        </button>
      </form>
    </Dialog>
  );
}
