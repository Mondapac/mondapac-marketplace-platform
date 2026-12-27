'use client';

import {
  Badge,
  Banner,
  Button,
  CARD_TABLE,
  Dialog,
  Menu,
  SettingsPage,
  SwitchRow,
  type BadgeProps,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { useInstant } from '../shared/panel-zone.tsx';
import {
  LawRuleCancelDialog,
  LawRuleChangeDialog,
  LawRuleHoldDialog,
} from './law-rule-dialogs.tsx';
import {
  LawRuleApproveDialog,
  LawRuleProposals,
  LawRuleWithdrawDialog,
} from './law-rule-proposals.tsx';
import { useRuleWords } from './law-rules.ts';
import {
  LAW_RULES_PATH,
  type LawRule,
  type LawRuleCode,
  type LawRuleHold,
  type LawRules,
  type LawRuleState,
  type LawRuleValues,
  type LawRuleVersion,
} from './law-rules-types.ts';
import { startInMarket } from './rates.ts';

const TONES: Readonly<Record<LawRuleState, BadgeProps['tone']>> = {
  scheduled: 'info',
  'in-force': 'success',
  ended: 'neutral',
  cancelled: 'neutral',
};

type HoldState = 'placed' | 'ending-word' | 'end-cancelled' | 'ended';
const HOLD_TONES: Readonly<Record<HoldState, BadgeProps['tone']>> = {
  placed: 'attention',
  'ending-word': 'attention',
  'end-cancelled': 'neutral',
  ended: 'neutral',
};
/** The clean-up of seller applications is switched off on every platform until its conditions are met. */
const offHelp = (rule: LawRuleCode, held: boolean) =>
  held ? 'hold.on' : rule === 'seller-applications' ? 'hold.off-clean-up' : 'hold.off';

type Open =
  | { readonly kind: 'change'; readonly rule: LawRuleCode }
  | { readonly kind: 'hold'; readonly rule: LawRuleCode; readonly held: boolean }
  | { readonly kind: 'view' | 'cancel'; readonly id: string }
  | { readonly kind: 'approve' | 'withdraw'; readonly proposalId: string };

/**
 * Settings, Law & tax, Rules (ADR-0076): the numbers a law or an adviser sets, what applies now, and
 * every change with its start. A change is scheduled with a reason and a two-step code and never
 * edited; before its start it can be cancelled. The server answers drive the page.
 */
export function LawRulesPanel({
  initial,
  canManage,
  csrfToken,
}: {
  readonly initial: LawRules;
  readonly canManage: boolean;
  readonly csrfToken: string;
}) {
  const t = useTranslations('law-rules');
  const locale = useLocale();
  const instant = useInstant();
  const [page, setPage] = useState(initial);
  const [open, setOpen] = useState<Open | null>(null);
  const [outdated, setOutdated] = useState(false);
  const words = useRuleWords(page.currency);
  const close = () => setOpen(null);

  /** Reads the page again; false when that failed and it still shows the old answers. */
  async function reload(): Promise<boolean> {
    const fresh = await callApi<LawRules>('GET', LAW_RULES_PATH);
    if (fresh.ok) setPage(fresh.body);
    else if (fresh.failure.status === 401) window.location.assign('/session-ended');
    setOutdated(!fresh.ok);
    return fresh.ok;
  }

  const at = (iso: string) => startInMarket(iso, locale, page.timeZone);
  const who = (name: string | null) => name ?? t('unknown-admin');
  const nameOf = (rule: LawRuleCode) => t(`rule.${rule}.name`);
  const fieldsOf = (rule: LawRuleCode) => page.rules.find((row) => row.rule === rule)?.fields ?? [];
  const valuesOf = (rule: LawRuleCode, values: LawRuleValues | null, unreadable: boolean) =>
    values === null ? (
      <span>{t(unreadable ? 'unreadable' : 'none')}</span>
    ) : (
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {words.lines(fieldsOf(rule), values).map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    );
  const scheduledOf = ({ rule }: LawRule) =>
    page.versions
      .filter((version) => version.rule === rule && version.state === 'scheduled')
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));

  /** What a decision about a hold comes to: an end is only planned, and can be taken back before its day. */
  const stateOf = (hold: LawRuleHold): HoldState => {
    if (hold.held) return 'placed';
    const keptOn = page.holds.some(
      (later) =>
        later.rule === hold.rule &&
        later.held &&
        Date.parse(later.decidedAt) > Date.parse(hold.decidedAt) &&
        Date.parse(later.decidedAt) < Date.parse(hold.effectiveAt),
    );
    if (keptOn) return 'end-cancelled';
    return Date.parse(hold.effectiveAt) > Date.parse(page.now) ? 'ending-word' : 'ended';
  };

  const asked =
    open !== null && 'rule' in open ? page.rules.find(({ rule }) => rule === open.rule) : undefined;
  const chosen =
    open !== null && 'id' in open ? page.versions.find(({ id }) => id === open.id) : undefined;
  const waiting =
    open !== null && 'proposalId' in open
      ? page.proposals.find(({ id }) => id === open.proposalId)
      : undefined;
  const unreadable = page.rules.some(({ inForce }) => inForce.unreadable);

  const head = 'px-4 py-3 text-start font-medium';
  const box = 'relative overflow-x-auto rounded-lg border border-line bg-surface';
  const banners = [
    canManage ? null : (
      <Banner key="read-only" tone="info">
        {t('read-only')}
      </Banner>
    ),
    outdated ? (
      <Banner key="outdated" tone="attention">
        {t('reload-failed')}
      </Banner>
    ) : null,
    unreadable ? (
      <Banner key="unreadable" tone="critical">
        {t('unreadable-banner')}
      </Banner>
    ) : null,
  ].filter((banner) => banner !== null);

  return (
    <SettingsPage
      title={t('title')}
      banner={
        banners.length === 0 ? undefined : <div className="flex flex-col gap-3">{banners}</div>
      }
    >
      <LawRuleProposals
        page={page}
        canManage={canManage}
        onOpen={(kind, proposalId) => setOpen({ kind, proposalId })}
      />
      {page.proposals.length === 0 ? null : (
        <h2 className="m-0 text-lg font-semibold">{t('current')}</h2>
      )}
      <div className={box}>
        <table className={CARD_TABLE.table}>
          <caption className="sr-only">{t('title')}</caption>
          <thead className={CARD_TABLE.head}>
            <tr>
              {['rule', 'in-force', 'since', 'next'].map((column) => (
                <th key={column} scope="col" className={head}>
                  {t(`col.${column}`)}
                </th>
              ))}
              {canManage ? (
                <th scope="col" className={CARD_TABLE.actionsHead}>
                  <span className="sr-only">{t('col.actions')}</span>
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody className={CARD_TABLE.body}>
            {page.rules.map((row) => {
              const [next, ...later] = scheduledOf(row);
              const waits = page.proposals.some(
                ({ rule, kind }) => rule === row.rule && kind !== 'release',
              );
              return (
                <tr key={row.rule} className={CARD_TABLE.row}>
                  <td className={CARD_TABLE.cell}>
                    <span className="font-medium text-fg">{nameOf(row.rule)}</span>
                    <p className="m-0 mt-1 max-w-prose text-sm text-fg-muted">
                      {t(`rule.${row.rule}.about`)}
                    </p>
                  </td>
                  <td className={CARD_TABLE.labelled} data-label={t('col.in-force')}>
                    {valuesOf(row.rule, row.inForce.values, row.inForce.unreadable)}
                  </td>
                  <td
                    className={
                      row.inForce.since === null
                        ? `${CARD_TABLE.cell} max-lg:hidden`
                        : CARD_TABLE.labelled
                    }
                    data-label={t('col.since')}
                  >
                    <span>
                      {row.inForce.since === null ? t('starting') : at(row.inForce.since)}
                    </span>
                  </td>
                  <td
                    className={
                      next === undefined && !waits
                        ? `${CARD_TABLE.cell} max-lg:hidden`
                        : CARD_TABLE.labelled
                    }
                    data-label={t('col.next')}
                  >
                    {next === undefined ? (
                      waits ? (
                        <Badge tone="attention">{t('waiting.state')}</Badge>
                      ) : (
                        <span>{t('no-next')}</span>
                      )
                    ) : (
                      <div>
                        {waits ? <Badge tone="attention">{t('waiting.state')}</Badge> : null}
                        {valuesOf(row.rule, next.values, true)}
                        <p className="m-0 mt-1 text-sm text-fg-muted">
                          {t('from', { at: at(next.startsAt) })}
                          {later.length === 0 ? null : ` ${t('later', { count: later.length })}`}
                        </p>
                      </div>
                    )}
                  </td>
                  {canManage ? (
                    <td className={CARD_TABLE.actions}>
                      <Button
                        variant="secondary"
                        aria-label={t('change-label', { name: nameOf(row.rule) })}
                        onClick={() => setOpen({ kind: 'change', rule: row.rule })}
                      >
                        {t('change-button')}
                      </Button>
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <section aria-labelledby="law-rule-holds" className="flex flex-col gap-3">
        <h2 id="law-rule-holds" className="m-0 text-lg font-semibold">
          {t('hold.title')}
        </h2>
        <p className="m-0 max-w-prose text-fg-muted">{t('hold.about')}</p>
        <ul
          aria-labelledby="law-rule-holds"
          className={`${box} m-0 flex list-none flex-col divide-y divide-line p-0`}
        >
          {page.rules.map(({ rule, hold }) =>
            hold === null ? null : (
              <li key={rule} className="px-4 py-3">
                <SwitchRow
                  label={t(`rule.${rule}.records`)}
                  help={
                    page.proposals.some((one) => one.rule === rule && one.kind === 'release')
                      ? t('waiting.hold-end')
                      : hold.until === null
                        ? t(offHelp(rule, hold.held))
                        : t('hold.ending', { at: instant(hold.until) })
                  }
                  // The last decision: while a hold is ending, it can be put back.
                  checked={hold.held && hold.until === null}
                  {...(hold.until === null ? {} : { offText: t('hold.ending-word') })}
                  disabled={!canManage}
                  onCheckedChange={(held) => setOpen({ kind: 'hold', rule, held })}
                />
              </li>
            ),
          )}
        </ul>
        {page.holds.length === 0 ? null : (
          <div className={box}>
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('hold.history')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {['rule', 'hold', 'from', 'reason', 'changed-by'].map((column) => (
                    <th key={column} scope="col" className={head}>
                      {t(`col.${column}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {page.holds.map((hold) => (
                  <tr key={hold.id} className={CARD_TABLE.row}>
                    <td className={`${CARD_TABLE.cell} font-medium text-fg`}>
                      {t(`rule.${hold.rule}.records`)}
                    </td>
                    <td className={CARD_TABLE.corner}>
                      <Badge tone={HOLD_TONES[stateOf(hold)]}>{t(`hold.${stateOf(hold)}`)}</Badge>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.from')}>
                      <span>{instant(hold.effectiveAt)}</span>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.reason')}>
                      <bdi className="whitespace-pre-line wrap-anywhere">{hold.reason}</bdi>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.changed-by')}>
                      <bdi>{who(hold.decidedBy)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section aria-labelledby="law-rule-history" className="flex flex-col gap-3">
        <h2 id="law-rule-history" className="m-0 text-lg font-semibold">
          {t('history')}
        </h2>
        {page.versions.length === 0 ? (
          <p className="m-0 text-fg-muted">{t('no-history')}</p>
        ) : (
          <div className={box}>
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('history')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {['rule', 'status', 'value', 'starts', 'changed-by'].map((column) => (
                    <th key={column} scope="col" className={head}>
                      {t(`col.${column}`)}
                    </th>
                  ))}
                  <th scope="col" className={CARD_TABLE.actionsHead}>
                    {t('col.actions')}
                  </th>
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {page.versions.map((version) => (
                  <tr key={version.id} className={CARD_TABLE.row}>
                    <td className={`${CARD_TABLE.cell} font-medium text-fg`}>
                      {nameOf(version.rule)}
                    </td>
                    <td className={CARD_TABLE.corner}>
                      <Badge tone={TONES[version.state]}>{t(`state.${version.state}`)}</Badge>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.value')}>
                      {valuesOf(version.rule, version.values, true)}
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.starts')}>
                      <span>{at(version.startsAt)}</span>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('col.changed-by')}>
                      <bdi>{who(version.scheduledBy)}</bdi>
                    </td>
                    <td className={CARD_TABLE.actions}>
                      <Menu
                        label={t('actions-for', {
                          name: nameOf(version.rule),
                          at: at(version.startsAt),
                        })}
                        items={[
                          {
                            id: 'view',
                            label: t('menu.view'),
                            onSelect: () => setOpen({ kind: 'view', id: version.id }),
                          },
                          ...(canManage && version.cancellable
                            ? [
                                {
                                  id: 'cancel',
                                  label: t('menu.cancel'),
                                  tone: 'critical' as const,
                                  onSelect: () => setOpen({ kind: 'cancel', id: version.id }),
                                },
                              ]
                            : []),
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {open?.kind === 'change' && asked !== undefined ? (
        <LawRuleChangeDialog
          page={page}
          rule={asked}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {open?.kind === 'hold' && asked !== undefined ? (
        <LawRuleHoldDialog
          rule={asked}
          held={open.held}
          propose={page.secondAdminRequired && !open.held}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {open?.kind === 'approve' && waiting !== undefined ? (
        <LawRuleApproveDialog
          page={page}
          proposal={waiting}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {open?.kind === 'withdraw' && waiting !== undefined ? (
        <LawRuleWithdrawDialog
          page={page}
          proposal={waiting}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {open?.kind === 'cancel' && chosen !== undefined ? (
        <LawRuleCancelDialog
          page={page}
          version={chosen}
          csrfToken={csrfToken}
          onClose={close}
          onReload={reload}
        />
      ) : null}
      {open?.kind === 'view' && chosen !== undefined ? (
        <ViewChange
          version={chosen}
          name={nameOf(chosen.rule)}
          values={valuesOf(chosen.rule, chosen.values, true)}
          starts={at(chosen.startsAt)}
          decidedBy={(by, when) => t('by-at', { name: who(by), at: instant(when) })}
          onClose={close}
        />
      ) : null}
    </SettingsPage>
  );
}

/** Everything about one change, its reasons included. */
function ViewChange({
  version,
  name,
  values,
  starts,
  decidedBy,
  onClose,
}: {
  readonly version: LawRuleVersion;
  readonly name: string;
  readonly values: React.ReactNode;
  readonly starts: string;
  readonly decidedBy: (by: string | null, at: string) => string;
  readonly onClose: () => void;
}) {
  const t = useTranslations('law-rules');
  const { cancelled } = version;
  const lines: readonly (readonly [string, React.ReactNode])[] = [
    [t('col.status'), t(`state.${version.state}`)],
    [t('col.value'), values],
    [t('col.starts'), starts],
    ...(version.state === 'scheduled' && !version.cancellable
      ? [[t('view.cancelling'), t('view.not-now')] as const]
      : []),
    [t('view.scheduled'), decidedBy(version.scheduledBy, version.scheduledAt)],
    [t('view.reason'), version.reason],
    ...(cancelled === null
      ? []
      : ([
          [t('view.cancelled'), decidedBy(cancelled.by, cancelled.at)],
          [t('view.cancel-reason'), cancelled.reason],
        ] as const)),
  ];
  return (
    <Dialog
      open
      size="form"
      title={name}
      onClose={onClose}
      actions={
        <Button variant="secondary" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <dl className="m-0 grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[10rem_minmax(0,1fr)] sm:gap-y-2">
        {lines.map(([label, text]) => (
          <div key={label} className="contents">
            <dt className="text-sm text-fg-muted">{label}</dt>
            <dd className="m-0 mb-2 whitespace-pre-line break-words sm:mb-0">
              <bdi>{text}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </Dialog>
  );
}
