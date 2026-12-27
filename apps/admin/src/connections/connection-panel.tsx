'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  SettingInput,
  SettingRow,
  SettingsPage,
  SettingsSection,
  SettingsViewOnlyBanner,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import { useSettingsChrome } from '../settings/settings-chrome.ts';
import {
  ConnectionProblemBanner,
  hintOf,
  inputTypeOf,
  KEY_INPUT,
  ProviderLink,
  PublicValue,
  RemoveDialog,
  ReplaceDialog,
  RestorableUntil,
  RestoreDialog,
  useProviderName,
} from './connection-dialogs.tsx';
import { ConnectionStatus, useLastCheck } from './connection-status.tsx';
import { ConnectionInUse } from './connections-list.tsx';
import { connectionProblemOf, refusedWhyKey, sentences } from './errors.ts';
import { connectionService } from './services.ts';
import {
  connectionChangesOf,
  connectionPath,
  CONNECTIONS_PATH,
  connectionsOf,
  type CheckOutcome,
  type Connection,
  type ConnectionChange,
  type ConnectionField,
} from './types.ts';
import { useConnectionProblem, useConnectionValues } from './use-connection-values.ts';

const ACTIONS_ROW = 'flex flex-wrap gap-3 px-5 py-4';
/** A block, so it wraps under its label instead of beside it. */
const VALUE = 'm-0 text-sm wrap-anywhere';

/**
 * One outside service: its key's status, and add, replace, restore and remove, each with its own
 * two-step code. A saved key is never shown again, only its last four characters. Every change is
 * followed by a fresh read; nothing is optimistic.
 */
export function ConnectionPanel({
  initial,
  initialHistory,
  marketName,
  canManage,
  csrfToken,
}: {
  readonly initial: Connection;
  /** Null: it could not be read. */
  readonly initialHistory: readonly ConnectionChange[] | null;
  readonly marketName: string;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('connections');
  const keys = initial.fields.length;
  const chrome = useSettingsChrome();
  const instant = useInstant();
  const lastCheck = useLastCheck();
  const problemOf = useConnectionProblem(initial);
  const [connection, setConnection] = useState(initial);
  const [history, setHistory] = useState(initialHistory);
  const [open, setOpen] = useState<'replace' | 'restore' | 'remove' | null>(null);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: 'attention' | 'critical';
    readonly text: string;
  } | null>(null);
  // Counts the changes that went through, here or by someone else. The form or button that was used is often gone by then, so
  // the heading of the key takes the focus.
  const heading = useRef<HTMLHeadingElement>(null);
  const [changes, setChanges] = useState(0);
  useEffect(() => {
    const at = document.activeElement;
    if (changes > 0 && (at === null || at === document.body)) heading.current?.focus();
  }, [changes]);
  const words = `service.${connection.service}`;
  const name = t(`${words}.name`);
  const provider = useProviderName()(connection.service);

  /** Reads the service again, with its history; says so when the page still shows the old state. */
  async function reload(): Promise<boolean> {
    const [fresh, history] = await Promise.all([
      callApi<unknown>('GET', CONNECTIONS_PATH),
      callApi<unknown>('GET', connectionPath(connection.service, 'history')),
    ]);
    const now = fresh.ok
      ? connectionsOf(fresh.body)?.find(({ service }) => service === connection.service)
      : undefined;
    if (now !== undefined) setConnection(now);
    setHistory(history.ok ? connectionChangesOf(history.body) : null);
    setNotice(now === undefined ? { tone: 'attention', text: t('reload-failed') } : null);
    return now !== undefined;
  }

  async function done() {
    setOpen(null);
    await reload();
    setChanges((count) => count + 1);
  }

  async function outdated() {
    setOpen(null);
    form.reset();
    if (await reload()) setNotice({ tone: 'attention', text: t('changed-by-someone') });
    setChanges((count) => count + 1);
  }

  const form = useConnectionValues({
    connection,
    csrfToken,
    onSaved: async () => {
      await done();
      toast.success(t('saved-toast', { keys }));
    },
    onOutdated: () => void outdated(),
  });

  async function test() {
    setTesting(true);
    setNotice(null);
    const answer = await callApi<{ readonly outcome: CheckOutcome }>(
      'POST',
      connectionPath(connection.service, 'test'),
      {},
      csrfToken,
    );
    if (answer.ok) {
      await reload();
      const { outcome } = answer.body;
      if (outcome === 'working') toast.success(t('test.working', { keys, service: name }));
      else {
        const why = refusedWhyKey(outcome, connection.service);
        setNotice({
          tone: outcome === 'refused' ? 'critical' : 'attention',
          text: sentences(
            t(`test.${outcome}`, { keys, service: name }),
            why === null ? null : t(why),
          ),
        });
      }
    } else {
      const problem = problemOf(answer.failure);
      if (problem.code === 'conflict') await outdated();
      else setNotice({ tone: 'critical', text: problem.text });
    }
    setTesting(false);
  }

  const { source } = connection;
  const has = source !== 'none';
  const { reason } = connection;
  const canEnter = canManage && connection.blockedBy === null && reason !== 'starting';
  const canRemove = canManage && (has || reason === 'unreadable');
  const inUseHelp =
    connection.inUse === 'off'
      ? t(
          connectionService(connection.service)?.developerSwitch
            ? `${words}.switch-help`
            : 'in-use-help',
          { keys },
        )
      : connection.inUse === 'always' || has || reason === 'starting'
        ? undefined
        : t(`${words}.on-without-key`);
  const blocked =
    connection.blockedBy === null
      ? null
      : connectionProblemOf({ code: connection.blockedBy, status: 409 });
  const before = hintOf(connection.fields, connection.restorableHints);

  const banners = [
    canManage ? null : (
      <SettingsViewOnlyBanner key="view-only" title={t('view-only.title')}>
        {t('view-only.body')}
      </SettingsViewOnlyBanner>
    ),
    notice === null ? null : (
      <Banner key="notice" tone={notice.tone}>
        {notice.text}
      </Banner>
    ),
    blocked === null ? null : (
      <Banner key="blocked" tone="attention">
        {t(blocked === 'high-risk' ? 'high-risk-service' : `error.${blocked}`, {
          keys,
          service: name,
        })}
      </Banner>
    ),
    reason === 'starting' ? (
      <Banner key="starting" tone="info">
        {t('starting', { keys })}
      </Banner>
    ) : null,
    reason === 'unreadable' ? (
      <Banner key="unreadable" tone="critical">
        {t('unreadable', { keys, service: name })}
      </Banner>
    ) : null,
    connection.lastAction === 'leaked' ? (
      <Banner key="leaked" tone="attention" title={t('leaked.title', { keys })}>
        <div className="flex flex-col items-start gap-2">
          <p>{t('leaked.body', { keys, service: provider })}</p>
          <ProviderLink service={connection.service} to="cancel-key" />
        </div>
      </Banner>
    ) : null,
  ].filter((node) => node !== null);

  /** What tells that a webhook secret is right, and how long the one before it still counts. */
  const webhookHelp = ({ webhook, set, firstEventAt, overlapUntil }: ConnectionField) =>
    webhook && set && source === 'panel' ? (
      <>
        {firstEventAt === null
          ? t('webhook.waiting', { service: provider })
          : t('webhook.first-event', { at: instant(firstEventAt) })}
        {overlapUntil === null ? null : ` ${t('webhook.overlap', { at: instant(overlapUntil) })}`}
      </>
    ) : undefined;

  const market =
    connection.scope === 'market' ? (
      <SettingRow plain label={t('market')}>
        <p className={VALUE}>{marketName}</p>
      </SettingRow>
    ) : null;

  const dialog = { connection, csrfToken, onOutdated: () => void outdated() };
  const closeDialog = () => setOpen(null);

  return (
    <SettingsPage
      title={name}
      statusBadge={<ConnectionStatus connection={connection} />}
      actions={
        canManage && connection.testable ? (
          <Button
            variant="secondary"
            loading={testing}
            loadingLabel={t('testing')}
            onClick={() => void test()}
          >
            {t('test-connection')}
          </Button>
        ) : undefined
      }
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
      dirty={!has && Object.values(form.values).some((value) => value !== '')}
      dirtyCount={1}
      leave={chrome.leave}
      overlay={
        open === 'replace' ? (
          <ReplaceDialog
            connection={connection}
            form={form}
            onClose={() => {
              closeDialog();
              form.reset();
            }}
          />
        ) : open === 'restore' ? (
          <RestoreDialog {...dialog} onClose={closeDialog} onDone={done} />
        ) : open === 'remove' ? (
          <RemoveDialog {...dialog} onClose={closeDialog} onDone={done} />
        ) : null
      }
    >
      <SettingsSection
        headingRef={heading}
        title={t(connection.fields.length > 1 ? 'section.keys' : 'section.key')}
        description={has || reason === 'starting' ? t(`${words}.about`) : t(`${words}.without`)}
      >
        {market}
        {has ? (
          <>
            {connection.fields.map((field) => {
              const label = t(`${words}.field.${field.code}.label`);
              return (
                <SettingRow key={field.code} plain label={label} help={webhookHelp(field)}>
                  {!field.set ? (
                    <p className={VALUE}>{t('status.not-set')}</p>
                  ) : field.value !== null ? (
                    <PublicValue label={label} value={field.value} />
                  ) : (
                    <p className={VALUE}>
                      {source === 'server'
                        ? t('on-server')
                        : field.hint === null
                          ? t('saved-hidden')
                          : t('ends-in', { hint: field.hint })}
                    </p>
                  )}
                </SettingRow>
              );
            })}
            {connection.updatedAt === null ? null : (
              <SettingRow plain label={t('saved')}>
                <p className={VALUE}>
                  {t('saved-by', {
                    at: instant(connection.updatedAt),
                    who: connection.updatedBy ?? t('someone'),
                  })}
                </p>
              </SettingRow>
            )}
            <SettingRow plain label={t('column.last-check')}>
              <p className={VALUE}>{lastCheck(connection, name)}</p>
            </SettingRow>
          </>
        ) : canEnter ? (
          <form
            ref={form.element}
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.save();
            }}
          >
            {connection.fields.map((field, index) => {
              const error = form.fieldErrors[field.code];
              const why = refusedWhyKey(error, connection.service);
              const label = t(`${words}.field.${field.code}.label`);
              return (
                <SettingRow
                  key={field.code}
                  label={label}
                  help={
                    <>
                      {t(`${words}.field.${field.code}.help`)}
                      {index === 0 ? (
                        <>
                          {' '}
                          <ProviderLink service={connection.service} to="get-key" />
                        </>
                      ) : null}
                    </>
                  }
                  error={
                    error === undefined
                      ? undefined
                      : sentences(
                          t(`field-error.${error}`, { keys, field: label }),
                          why === null ? null : t(why),
                        )
                  }
                >
                  <SettingInput
                    {...KEY_INPUT}
                    name={field.code}
                    type={inputTypeOf(field)}
                    showLabel={t('show')}
                    hideLabel={t('hide')}
                    readOnly={form.pending}
                    className="read-only:bg-subtle"
                    placeholder={t(`${words}.field.${field.code}.placeholder`)}
                    value={form.values[field.code] ?? ''}
                    onChange={(event) => form.change(field.code, event.target.value)}
                  />
                </SettingRow>
              );
            })}
            <div className="flex flex-col items-start gap-3 border-b border-line-row px-5 py-4">
              <ConnectionProblemBanner
                problem={form.problem}
                mustAnswer={connection.mustAnswer}
                goOnLabel={t('save-unchecked')}
                pending={form.pending}
                onGoOn={() => void form.save(true)}
              />
              <Button
                type="submit"
                loading={form.pending}
                loadingLabel={t(connection.tested ? 'testing' : 'saving')}
              >
                {t(connection.tested ? 'test-and-save' : 'save')}
              </Button>
              <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
            </div>
          </form>
        ) : null}
        {connection.restorableUntil === null ? null : (
          <SettingRow
            plain
            label={before === null ? t('previous', { keys }) : t('previous-hint', { hint: before })}
            help={<RestorableUntil until={connection.restorableUntil} />}
          >
            <div className="flex flex-wrap gap-3">
              {canEnter ? (
                <Button size="sm" variant="secondary" onClick={() => setOpen('restore')}>
                  {t('restore.open')}
                </Button>
              ) : null}
              {canManage && !canRemove ? (
                <Button size="sm" variant="destructive" onClick={() => setOpen('remove')}>
                  {t('remove.previous-confirm')}
                </Button>
              ) : null}
            </div>
          </SettingRow>
        )}
        {connection.inUse === 'always' ? null : (
          <SettingRow plain label={t(`${words}.switch`)} help={inUseHelp}>
            <div className={VALUE}>
              <ConnectionInUse connection={connection} />
            </div>
          </SettingRow>
        )}
        {canRemove ? (
          <div className={ACTIONS_ROW}>
            {has && canEnter ? (
              <Button variant="secondary" onClick={() => setOpen('replace')}>
                {t('replace.open', { keys })}
              </Button>
            ) : null}
            <Button variant="destructive" onClick={() => setOpen('remove')}>
              {t('remove.open', { keys })}
            </Button>
          </div>
        ) : null}
      </SettingsSection>
      <ConnectionHistory
        changes={history}
        fields={connection.fields}
        onRetry={() => void reload()}
      />
    </SettingsPage>
  );
}

function ConnectionHistory({
  changes,
  fields,
  onRetry,
}: {
  readonly changes: readonly ConnectionChange[] | null;
  readonly fields: Connection['fields'];
  readonly onRetry: () => void;
}) {
  const t = useTranslations('connections');
  const keys = fields.length;
  const instant = useInstant();
  const head = 'px-5 py-3 text-start font-medium';
  return (
    <SettingsSection title={t('history.title')}>
      {changes === null ? (
        <div className="flex flex-col items-start gap-3 px-5 py-4 text-sm">
          <p className="m-0">{t('history.failed')}</p>
          <Button size="sm" variant="secondary" onClick={onRetry}>
            {t('history.retry')}
          </Button>
        </div>
      ) : changes.length === 0 ? (
        <p className="m-0 px-5 py-4 text-sm text-fg-muted">{t('history.empty')}</p>
      ) : (
        <div className="relative overflow-x-auto">
          <table className={CARD_TABLE.table}>
            <caption className="sr-only">{t('history.title')}</caption>
            <thead className={CARD_TABLE.head}>
              <tr>
                {(['when', 'who', 'what'] as const).map((column) => (
                  <th key={column} scope="col" className={head}>
                    {t(`history.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className={CARD_TABLE.body}>
              {changes.map(({ version, action, hints, changedAt, changedBy }) => {
                const hint = hintOf(fields, hints);
                return (
                  <tr key={version} className={`${CARD_TABLE.row} max-lg:px-5`}>
                    <td className={`${CARD_TABLE.cell} lg:px-5`}>
                      <time dateTime={changedAt}>{instant(changedAt)}</time>
                    </td>
                    <td className={`${CARD_TABLE.labelled} lg:px-5`} data-label={t('history.who')}>
                      <bdi>{changedBy ?? t('someone')}</bdi>
                    </td>
                    <td className={`${CARD_TABLE.labelled} lg:px-5`} data-label={t('history.what')}>
                      <span className="inline-flex flex-wrap items-center gap-2">
                        {t(`history.action.${action}`, { keys })}
                        {hint === null ? null : (
                          <Badge tone="neutral">{t('ends-in', { hint })}</Badge>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </SettingsSection>
  );
}
