import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { connectionProblemOf, waitMinutes } from './errors.ts';
import {
  applyDraftPath,
  connectionPath,
  CONNECTIONS_STEP_UP,
  type Connection,
  type DraftedConnection,
} from './types.ts';

export interface ConnectionProblem {
  readonly code: string;
  /** The words of a banner. */
  readonly text: string;
}

/** The settings a developer must set for this service first, by name; empty when it needs none. */
export const serverSettingsOf = (
  t: ReturnType<typeof useTranslations<'connections'>>,
  service: string,
): string => {
  const key = `service.${service}.server-settings`;
  return t.has(key) ? t(key) : '';
};

/** Where a key of the service is made and deleted, when it has another name than the service. */
export const providerOf = (
  t: ReturnType<typeof useTranslations<'connections'>>,
  service: string,
): string =>
  t.has(`service.${service}.provider`)
    ? t(`service.${service}.provider`)
    : t(`service.${service}.name`);

/** Words a failed call of one service; a signed-out admin goes to the sign-in page. */
export function useConnectionProblem(service: string): (failure: ApiFailure) => ConnectionProblem {
  const t = useTranslations('connections');
  return (failure) => {
    if (failure.status === 401) window.location.assign('/session-ended');
    const code = connectionProblemOf(failure);
    return {
      code,
      text: t(`error.${code}`, {
        service: t(`service.${service}.name`),
        minutes: waitMinutes(failure),
        settings: serverSettingsOf(t, service),
      }),
    };
  };
}

/**
 * The entered values of one service: tested and kept as a draft, then put in force with the two-step
 * code of that draft. A closed code dialog changes nothing and keeps what was typed; pressing the
 * button again asks for the code of the same draft. The values leave this state once saved.
 */
export function useConnectionValues({
  connection,
  csrfToken,
  onSaved,
  onOutdated,
}: {
  readonly connection: Connection;
  readonly csrfToken: string;
  readonly onSaved: () => Promise<void>;
  /** Another admin was first: the page reads the connection again. */
  readonly onOutdated: () => void;
}) {
  const guarded = useGuardedCall();
  const t = useTranslations('connections');
  const problemOf = useConnectionProblem(connection.service);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  // `seen` changes with each refusal, so the focus moves once and not again while the admin types.
  const [{ fieldErrors, seen }, setErrors] = useState<{
    readonly fieldErrors: Readonly<Record<string, string>>;
    readonly seen: number;
  }>({ fieldErrors: {}, seen: 0 });
  const element = useRef<HTMLFormElement>(null);
  const setFieldErrors = (fieldErrors: Readonly<Record<string, string>>) =>
    setErrors((current) => ({ fieldErrors, seen: current.seen + 1 }));
  const [problem, setProblem] = useState<ConnectionProblem | null>(null);
  const [pending, setPending] = useState(false);
  const draft = useRef<DraftedConnection | null>(null);

  // The first wrong field takes the focus, so its error is read out.
  useEffect(() => {
    element.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]')?.focus();
  }, [seen]);

  function reset() {
    draft.current = null;
    setValues({});
    setFieldErrors({});
    setProblem(null);
  }

  function change(field: string, value: string) {
    draft.current = null;
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({
      fieldErrors: Object.fromEntries(
        Object.entries(current.fieldErrors).filter(([code]) => code !== field),
      ),
      seen: current.seen,
    }));
    setProblem(null);
  }

  function failed(failure: ApiFailure) {
    const fields = (failure.details?.fields ?? []).flatMap(({ path, code }) =>
      path.startsWith('values.') ? [[path.slice('values.'.length), code] as const] : [],
    );
    if (fields.length > 0) {
      setFieldErrors(Object.fromEntries(fields));
      return;
    }
    // A set equal to the saved one is refused as a whole.
    if (failure.details?.fields?.some(({ code }) => code === 'unchanged')) {
      setFieldErrors({ [connection.fields[0]!.code]: 'unchanged' });
      return;
    }
    const found = problemOf(failure);
    if (found.code === 'refused') {
      const entered = connection.fields.filter(({ code }) => (values[code] ?? '').trim() !== '');
      if (entered.length > 1) {
        // The service does not say which of them is wrong.
        const name = t(`service.${connection.service}.name`);
        setProblem({ code: found.code, text: t('error.refused-set', { service: name }) });
        return;
      }
      setFieldErrors({ [(entered[0] ?? connection.fields[0]!).code]: 'refused' });
      return;
    }
    setProblem(found);
    if (found.code === 'conflict') onOutdated();
  }

  async function run(acceptUnchecked: boolean) {
    // The first value a service needs; with a saved set, a field left blank keeps its value.
    const missing = connection.fields.filter(({ code }) => (values[code] ?? '').trim() === '');
    if (
      missing.length === connection.fields.length ||
      (connection.source !== 'panel' && missing.length > 0)
    ) {
      setFieldErrors(Object.fromEntries(missing.map(({ code }) => [code, 'required'])));
      return;
    }
    setProblem(null);
    setFieldErrors({});
    if (draft.current === null) {
      const drafted = await callApi<DraftedConnection>(
        'POST',
        connectionPath(connection.service, 'drafts'),
        {
          values,
          expectedVersion: connection.version,
          ...(acceptUnchecked ? { acceptUnchecked } : {}),
        },
        csrfToken,
      );
      if (!drafted.ok) return failed(drafted.failure);
      draft.current = drafted.body;
    }
    const { id, subject } = draft.current;
    const applied = await guarded('POST', applyDraftPath(id), {}, csrfToken, {
      actionKey: CONNECTIONS_STEP_UP,
      subject,
    });
    if (applied.ok) {
      reset();
      await onSaved();
    } else if (!isStepUpCancelled(applied)) {
      draft.current = null;
      failed(applied.failure);
    }
  }

  async function save(acceptUnchecked = false) {
    if (pending) return;
    setPending(true);
    try {
      await run(acceptUnchecked);
    } finally {
      setPending(false);
    }
  }

  return { element, values, fieldErrors, problem, pending, change, reset, save };
}

export type ConnectionValuesForm = ReturnType<typeof useConnectionValues>;
