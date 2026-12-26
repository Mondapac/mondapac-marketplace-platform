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
import { callApi, type ApiFailure, type ApiResult } from '../api/client.ts';

/** `callApi`, with the two-step code asked for and the request repeated when a rule needs one. */
export type GuardedCall = <T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  csrfToken?: string,
  proofFor?: ProofSubject,
) => Promise<ApiResult<T>>;

/**
 * The one record a code is given for, as the API names it on that record. It goes with the code only
 * when the refused request asks for this very action. An action whose subject the server makes names it
 * in the refusal (`details.subject`), and the screen gives none.
 */
export interface ProofSubject {
  readonly actionKey: string;
  readonly subject: string;
}

/** The answer when the admin closed the code dialog: the screen stays as it was, no message. */
export const STEP_UP_CANCELLED = 'step-up.cancelled';

const CANCELLED = { ok: false, failure: { status: 0, code: STEP_UP_CANCELLED } } as const;

export function isStepUpCancelled(result: ApiResult<unknown>): boolean {
  return !result.ok && result.failure.code === STEP_UP_CANCELLED;
}

/** Where an admin sets up two-step verification (the profile page shows its status). */
const SECURITY_PATH = '/account/profile';

// Outside the provider (a page without the shell, a test of one screen) the call goes as it is.
// `proofFor` stops here: the fifth argument of `callApi` is an abort signal.
export const GuardedCallContext = createContext<GuardedCall>((method, path, body, csrfToken) =>
  callApi(method, path, body, csrfToken),
);

export const useGuardedCall = () => useContext(GuardedCallContext);

/**
 * Asks for the two-step code a refused request names (`second-factor.required` with
 * `details.actionKey`), for a request that is not a JSON call, such as a file download. The caller
 * repeats its request on `verified`; `not-asked` means the refusal was something else.
 */
export type StepUpProof = (
  failure: ApiFailure,
  csrfToken?: string,
  proofFor?: ProofSubject,
) => Promise<'verified' | 'cancelled' | 'not-asked'>;

const StepUpProofContext = createContext<StepUpProof>(() => Promise.resolve('not-asked'));

export const useStepUpProof = () => useContext(StepUpProofContext);

interface Ask {
  readonly actionKey: string;
  readonly mode: 'code' | 'enrol';
  readonly csrfToken: string;
  /** Only for an action whose code covers one record. */
  readonly subject: string | undefined;
  readonly settle: (verified: boolean) => void;
}

/**
 * The shared step-up code dialog of the admin panel (customer wallet 2b; copied from the seller
 * panel, since panels may not import each other). A guarded admin action answers `403 second-factor.required` with `details.actionKey`; the
 * dialog asks for a code, `POST identity/admin/step-up/verify` records the proof for that one
 * action, and the request is repeated once. Its answer, good or bad, goes back to the screen,
 * which shows it as it would any other. `second-factor.enrolment-required` sends the admin to
 * their profile page instead. The server decides every time; the panel only follows the answer.
 */
export function StepUpProvider({ children }: { readonly children: ReactNode }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  // A ref, not only state: two guarded answers before a render must not open two dialogs.
  const open = useRef(false);

  const prove = useCallback<StepUpProof>(async (failure, csrfToken, proofFor) => {
    const { code, details } = failure;
    const actionKey = details?.actionKey;
    if (
      (code !== 'second-factor.required' && code !== 'second-factor.enrolment-required') ||
      actionKey === undefined ||
      csrfToken === undefined
    )
      return 'not-asked';
    if (open.current) return 'cancelled';
    open.current = true;
    const verified = await new Promise<boolean>((settle) =>
      setAsk({
        actionKey,
        mode: code === 'second-factor.required' ? 'code' : 'enrol',
        csrfToken,
        subject: proofFor?.actionKey === actionKey ? proofFor.subject : details?.subject,
        settle,
      }),
    );
    open.current = false;
    setAsk(null);
    return verified ? 'verified' : 'cancelled';
  }, []);

  const guarded = useCallback<GuardedCall>(
    async <T,>(
      method: Parameters<GuardedCall>[0],
      path: string,
      body?: unknown,
      csrfToken?: string,
      proofFor?: ProofSubject,
    ): Promise<ApiResult<T>> => {
      const send = () => callApi<T>(method, path, body, csrfToken);
      const first = await send();
      if (first.ok) return first;
      const proof = await prove(first.failure, csrfToken, proofFor);
      if (proof === 'not-asked') return first;
      if (proof === 'cancelled') return CANCELLED;
      return send();
    },
    [prove],
  );

  return (
    <GuardedCallContext.Provider value={guarded}>
      <StepUpProofContext.Provider value={prove}>
        {children}
        {ask === null ? null : <StepUpDialog key={ask.actionKey} ask={ask} />}
      </StepUpProofContext.Provider>
    </GuardedCallContext.Provider>
  );
}

const CODE_LENGTH = 6;
/** `<module>.<noun>.<verb>`, as the API registers step-up actions. */
const ACTION_KEY = /^[a-z-]+(\.[a-z-]+){2}$/;

function StepUpDialog({ ask }: { readonly ask: Ask }) {
  const t = useTranslations('step-up');
  const [mode, setMode] = useState(ask.mode);
  // The key comes from the answer: only an action-shaped key may pick a message, never a group.
  const action =
    ACTION_KEY.test(ask.actionKey) && t.has(`action.${ask.actionKey}`)
      ? t(`action.${ask.actionKey}`)
      : t('action.fallback');

  async function verify(code: string): Promise<StepUpCodeOutcome> {
    const result = await callApi(
      'POST',
      'identity/admin/step-up/verify',
      {
        actionKey: ask.actionKey,
        code,
        ...(ask.subject === undefined ? {} : { subject: ask.subject }),
      },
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
    if (failure.code === 'access.denied' || failure.code === 'request.csrf')
      return { kind: 'problem', message: t('error.session') };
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

  const labels: StepUpCodeDialogLabels = {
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

  return (
    <StepUpCodeDialog
      labels={labels}
      length={CODE_LENGTH}
      onSubmit={(code) => verify(code)}
      onCancel={() => ask.settle(false)}
    />
  );
}
