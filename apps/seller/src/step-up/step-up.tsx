'use client';

import {
  Button,
  Dialog,
  LinkButton,
  StepUpCodeDialog,
  type StepUpCodeDialogLabels,
  type StepUpCodeOutcome,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react';
import { callApi, type ApiResult } from '../api/client.ts';

/** `callApi`, with the two-step code asked for and the request repeated when a rule needs one. */
export type GuardedCall = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  path: string,
  body?: unknown,
  csrfToken?: string,
) => Promise<ApiResult<T>>;

/** The answer when the member closed the code dialog: the screen stays as it was, no message. */
export const STEP_UP_CANCELLED = 'step-up.cancelled';

const CANCELLED = { ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } } as const;

export function isStepUpCancelled(result: ApiResult<unknown>): boolean {
  return !result.ok && result.failure.code === STEP_UP_CANCELLED;
}

/** Where a member sets up two-step verification. */
const SECURITY_PATH = '/account/security';

// Outside the provider (a page without the shell, a test of one screen) the call goes as it is.
const StepUpContext = createContext<GuardedCall>(callApi);

export const useGuardedCall = () => useContext(StepUpContext);

interface Ask {
  readonly actionKey: string;
  readonly mode: 'code' | 'enrol';
  readonly csrfToken: string;
  readonly settle: (verified: boolean) => void;
}

/**
 * The shared step-up code dialog of the seller panel (seller operations P-B). An action that the
 * shop's two-step rules guard answers `403 second-factor.required` with `details.actionKey`; the
 * dialog asks for a code, `POST identity/seller/step-up/verify` records the proof for that one
 * action, and the request is repeated once. Its answer, good or bad, goes back to the screen,
 * which shows it as it would any other. `second-factor.enrolment-required` sends the member to
 * Security instead. The server decides every time; the panel only follows the answer.
 */
export function StepUpProvider({ children }: { readonly children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  // A ref, not only state: two guarded answers before a render must not open two dialogs.
  const open = useRef(false);

  const guarded = useCallback<GuardedCall>(async (method, path, body, csrfToken) => {
    const first = await callApi<never>(method, path, body, csrfToken);
    if (first.ok) return first;
    const { code, details } = first.failure;
    const actionKey = details?.actionKey;
    if (
      (code !== 'second-factor.required' && code !== 'second-factor.enrolment-required') ||
      actionKey === undefined ||
      csrfToken === undefined
    )
      return first;
    if (open.current) return CANCELLED;
    open.current = true;
    const verified = await new Promise<boolean>((settle) =>
      setAsk({
        actionKey,
        mode: code === 'second-factor.required' ? 'code' : 'enrol',
        csrfToken,
        settle,
      }),
    );
    open.current = false;
    setAsk(null);
    if (!verified) return CANCELLED;
    return callApi(method, path, body, csrfToken);
  }, []);

  return (
    <StepUpContext.Provider value={guarded}>
      {children}
      {ask === null ? null : <StepUpDialog key={ask.actionKey} ask={ask} />}
    </StepUpContext.Provider>
  );
}

export const CODE_LENGTH = 6;
/** `<module>.<noun>.<verb>`, as the API registers step-up actions. */
const ACTION_KEY = /^[a-z-]+(\.[a-z-]+){2}$/;

/**
 * The texts of the shared code dialog for one action of the seller panel (`action` completes
 * "Enter the 6-digit code from your authenticator app to …"). Used by the step-up dialog and by
 * screens that send the code with their own request, such as the payout account.
 */
export function useStepUpCodeLabels(action: string): StepUpCodeDialogLabels {
  const t = useTranslations('step-up');
  return {
    title: t('title'),
    titleBackup: t('title-backup'),
    body: t('body', { action }),
    bodyBackup: t('body-backup', { action }),
    waitNote: t('wait-note'),
    code: t('label.code'),
    backupCode: t('label.backup-code'),
    digit: (position, total) => t('label.digit', { position, total }),
    verify: t('verify'),
    checking: t('checking'),
    cancel: t('cancel'),
    useBackup: t('use-backup'),
    useApp: t('use-app'),
    required: t('error.required'),
    incomplete: (length) => t('error.incomplete', { length }),
    invalid: t('error.invalid'),
    throttled: (minutes) => t('error.throttled', { minutes }),
    throttledClock: (clock) => t('error.throttled-clock', { clock }),
  };
}

function StepUpDialog({ ask }: { readonly ask: Ask }) {
  const t = useTranslations('step-up');
  const [mode, setMode] = useState(ask.mode);
  // The key comes from the answer: only an action-shaped key may pick a message, never a group.
  const action =
    ACTION_KEY.test(ask.actionKey) && t.has(`action.${ask.actionKey}`)
      ? t(`action.${ask.actionKey}`)
      : t('action.fallback');
  const labels = useStepUpCodeLabels(action);

  async function verify(code: string): Promise<StepUpCodeOutcome> {
    const result = await callApi(
      'POST',
      'identity/seller/step-up/verify',
      { actionKey: ask.actionKey, code },
      ask.csrfToken,
    );
    if (result.ok) {
      ask.settle(true);
      return { kind: 'verified' };
    }
    const { failure } = result;
    if (failure.status === 401) {
      window.location.assign('/session-ended');
      return { kind: 'verified' };
    }
    if (failure.code === 'second-factor.invalid' || failure.code === 'validation.failed')
      return { kind: 'invalid' };
    if (failure.code === 'second-factor.locked' || failure.code === 'request.throttled')
      return { kind: 'locked', seconds: failure.details?.retryAfterSeconds ?? 60 };
    if (
      failure.code === 'second-factor.unavailable' ||
      failure.code === 'second-factor.enrolment-required'
    ) {
      setMode('enrol');
      return { kind: 'handled' };
    }
    return {
      kind: 'problem',
      message: t(failure.code === 'network' ? 'error.network' : 'error.unknown'),
    };
  }

  if (mode === 'enrol') {
    return (
      <Dialog
        open
        title={t('enrol.title')}
        onClose={() => ask.settle(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => ask.settle(false)}>
              {t('cancel')}
            </Button>
            <LinkButton href={SECURITY_PATH}>{t('enrol.action')}</LinkButton>
          </>
        }
      >
        <p>{t('enrol.body', { action })}</p>
      </Dialog>
    );
  }

  return (
    <StepUpCodeDialog
      labels={labels}
      length={CODE_LENGTH}
      onSubmit={(code) => verify(code)}
      onCancel={() => ask.settle(false)}
    />
  );
}
