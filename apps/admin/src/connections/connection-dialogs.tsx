'use client';

import { Banner, Button, ConfirmAction, Dialog, RadioGroup, TextField, toast } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { isStepUpCancelled, useGuardedCall } from '../step-up/step-up.tsx';
import { useInstant } from '../shared/panel-zone.tsx';
import { refusedWhyKey, sentences } from './errors.ts';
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
  mustAnswer,
  goOnLabel,
  pending,
  onGoOn,
}: {
  readonly problem: ConnectionProblem | null;
  /** The service must answer first: there is no way on without it. */
  readonly mustAnswer: boolean;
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
        {unanswered && !mustAnswer ? (
          <Button size="sm" variant="secondary" disabled={pending} onClick={onGoOn}>
            {goOnLabel}
          </Button>
        ) : null}
      </div>
    </Banner>
  );
}

/** Who the service belongs to, for sentences about the provider's own site ("Stripe webhooks" is Stripe). */
export function useProviderName(): (service: string) => string {
  const t = useTranslations('connections');
  return (service) =>
    t(
      t.has(`service.${service}.provider`)
        ? `service.${service}.provider`
        : `service.${service}.name`,
    );
}

/** That a changed webhook secret goes on for a day, and what to do instead when it leaked. */
function WebhookNote({
  connection,
  text,
}: {
  readonly connection: Connection;
  readonly text: 'replace.webhook' | 'restore.webhook';
}) {
  const t = useTranslations('connections');
  const locale = useLocale();
  const provider = useProviderName();
  const words = `service.${connection.service}`;
  const secrets = connection.fields.filter(({ webhook, set }) => webhook && set);
  if (secrets.length === 0) return null;
  return (
    <p className="m-0">
      {t(text, {
        field: new Intl.ListFormat(locale, {
          type: text === 'replace.webhook' ? 'disjunction' : 'conjunction',
        }).format(secrets.map(({ code }) => t(`${words}.field.${code}.inline`))),
        service: provider(connection.service),
        count: secrets.length,
      })}
    </p>
  );
}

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
  const keys = connection.fields.length;
  const words = `service.${connection.service}`;
  const several = connection.fields.length > 1;
  return (
    <Dialog
      open
      size="form"
      title={t('replace.title', { keys, service: t(`${words}.name`) })}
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
            loadingLabel={t(connection.tested ? 'testing' : 'saving')}
          >
            {t(connection.tested ? 'test-and-save' : 'save')}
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
          {t(connection.source === 'panel' ? 'replace.body' : 'replace.server', { keys })}
        </p>
        <WebhookNote connection={connection} text="replace.webhook" />
        <ConnectionProblemBanner
          problem={form.problem}
          mustAnswer={connection.mustAnswer}
          goOnLabel={t('save-unchecked')}
          pending={form.pending}
          onGoOn={() => void form.save(true)}
        />
        {connection.fields.map((field) => {
          const error = form.fieldErrors[field.code];
          const why = refusedWhyKey(error, connection.service);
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
                    ? sentences(t(`${words}.field.${field.code}.help`), t('optional'))
                    : t(`${words}.field.${field.code}.help`)
                  : sentences(
                      t(`${words}.field.${field.code}.help`),
                      several ? t('replace.blank') : null,
                    )
              }
              value={form.values[field.code] ?? ''}
              readOnly={form.pending}
              error={
                error === undefined
                  ? undefined
                  : sentences(
                      t(`field-error.${error}`, {
                        keys,
                        field: t(`${words}.field.${field.code}.label`),
                      }),
                      why === null ? null : t(why),
                    )
              }
              announceError
              onChange={(event) => form.change(field.code, event.target.value)}
            />
          );
        })}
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
  const problemOf = useConnectionProblem(connection);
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

/**
 * "ends in 41c7", or nothing for a key whose characters may not be shown, and for a service with
 * several: four characters do not say which one they are of.
 */
export const hintOf = (
  fields: Connection['fields'],
  hints: Readonly<Record<string, string | null>> | null,
): string | null => (fields.length === 1 ? (hints?.[fields[0]!.code] ?? null) : null);

export function RestoreDialog({
  connection,
  csrfToken,
  onClose,
  onDone,
  onOutdated,
}: CommandDialogProps) {
  const t = useTranslations('connections');
  const keys = connection.fields.length;
  const name = t(`service.${connection.service}.name`);
  const { send, pending, problem } = useConnectionCommand(
    connection,
    csrfToken,
    async () => {
      await onDone();
      toast.success(t('restore.done', { keys }));
    },
    onOutdated,
  );
  const now =
    connection.source === 'panel' && connection.fields.length === 1
      ? connection.fields[0]!.hint
      : null;
  const before = hintOf(connection.fields, connection.restorableHints);
  return (
    <Dialog
      open
      title={t('restore.title', { keys, service: name })}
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
            loadingLabel={t(connection.tested ? 'testing' : 'restoring')}
            onClick={() => void send('restore')}
          >
            {t('restore.confirm', { keys })}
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
              : t('restore.body-plain', { keys })}
          {connection.tested ? ` ${t('restore.test-first', { keys })}` : null}
        </p>
        <WebhookNote connection={connection} text="restore.webhook" />
        <ConnectionProblemBanner
          problem={problem}
          mustAnswer={connection.mustAnswer}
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
  const keys = connection.fields.length;
  // Only the previous key is left: all there is to say is that it leaked.
  const onlyPrevious = connection.source === 'none' && connection.reason !== 'unreadable';
  // A key of the server was never in the panel, so there is nothing here to bring back or delete.
  const fromServer = connection.source === 'server';
  const [how, setHow] = useState<'remove' | 'leaked'>(onlyPrevious ? 'leaked' : 'remove');
  const name = t(`service.${connection.service}.name`);
  const provider = useProviderName()(connection.service);
  const { send, pending, problem } = useConnectionCommand(
    connection,
    csrfToken,
    async () => {
      await onDone();
      toast.success(
        t(how === 'leaked' && fromServer ? 'remove.done-leaked-server' : `remove.done-${how}`, {
          keys,
        }),
      );
    },
    onOutdated,
  );
  return (
    <ConfirmAction
      open
      level={2}
      title={t(onlyPrevious ? 'remove.previous-title' : 'remove.title', { keys, service: name })}
      rowName={name}
      body={
        <div className="flex flex-col gap-3">
          <p className="m-0">
            {onlyPrevious
              ? t('remove.previous-body', { keys, service: provider })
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
                  label: t('remove.plain', { keys }),
                  help: t(fromServer ? 'remove.plain-server' : 'remove.plain-help', { keys }),
                },
                {
                  value: 'leaked',
                  label: t('remove.leaked', { keys }),
                  help: t(fromServer ? 'remove.leaked-server' : 'remove.leaked-help', {
                    keys,
                    service: provider,
                  }),
                },
              ]}
            />
          )}
          {how === 'leaked' ? <ProviderLink service={connection.service} to="cancel-key" /> : null}
        </div>
      }
      stepUpNote={t('code-next')}
      confirmLabel={t(onlyPrevious ? 'remove.previous-confirm' : 'remove.confirm', { keys })}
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
  const href = connectionService(service)?.providerUrl;
  if (href === undefined) return null;
  return (
    <a
      className="self-start text-sm font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
      href={href}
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
