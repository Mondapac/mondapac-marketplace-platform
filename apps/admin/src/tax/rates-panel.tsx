'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  ConfirmAction,
  Dialog,
  Menu,
  SettingsPage,
  toast,
  type BadgeProps,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { DecisionDialog } from './decision-dialog.tsx';
import { isOutdated } from './errors.ts';
import { percentOf, rateOf, rateRows, startInMarket } from './rates.ts';
import { TryDialog } from './try-dialog.tsx';
import {
  TAX_RATE_VERSIONS_PATH,
  type RateTable,
  type RateVersion,
  type RateVersionList,
  type VersionState,
} from './types.ts';
import { useRateLabels } from './use-rate-labels.ts';
import { useTaxCall } from './use-tax-call.ts';
import { VersionDrawer } from './version-drawer.tsx';
import { ViewDialog } from './view-dialog.tsx';

const TONES: Readonly<Record<VersionState, BadgeProps['tone']>> = {
  draft: 'neutral',
  scheduled: 'info',
  'in-force': 'success',
  ended: 'neutral',
  cancelled: 'neutral',
  retired: 'neutral',
};

type Open =
  | { readonly kind: 'new' | 'try' | 'view-built-in' }
  | { readonly kind: 'edit' | 'view' | 'schedule' | 'cancel' | 'discard'; readonly id: string };

/**
 * Settings, Money & tax, Tax rates (ADR-0073 decision 1; tax section PR 0.3): the dated versions of
 * the Market's rates and, last, the built-in ones. A version is prepared as a draft, scheduled with a
 * reason and a two-step code, and never changes after that; a placed order keeps its tax. The server
 * answers drive the page: after every change the list is read again. Without the manage key the page
 * only shows, and "Try an amount" works.
 */
export function RatesPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: RateVersionList;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('tax');
  const locale = useLocale();
  const [list, setList] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [outdated, setOutdated] = useState(false);
  const labelOf = useRateLabels(list.categories);
  /** Reasons typed so far, kept while the page is open: the way to the draft and back loses none. */
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>({});
  const close = () => setOpen(null);

  /** Reads the list again; false when that failed and the page still shows the old one. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<RateVersionList>('GET', TAX_RATE_VERSIONS_PATH);
    if (fresh.ok) setList(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  // Commission and "no category" are in View: the table keeps the rates a price is made of.
  const columns = rateRows(list.categories).filter(
    ({ kind }) => kind === 'category' || kind === 'delivery',
  );
  const inForce = list.versions.find(({ id }) => id === list.inForceId);
  const started = list.versions.filter(({ state }) => state === 'in-force' || state === 'ended');
  const starts = started.map(({ startsAt }) => startsAt);
  const firstStart = starts.includes(null)
    ? null
    : (starts.filter((start) => start !== null).sort()[0] ?? null);
  const at = (iso: string) => startInMarket(iso, locale, list.timeZone);
  const startOf = ({ state, startsAt, takenOver, startsNow }: RateVersion): string => {
    if (startsAt !== null) return at(startsAt);
    if (state === 'retired') return t('start-never');
    if (takenOver) return t('start-unknown');
    return startsNow ? t('start-at-once') : t('start-never');
  };
  const builtInState: VersionState = started.length === 0 ? 'in-force' : 'ended';
  const builtInStarts =
    builtInState === 'in-force'
      ? t('start-always')
      : firstStart === null
        ? t('start-before-unknown')
        : t('start-before', { at: at(firstStart) });

  const rateCells = (rates: RateTable | null) =>
    columns.map((row) => {
      const bps = rates === null ? null : rateOf(rates, row);
      const label = labelOf(row);
      return (
        <td
          key={row.kind === 'category' ? `category-${row.code}` : row.kind}
          className={`${CARD_TABLE.labelled} tabular-nums`}
          data-label={label}
        >
          <span>{bps === null ? t('unreadable') : percentOf(bps, locale)}</span>
        </td>
      );
    });

  const itemsOf = ({ id, state }: RateVersion) => {
    const item = (kind: Exclude<Open['kind'], 'new' | 'try' | 'view-built-in'>, label: string) => ({
      id: kind,
      label,
      onSelect: () => setOpen({ kind, id }),
    });
    const critical = { tone: 'critical' as const };
    return [
      item('view', t('menu.view')),
      ...(canManage && state === 'draft'
        ? [
            item('edit', t('menu.edit')),
            item('schedule', t('menu.schedule')),
            { ...item('discard', t('menu.discard')), ...critical },
          ]
        : []),
      ...(canManage && state === 'scheduled'
        ? [{ ...item('cancel', t('menu.cancel')), ...critical }]
        : []),
    ];
  };

  const chosen =
    open !== null && 'id' in open ? list.versions.find(({ id }) => id === open.id) : undefined;
  const actionable = { edit: 'draft', schedule: 'draft', discard: 'draft', cancel: 'scheduled' };
  /** The version left the state the open form is for: another admin was first. */
  const moved =
    open !== null &&
    'id' in open &&
    open.kind !== 'view' &&
    chosen?.state !== actionable[open.kind];

  const head = 'px-4 py-3 text-start font-medium';
  return (
    <SettingsPage
      title={t('title')}
      actions={
        <>
          <Button variant="secondary" onClick={() => setOpen({ kind: 'try' })}>
            {t('try-button')}
          </Button>
          {canManage ? <Button onClick={() => setOpen({ kind: 'new' })}>{t('new')}</Button> : null}
        </>
      }
      banner={
        outdated ? (
          <Banner tone="attention">{t('reload-failed')}</Banner>
        ) : canManage ? undefined : (
          <Banner tone="info">{t('read-only')}</Banner>
        )
      }
    >
      <div className="relative overflow-x-auto rounded-lg border border-line bg-surface">
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              <th scope="col" className={head}>
                {t('col.version')}
              </th>
              <th scope="col" className={head}>
                {t('col.status')}
              </th>
              <th scope="col" className={head}>
                {t('col.starts')}
              </th>
              {columns.map((row) => (
                <th
                  key={row.kind === 'category' ? `category-${row.code}` : row.kind}
                  scope="col"
                  className={head}
                >
                  {labelOf(row)}
                </th>
              ))}
              <th scope="col" className={head}>
                {t('col.changed-by')}
              </th>
              <th scope="col" className={CARD_TABLE.actionsHead}>
                {t('col.actions')}
              </th>
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {list.versions.map((version) => (
              <tr key={version.id} className={CARD_TABLE.row}>
                <td className={`${CARD_TABLE.cell} break-words font-medium text-fg`}>
                  <bdi>{version.name}</bdi>
                </td>
                <td className={CARD_TABLE.corner}>
                  <Badge tone={TONES[version.state]}>{t(`state.${version.state}`)}</Badge>
                </td>
                <td className={CARD_TABLE.labelled} data-label={t('col.starts')}>
                  <span>{startOf(version)}</span>
                </td>
                {rateCells(version.rates)}
                <td className={CARD_TABLE.labelled} data-label={t('col.changed-by')}>
                  <bdi>{version.updatedBy ?? t('unknown-admin')}</bdi>
                </td>
                <td className={CARD_TABLE.actions}>
                  <Menu label={t('actions-for', { name: version.name })} items={itemsOf(version)} />
                </td>
              </tr>
            ))}
            <tr className={CARD_TABLE.row}>
              <td className={`${CARD_TABLE.cell} font-medium text-fg`}>{t('built-in')}</td>
              <td className={CARD_TABLE.corner}>
                <Badge tone={TONES[builtInState]}>{t(`state.${builtInState}`)}</Badge>
              </td>
              <td className={CARD_TABLE.labelled} data-label={t('col.starts')}>
                <span>{builtInStarts}</span>
              </td>
              {rateCells(list.builtIn)}
              <td className={CARD_TABLE.labelled} data-label={t('col.changed-by')}>
                <span>{t('system')}</span>
              </td>
              <td className={CARD_TABLE.actions}>
                <Menu
                  label={t('actions-for', { name: t('built-in') })}
                  items={[
                    {
                      id: 'view',
                      label: t('menu.view'),
                      onSelect: () => setOpen({ kind: 'view-built-in' }),
                    },
                  ]}
                />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      {open?.kind === 'try' ? (
        <TryDialog list={list} csrfToken={csrfToken} onClose={close} />
      ) : null}
      {open?.kind === 'new' || (open?.kind === 'edit' && chosen !== undefined) ? (
        <VersionDrawer
          list={list}
          draft={open.kind === 'edit' ? (chosen ?? null) : null}
          rates={(open.kind === 'edit' ? chosen?.rates : inForce?.rates) ?? list.builtIn}
          csrfToken={csrfToken}
          onClose={close}
          onSaved={() => void reload()}
        />
      ) : null}
      {(open?.kind === 'schedule' || open?.kind === 'cancel') && chosen !== undefined && !moved ? (
        <DecisionDialog
          kind={open.kind}
          list={list}
          version={chosen}
          csrfToken={csrfToken}
          reason={reasons[`${open.kind}-${chosen.id}`] ?? ''}
          onReason={(reason) =>
            setReasons((all) => ({ ...all, [`${open.kind}-${chosen.id}`]: reason }))
          }
          onClose={close}
          onEdit={(readAgain) => {
            const edit = () => setOpen({ kind: 'edit', id: chosen.id });
            if (readAgain) void reload().then((read) => read && edit());
            else edit();
          }}
          onReload={reload}
        />
      ) : null}
      {(open?.kind === 'schedule' || open?.kind === 'cancel') && moved ? (
        <Dialog
          open
          title={t('moved-title')}
          onClose={close}
          actions={<Button onClick={close}>{t('moved-ok')}</Button>}
        >
          <p className="m-0">{t('moved-body')}</p>
        </Dialog>
      ) : null}
      {open?.kind === 'discard' && chosen !== undefined ? (
        <DiscardDialog version={chosen} csrfToken={csrfToken} onClose={close} onReload={reload} />
      ) : null}
      {open?.kind === 'view' && chosen !== undefined ? (
        <ViewDialog
          list={list}
          version={chosen}
          status={t(`state.${chosen.state}`)}
          starts={startOf(chosen)}
          onClose={close}
        />
      ) : null}
      {open?.kind === 'view-built-in' ? (
        <ViewDialog
          list={list}
          version={null}
          status={t(`state.${builtInState}`)}
          starts={builtInStarts}
          onClose={close}
        />
      ) : null}
    </SettingsPage>
  );
}

/** Discarding a draft asks first; it charges nothing yet, so no reason and no code. */
function DiscardDialog({
  version,
  csrfToken,
  onClose,
  onReload,
}: {
  readonly version: RateVersion;
  readonly csrfToken: string;
  readonly onClose: () => void;
  readonly onReload: () => Promise<boolean>;
}) {
  const t = useTranslations('tax.discard');
  const errors = useTranslations('tax.error');
  const { send, pending, problem } = useTaxCall(csrfToken);

  async function discard() {
    const path = `${TAX_RATE_VERSIONS_PATH}/${encodeURIComponent(version.id)}/discard`;
    if ((await send('POST', path, { version: version.version })) === null) return;
    onClose();
    toast.success(t('done'));
    await onReload();
  }

  return (
    <ConfirmAction
      open
      level={2}
      title={t('title', { name: version.name })}
      body={t('body')}
      rowName={version.name}
      confirmLabel={t('confirm')}
      cancelLabel={t('keep')}
      pending={pending}
      error={problem === null ? undefined : errors(problem)}
      onConfirm={() => void discard()}
      onCancel={() => {
        onClose();
        if (isOutdated(problem)) void onReload();
      }}
    />
  );
}
