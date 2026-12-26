'use client';

import {
  Banner,
  Button,
  Card,
  DataList,
  SuperTable,
  TextField,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import { callApi } from '../../api/client.ts';
import { formatInstantInZone } from '../../shared/format.ts';
import { dateFormat } from '../../shared/intl.ts';
import { formatMinor, parseAmount, typedAmount } from '../../wallet/money.ts';
import { usePointsText } from '../members/use-points-text.ts';
import { LiabilityBanner } from './liability-banner.tsx';
import {
  LIABILITY_ALERT_PATH,
  LIABILITY_PATH,
  MAX_ALERT_MINOR,
  MOVES,
  type LiabilityAlert,
  type Move,
  type PointsLiability,
} from './types.ts';

/**
 * Points program › Report (marketing plan PR 6.6): the points and the money the platform owes, what
 * still waits apart from it, what moved this month and the last, and the level that warns.
 */
export function PointsReport({
  initial,
  publisher,
  zone,
  csrfToken,
}: {
  readonly initial: PointsLiability;
  /** May set the level that warns. */
  readonly publisher: boolean;
  readonly zone: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('points-program.report');
  const locale = useLocale();
  const text = usePointsText();
  const [report, setReport] = useState(initial);
  const { currency } = report;
  const money = (minor: string | null) =>
    minor === null ? t('no-price') : formatMinor(minor, currency, locale);

  const reload = async (): Promise<PointsLiability | null> => {
    const result = await callApi<PointsLiability>('GET', LIABILITY_PATH);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      return null;
    }
    setReport(result.body);
    return result.body;
  };

  const figures = [
    { id: 'owed', points: report.owed, minor: report.owedMinor },
    { id: 'pending', points: report.pending, minor: report.pendingMinor },
  ] as const;
  const monthName = (day: string) =>
    dateFormat(locale, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(
      new Date(`${day}T00:00:00Z`),
    );
  const [thisMonth, lastMonth] = report.months;
  const columns: SuperColumn<Move>[] = [
    { id: 'what', header: t('moved.what'), primary: true, cell: (move) => t(`moved.${move}`) },
    ...[thisMonth, lastMonth].flatMap((month, at) =>
      month === undefined
        ? []
        : [
            {
              id: month.month,
              header:
                at === 0
                  ? t('moved.so-far', { month: monthName(month.month) })
                  : monthName(month.month),
              numeric: true,
              cell: (move: Move) => text.count(month[move]),
            },
          ],
    ),
  ];

  return (
    <div className="flex flex-col gap-4">
      {report.open ? null : <Banner tone="info">{t('off')}</Banner>}
      <LiabilityBanner report={report} />
      <ul aria-label={t('figures')} className="grid gap-3 sm:grid-cols-2">
        {figures.map(({ id, points, minor }) => (
          <li
            key={id}
            className="flex min-w-0 flex-col gap-1 rounded-lg border border-line bg-surface p-4"
          >
            <span className="text-sm font-medium text-fg-secondary">{t(`${id}.title`)}</span>
            <span className="text-2xl font-semibold tabular-nums">{money(minor)}</span>
            <span className="text-sm">{t('points', { points: text.count(points) })}</span>
            <span className="text-sm text-fg-muted">
              {id === 'pending'
                ? t('pending.help')
                : t(minor === null ? 'owed.no-price' : 'owed.help')}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={t('parts.title')}>
          <DataList
            missing="-"
            rows={[
              { label: t('parts.usable'), value: text.count(report.usable) },
              { label: t('parts.held'), value: text.count(report.held) },
              { label: t('parts.short'), value: text.count(report.short) },
            ]}
          />
          <p className="text-sm text-fg-muted">
            {t('at', { when: formatInstantInZone(report.at, locale, zone) })}
          </p>
        </Card>
        <AlertCard
          key={report.alert.version}
          alert={report.alert}
          currency={currency}
          publisher={publisher}
          csrfToken={csrfToken}
          reload={reload}
        />
      </div>
      <Card title={t('moved.title')}>
        <SuperTable
          caption={t('moved.title')}
          rows={[...MOVES]}
          rowId={(move) => move}
          rowName={(move) => t(`moved.${move}`)}
          columns={columns}
          empty={null}
        />
      </Card>
    </div>
  );
}

/** The amount owed from which the pages of the program show a warning; empty is no warning. */
function AlertCard({
  alert,
  currency,
  publisher,
  csrfToken,
  reload,
}: {
  readonly alert: LiabilityAlert;
  readonly currency: string;
  readonly publisher: boolean;
  readonly csrfToken: string;
  readonly reload: () => Promise<PointsLiability | null>;
}) {
  const t = useTranslations('points-program.report.alert');
  const locale = useLocale();
  const saved = typedAmount(alert.levelMinor ?? undefined, currency);
  const [typed, setTyped] = useState(saved);
  const [error, setError] = useState<string | null>(null);
  const [problem, setProblem] = useState<'changed' | 'denied' | 'generic' | null>(null);
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    setProblem(null);
    const amount = typed.trim() === '' ? null : parseAmount(typed, currency);
    if (amount?.ok === false) {
      setError(t('wrong', { currency }));
      return;
    }
    if (amount !== null && BigInt(amount.minor) > BigInt(MAX_ALERT_MINOR)) {
      setError(t('too-high', { max: formatMinor(MAX_ALERT_MINOR, currency, locale) }));
      return;
    }
    setSaving(true);
    const result = await callApi<LiabilityAlert>(
      'PUT',
      LIABILITY_ALERT_PATH,
      { levelMinor: amount?.minor ?? null, expectedVersion: alert.version },
      csrfToken,
    );
    if (result.ok) {
      toast.success(t(amount === null ? 'done-off' : 'done'));
      await reload();
    } else if (result.failure.status === 401) window.location.assign('/session-ended');
    else if (result.failure.status === 400) setError(t('wrong', { currency }));
    else
      setProblem(
        result.failure.status === 409
          ? 'changed'
          : result.failure.status === 403
            ? 'denied'
            : 'generic',
      );
    setSaving(false);
  }

  return (
    <Card title={t('title')}>
      {publisher ? (
        <form noValidate className="flex flex-col gap-3" onSubmit={(event) => void save(event)}>
          {problem === null ? null : (
            <Banner tone="critical">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>{t(`problem.${problem}`)}</span>
                {problem === 'changed' ? (
                  <Button type="button" variant="secondary" onClick={() => void reload()}>
                    {t('load-again')}
                  </Button>
                ) : null}
              </div>
            </Banner>
          )}
          <TextField
            label={t('label', { currency })}
            help={t('help')}
            inputMode="decimal"
            autoComplete="off"
            dir="ltr"
            value={typed}
            error={error ?? undefined}
            onChange={(event) => setTyped(event.target.value)}
          />
          <div>
            <Button type="submit" loading={saving} disabled={typed.trim() === saved}>
              {t('save')}
            </Button>
          </div>
        </form>
      ) : (
        <p>
          {alert.levelMinor === null
            ? t('none')
            : t('at-level', { amount: formatMinor(alert.levelMinor, currency, locale) })}
        </p>
      )}
    </Card>
  );
}
