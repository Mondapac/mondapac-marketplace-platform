'use client';

import { Banner, Button, ConfirmAction, Dialog, RadioGroup, TextField, toast } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { useInstant } from '../shared/panel-zone.tsx';
import { connectionService } from './services.ts';
import {
  connectionPath,
  CONNECTIONS_STEP_UP,
  type Command,
  type Connection,
  type ConnectionField,
} from './types.ts';
import {
  useConnectionProblem,
  type ConnectionProblem,
  type ConnectionValuesForm,
} from './use-connection-values.ts';

/** Kept out of password managers: it is a key of the shop, not of this person. */
export const KEY_INPUT = {
  autoComplete: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
  dir: 'ltr',
  'data-1p-ignore': '',
  'data-lpignore': 'true',
} as const;
export const inputTypeOf = ({ kind }: ConnectionField) =>
  kind === 'identifier' || kind === 'public' ? 'text' : 'password';

/** What stopped a save or a restore, with the way on when only the test had no answer. */
export function ConnectionProblemBanner({
  problem,
  goOnLabel,
  pending,
  onGoOn,
}: {
  readonly problem: ConnectionProblem | null;
  readonly goOnLabel: string;
  readonly pending: boolean;
  readonly onGoOn: () => void;
}) {
  if (problem === null) return null;
  const unanswered = problem.code === 'no-answer';
  return (
    <Banner tone={unanswered ? 'attention' : 'critical'}>
      <div className="flex flex-col items-start gap-3">
        <p>{problem.text}</p>
        {unanswered ? (
          <Button size="sm" variant="secondary" disabled={pending} onClick={onGoOn}>
            {goOnLabel}
          </Button>
        ) : null}
      </div>
    </Banner>
  );
}

/**
 * Warns before another account at the provider takes the place of the one that the platform's own data
 * belongs to. `entered`: what was typed; without it, the set that a restore brings back.
 */
export function PinnedFieldWarning({
  connection,
  entered,
}: {
  readonly connection: Connection;
  readonly entered?: Readonly<Record<string, string>>;
}) {
  const t = useTranslations('connections');
  const code = connectionService(connection.service)?.pinnedField;
  if (code === undefined || connection.version + Number(connection.source === 'server') === 0) {
    return null;
  }
  const before = connection.restorableHints?.[code] ?? null;
  const now = connection.fields.find((field) => field.code === code)?.value ?? null;
  const next = entered === undefined ? before : (entered[code] ?? '').trim();
  // Of a removed set only the last characters are known; of an erased one nothing, so it may differ.
  const known = now ?? before;
  if (next === null || next === '' || (known !== null && sameEnd(known, next))) return null;
  return (
    <Banner tone="attention">
      {t(`service.${connection.service}.field.${code}.change-warning`)}
    </Banner>
  );
}

const sameEnd = (a: string, b: string) =>
  a.length === b.length ? a === b : a.length > b.length ? a.endsWith(b) : b.endsWith(a);

/** Enters a new set for a service that has one; the old key works until the new one is saved. */
export function ReplaceDialog({
  connection,
  form,
  onClose,
}: {
  readonly connection: Connection;
  readonly form: ConnectionValuesForm;
  readonly onClose: () => void;
}) {
  const t = useTranslations('connections');
  const words = `service.${connection.service}`;
  const several = connection.fields.length > 1;
  return (
    <Dialog
      open
      size="form"
      title={t('replace.title', { service: t(`${words}.name`) })}
      onClose={() => {
        if (!form.pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={form.pending}>
            {t('cancel')}
          </Button>
          <Button
            type="submit"
            form="replace-connection"
            loading={form.pending}
            loadingLabel={t('testing')}
          >
            {t('test-and-save')}
          </Button>
        </>
      }
    >
      <form
        ref={form.element}
        id="replace-connection"
        className="flex flex-col gap-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void form.save();
        }}
      >
        <p className="m-0">
          {t(connection.source === 'panel' ? 'replace.body' : 'replace.server')}
        </p>
        <ConnectionProblemBanner
          problem={form.problem}
          goOnLabel={t('save-unchecked')}
          pending={form.pending}
          onGoOn={() => void form.save(true)}
        />
        {connection.fields.map((field) => {
          const error = form.fieldErrors[field.code];
          return (
            <TextField
              key={field.code}
              {...KEY_INPUT}
              name={field.code}
              type={inputTypeOf(field)}
              showLabel={t('show')}
              hideLabel={t('hide')}
              label={t(`${words}.field.${field.code}.new`)}
              help={
                connection.source !== 'panel'
                  ? field.optional
                    ? t('optional')
                    : undefined
                  : several
                    ? t('replace.blank')
                    : undefined
              }
              value={form.values[field.code] ?? ''}
              readOnly={form.pending}
              error={
                error === undefined
                  ? undefined
                  : t(`field-error.${error}`, { field: t(`${words}.field.${field.code}.label`) })
              }
              announceError
              onChange={(event) => form.change(field.code, event.target.value)}
            />
          );
        })}
        <PinnedFieldWarning connection={connection} entered={form.values} />
        <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
      </form>
    </Dialog>
  );
}

/** Sends restore, remove or leaked, with the two-step code of that command. */
function useConnectionCommand(
  connection: Connection,
  csrfToken: string,
  onDone: () => Promise<void>,
  onOutdated: () => void,
) {
  const guarded = useGuardedCall();
  const problemOf = useConnectionProblem(connection.service);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<ConnectionProblem | null>(null);
  async function send(command: Command, acceptUnchecked = false) {
    setPending(true);
    setProblem(null);
    const answer = await guarded(
      'POST',
      connectionPath(connection.service, command),
      {
        expectedVersion: connection.version,
        ...(acceptUnchecked ? { acceptUnchecked } : {}),
      },
      csrfToken,
      { actionKey: CONNECTIONS_STEP_UP, subject: connection.subjects[command] },
    );
    setPending(false);
    if (answer.ok) return onDone();
    if (isStepUpCancelled(answer)) return;
    const found = problemOf(answer.failure);
    setProblem(found);
    if (found.code === 'conflict') onOutdated();
  }
  return { send, pending, problem };
}

interface CommandDialogProps {
  readonly connection: Connection;
  readonly csrfToken: string;
  readonly onClose: () => void;
  /** Something changed: the page reads the connection again. */
  readonly onDone: () => Promise<void>;
  readonly onOutdated: () => void;
}

/** A value that is no secret, shown whole, with a button that copies it. */
export function PublicValue({ label, value }: { readonly label: string; readonly value: string }) {
  const t = useTranslations('connections');
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t('copied'));
    } catch {
      toast.error(t('copy-failed'));
    }
  }
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
      <bdi dir="ltr" className="min-w-0 text-sm wrap-anywhere">
        {value}
      </bdi>
      <Button
        size="sm"
        variant="secondary"
        aria-label={t('copy-value', { field: label })}
        onClick={() => void copy()}
      >
        {t('copy')}
      </Button>
    </span>
  );
}

/** A client id ends like every other one, so the characters of the secret name a key better. */
const secretsFirst = (fields: Connection['fields']): Connection['fields'] =>
  [...fields].sort((a, b) => Number(a.kind === 'public') - Number(b.kind === 'public'));

/** "ends in 41c7", or nothing for a set whose characters may not be shown. */
export const hintOf = (
  fields: Connection['fields'],
  hints: Readonly<Record<string, string | null>> | null,
): string | null =>
  secretsFirst(fields)
    .map(({ code }) => hints?.[code] ?? null)
    .find((hint) => hint !== null) ?? null;

export function RestoreDialog({
  connection,
  csrfToken,
  onClose,
  onDone,
  onOutdated,
}: CommandDialogProps) {
  const t = useTranslations('connections');
  const name = t(`service.${connection.service}.name`);
  const { send, pending, problem } = useConnectionCommand(
    connection,
    csrfToken,
    async () => {
      await onDone();
      toast.success(t('restore.done'));
    },
    onOutdated,
  );
  const inUse = connection.source === 'panel' ? secretsFirst(connection.fields) : [];
  // With several keys, name one that the restore changes.
  const changed = inUse.find(
    ({ code, hint }) =>
      hint !== null &&
      (connection.restorableHints?.[code] ?? null) !== null &&
      hint !== connection.restorableHints?.[code],
  );
  const now = changed?.hint ?? inUse.find(({ hint }) => hint !== null)?.hint ?? null;
  const before = hintOf(
    changed === undefined ? connection.fields : [changed],
    connection.restorableHints,
  );
  return (
    <Dialog
      open
      title={t('restore.title', { service: name })}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            {t('cancel')}
          </Button>
          <Button
            loading={pending}
            loadingLabel={t('testing')}
            onClick={() => void send('restore')}
          >
            {t('restore.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="m-0">
          {before !== null && now !== null
            ? t('restore.body', { before, now })
            : before !== null
              ? t('restore.body-removed', { before })
              : t('restore.body-plain')}
        </p>
        <PinnedFieldWarning connection={connection} />
        <ConnectionProblemBanner
          problem={problem}
          goOnLabel={t('restore.unchecked')}
          pending={pending}
          onGoOn={() => void send('restore', true)}
        />
        <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
      </div>
    </Dialog>
  );
}

export function RemoveDialog({
  connection,
  csrfToken,
  onClose,
  onDone,
  onOutdated,
}: CommandDialogProps) {
  const t = useTranslations('connections');
  // Only the previous key is left: all there is to say is that it leaked.
  const onlyPrevious = connection.source === 'none' && connection.reason !== 'unreadable';
  // A key of the server was never in the panel, so there is nothing here to bring back or delete.
  const fromServer = connection.source === 'server';
  const [how, setHow] = useState<'remove' | 'leaked'>(onlyPrevious ? 'leaked' : 'remove');
  const name = t(`service.${connection.service}.name`);
  const { send, pending, problem } = useConnectionCommand(
    connection,
    csrfToken,
    async () => {
      await onDone();
      toast.success(
        t(how === 'leaked' && fromServer ? 'remove.done-leaked-server' : `remove.done-${how}`),
      );
    },
    onOutdated,
  );
  return (
    <ConfirmAction
      open
      level={2}
      title={t(onlyPrevious ? 'remove.previous-title' : 'remove.title', { service: name })}
      rowName={name}
      body={
        <div className="flex flex-col gap-3">
          <p className="m-0">
            {onlyPrevious
              ? t('remove.previous-body', { service: name })
              : t(`service.${connection.service}.without`)}
          </p>
          {onlyPrevious ? null : (
            <RadioGroup
              legend={t('remove.why')}
              name="how"
              value={how}
              disabled={pending}
              onChange={(value) => setHow(value === 'leaked' ? 'leaked' : 'remove')}
              options={[
                {
                  value: 'remove',
                  label: t('remove.plain'),
                  help: t(fromServer ? 'remove.plain-server' : 'remove.plain-help'),
                },
                {
                  value: 'leaked',
                  label: t('remove.leaked'),
                  help: t(fromServer ? 'remove.leaked-server' : 'remove.leaked-help', {
                    service: name,
                  }),
                },
              ]}
            />
          )}
          {how === 'leaked' ? <ProviderLink service={connection.service} to="cancel-key" /> : null}
        </div>
      }
      stepUpNote={t('code-next')}
      confirmLabel={t(onlyPrevious ? 'remove.previous-confirm' : 'remove.confirm')}
      cancelLabel={t('cancel')}
      pending={pending}
      error={problem?.text ?? null}
      onConfirm={() => void send(how)}
      onCancel={onClose}
    />
  );
}

/** Opens the provider's own site in a new tab, to get a key or to cancel one. */
export function ProviderLink({
  service,
  to,
}: {
  readonly service: string;
  readonly to: 'get-key' | 'cancel-key';
}) {
  const t = useTranslations('connections');
  return (
    <a
      className="self-start text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
      href={connectionService(service)?.providerUrl}
      target="_blank"
      rel="noreferrer"
    >
      {t(`service.${service}.${to}`)} <span className="sr-only">{t('new-tab')}</span>
    </a>
  );
}

/** "Kept until 28 Dec 2026, 9:12 am AEST, then deleted." */
export function RestorableUntil({ until }: { readonly until: string }) {
  const t = useTranslations('connections');
  const instant = useInstant();
  return <>{t('previous-help', { at: instant(until) })}</>;
}
