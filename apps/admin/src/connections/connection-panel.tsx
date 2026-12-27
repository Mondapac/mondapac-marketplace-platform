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
import { useState } from 'react';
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
} from './connection-dialogs.tsx';
import { ConnectionStatus, useLastCheck } from './connection-status.tsx';
import { ConnectionInUse } from './connections-list.tsx';
import { connectionProblemOf } from './errors.ts';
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
  const chrome = useSettingsChrome();
  const instant = useInstant();
  const lastCheck = useLastCheck();
  const problemOf = useConnectionProblem(initial.service);
  const [connection, setConnection] = useState(initial);
  const [history, setHistory] = useState(initialHistory);
  const [open, setOpen] = useState<'replace' | 'restore' | 'remove' | null>(null);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{
    readonly tone: 'attention' | 'critical';
    readonly text: string;
  } | null>(null);
  const words = `service.${connection.service}`;
  const name = t(`${words}.name`);

  /** Reads the service again, with its history; says so when the page still shows the old state. */
  async function reload(): Promise<boolean> {
    const [fresh, changes] = await Promise.all([
      callApi<unknown>('GET', CONNECTIONS_PATH),
      callApi<unknown>('GET', connectionPath(connection.service, 'history')),
    ]);
    const now = fresh.ok
      ? connectionsOf(fresh.body)?.find(({ service }) => service === connection.service)
      : undefined;
    if (now !== undefined) setConnection(now);
    setHistory(changes.ok ? connectionChangesOf(changes.body) : null);
    setNotice(now === undefined ? { tone: 'attention', text: t('reload-failed') } : null);
    return now !== undefined;
  }

  async function outdated() {
    setOpen(null);
    form.reset();
    if (await reload()) setNotice({ tone: 'attention', text: t('changed-by-someone') });
  }

  const form = useConnectionValues({
    connection,
    csrfToken,
    onSaved: async () => {
      setOpen(null);
      await reload();
      toast.success(t('saved-toast'));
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
      if (outcome === 'working') toast.success(t('test.working', { service: name }));
      else {
        setNotice({
          tone: outcome === 'refused' ? 'critical' : 'attention',
          text: t(`test.${outcome}`, { service: name }),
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
  const canEnter = canManage && connection.blockedBy === null;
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
        {t(blocked === 'high-risk' ? 'high-risk-service' : `error.${blocked}`, { service: name })}
      </Banner>
    ),
    connection.reason === 'unreadable' || connection.reason === 'starting' ? (
      <Banner key="unreadable" tone="critical">
        {t('unreadable', { service: name })}
      </Banner>
    ) : null,
    connection.lastAction === 'leaked' ? (
      <Banner key="leaked" tone="attention" title={t('leaked.title')}>
        <div className="flex flex-col items-start gap-2">
          <p>{t('leaked.body', { service: name })}</p>
          <ProviderLink service={connection.service} />
        </div>
      </Banner>
    ) : null,
  ].filter((node) => node !== null);

  /** What tells that a webhook secret is right, and how long the one before it still counts. */
  const webhookHelp = ({ webhook, set, firstEventAt }: ConnectionField) =>
    webhook && set ? (
      <>
        {firstEventAt === null
          ? t('webhook.waiting', { service: name })
          : t('webhook.first-event', { at: instant(firstEventAt) })}
        {connection.overlapUntil === null
          ? null
          : ` ${t('webhook.overlap', { at: instant(connection.overlapUntil) })}`}
      </>
    ) : undefined;

  const market =
    connection.scope === 'market' ? (
      <SettingRow plain label={t('market')}>
        <span className="text-sm">{marketName}</span>
      </SettingRow>
    ) : null;

  const dialog = { connection, csrfToken, onOutdated: () => void outdated() };
  const closeDialog = () => setOpen(null);
  const done = async () => {
    setOpen(null);
    await reload();
  };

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
        title={t(connection.fields.length > 1 ? 'section.keys' : 'section.key')}
        description={has ? t(`${words}.about`) : t(`${words}.without`)}
      >
        {market}
        {has ? (
          <>
            {connection.fields.map((field) => {
              const label = t(`${words}.field.${field.code}.label`);
              return (
                <SettingRow key={field.code} plain label={label} help={webhookHelp(field)}>
                  {!field.set ? (
                    <span className="text-sm">{t('status.not-set')}</span>
                  ) : field.value !== null ? (
                    <PublicValue label={label} value={field.value} />
                  ) : (
                    <span className="text-sm">
                      {source === 'server'
                        ? t('on-server')
                        : field.hint === null
                          ? t('saved-hidden')
                          : t('ends-in', { hint: field.hint })}
                    </span>
                  )}
                </SettingRow>
              );
            })}
            {connection.updatedAt === null ? null : (
              <SettingRow plain label={t('saved')}>
                <span className="text-sm">
                  {t('saved-by', {
                    at: instant(connection.updatedAt),
                    who: connection.updatedBy ?? t('someone'),
                  })}
                </span>
              </SettingRow>
            )}
            <SettingRow plain label={t('column.last-check')}>
              <span className="text-sm">{lastCheck(connection, name)}</span>
            </SettingRow>
          </>
        ) : canEnter ? (
          <form
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void form.save();
            }}
          >
            {connection.fields.map((field) => {
              const error = form.fieldErrors[field.code];
              const label = t(`${words}.field.${field.code}.label`);
              return (
                <SettingRow
                  key={field.code}
                  label={label}
                  help={t(`${words}.field.${field.code}.help`)}
                  error={
                    error === undefined ? undefined : t(`field-error.${error}`, { field: label })
                  }
                  disabled={form.pending}
                >
                  <SettingInput
                    {...KEY_INPUT}
                    name={field.code}
                    type={inputTypeOf(field)}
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
                goOnLabel={t('save-unchecked')}
                pending={form.pending}
                onGoOn={() => void form.save(true)}
              />
              <Button type="submit" loading={form.pending} loadingLabel={t('testing')}>
                {t('test-and-save')}
              </Button>
              <p className="m-0 text-sm text-fg-muted">{t('code-next')}</p>
              {connection.lastAction === 'leaked' ? null : (
                <ProviderLink service={connection.service} />
              )}
            </div>
          </form>
        ) : null}
        {connection.restorableUntil === null ? null : (
          <SettingRow
            plain
            label={before === null ? t('previous') : t('previous-hint', { hint: before })}
            help={<RestorableUntil until={connection.restorableUntil} />}
          >
            {canEnter ? (
              <Button size="sm" variant="secondary" onClick={() => setOpen('restore')}>
                {t('restore.open')}
              </Button>
            ) : null}
          </SettingRow>
        )}
        {connection.inUse === 'always' ? null : (
          <SettingRow plain label={t(`${words}.switch`)} help={t('in-use-help')}>
            <span className="text-sm">
              <ConnectionInUse connection={connection} />
            </span>
          </SettingRow>
        )}
        {has && canManage ? (
          <div className={ACTIONS_ROW}>
            {canEnter ? (
              <Button variant="secondary" onClick={() => setOpen('replace')}>
                {t('replace.open')}
              </Button>
            ) : null}
            <Button variant="destructive" onClick={() => setOpen('remove')}>
              {t('remove.open')}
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
                <tr key={version} className={CARD_TABLE.row}>
                  <td className={`${CARD_TABLE.cell} lg:px-5`}>
                    <time dateTime={changedAt}>{instant(changedAt)}</time>
                  </td>
                  <td className={`${CARD_TABLE.labelled} lg:px-5`} data-label={t('history.who')}>
                    <bdi>{changedBy ?? t('someone')}</bdi>
                  </td>
                  <td className={`${CARD_TABLE.labelled} lg:px-5`} data-label={t('history.what')}>
                    <span className="inline-flex flex-wrap items-center gap-2">
                      {t(`history.action.${action}`)}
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
      )}
    </SettingsSection>
  );
}
