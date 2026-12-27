import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi, type ApiFailure } from '../api/client.ts';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { connectionProblemOf, refusedWhyKey, sentences, waitMinutes } from './errors.ts';
import { pinnedChangeOf, usePinnedField } from './pinned-field.tsx';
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

/** Words a failed call of one service; a signed-out admin goes to the sign-in page. */
export function useConnectionProblem(
  connection: Pick<Connection, 'service' | 'fields' | 'mustAnswer'>,
): (failure: ApiFailure) => ConnectionProblem {
  const t = useTranslations('connections');
  const { service } = connection;
  const keys = connection.fields.length;
  return (failure) => {
    if (failure.status === 401) window.location.assign('/session-ended');
    const code = connectionProblemOf(failure);
    const own = `service.${service}.refused`;
    // Where the service must answer there is no way on without it, only waiting.
    const words = code === 'no-answer' && connection.mustAnswer ? 'no-answer-wait' : code;
    // A service with several keys may say in its own words that one was refused.
    const text = t(code === 'refused' && t.has(own) ? own : `error.${words}`, {
      keys,
      service: t(`service.${service}.name`),
      minutes: waitMinutes(failure),
      settings: serverSettingsOf(t, service),
    });
    const why = refusedWhyKey(code, service);
    return { code, text: sentences(text, why === null ? null : t(why)) };
  };
}

/** Words what is wrong with a field. */
export function useFieldErrorText(connection: Connection) {
  const t = useTranslations('connections');
  return (code: string, error: string | undefined): string | undefined => {
    if (error === undefined) return undefined;
    const why = refusedWhyKey(error, connection.service);
    return sentences(
      t(`field-error.${error}`, {
        keys: connection.fields.length,
        field: t(`service.${connection.service}.field.${code}.label`),
      }),
      why === null ? null : t(why),
    );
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
  const problemOf = useConnectionProblem(connection);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  // `seen` changes with each refusal, so the focus moves once and not again while the admin types.
  const [{ fieldErrors, seen }, setErrors] = useState<{
    readonly fieldErrors: Readonly<Record<string, string>>;
    readonly seen: number;
  }>({ fieldErrors: {}, seen: 0 });
  const pinned = usePinnedField(connection, values);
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
    pinned.clear();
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
    // The whole set was tested, saved values too: with several, which one was refused is not known.
    if (found.code === 'refused' && connection.fields.length === 1) {
      setFieldErrors({ [connection.fields[0]!.code]: 'refused' });
      return;
    }
    setProblem(found);
    if (found.code === 'conflict') onOutdated();
  }

  async function run(acceptUnchecked: boolean) {
    // The first value a service needs; with a saved set, a field left blank keeps its value.
    const blank = connection.fields.filter(({ code }) => (values[code] ?? '').trim() === '');
    const saved = connection.source === 'panel';
    const missing = blank.filter(({ optional }) => !optional);
    if (saved ? blank.length === connection.fields.length : missing.length > 0) {
      setFieldErrors(Object.fromEntries(missing.map(({ code }) => [code, 'required'])));
      return;
    }
    // The saved secret belongs to the saved account, so it cannot go with another one.
    const secrets = blank.filter(({ kind }) => kind !== 'public');
    if (saved && secrets.length > 0 && pinnedChangeOf(connection, values) !== null) {
      setFieldErrors(Object.fromEntries(secrets.map(({ code }) => [code, 'other-account'])));
      return;
    }
    if (!pinned.allows()) return;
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

  return { element, values, pinned, fieldErrors, problem, pending, change, reset, save };
}

export type ConnectionValuesForm = ReturnType<typeof useConnectionValues>;
