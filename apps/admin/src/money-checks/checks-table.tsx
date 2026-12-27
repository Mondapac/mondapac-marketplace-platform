'use client';

import { Badge, LoadError, SuperTable, type SuperColumn } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { EmptyWord } from '../sales/cells.tsx';
import { dayAndTime, shortInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { known } from '../sellers/format.ts';
import { formatMinor } from '../wallet/money.ts';
import { CHECKS, NOT_RUN_REASONS, type MoneyCheck } from './types.ts';
import { useDifferenceText } from './use-difference-text.ts';

/**
 * What every money check said last: what it compares, when it last had an answer and the result.
 * Match is said only when last night has an answer, no older day is missing and nothing is open; a
 * check without an answer says Not run and why, never Match.
 */
export function ChecksTable({
  checks,
  zone,
  onRetry,
}: {
  /** Null when they could not be read. */
  readonly checks: readonly MoneyCheck[] | null;
  readonly zone: string;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('money-checks');
  const tl = useTranslations('load');
  const text = useDifferenceText();
  const locale = useLocale();
  if (checks === null) {
    return <LoadError message={t('error.checks')} retryLabel={tl('retry')} onRetry={onRetry} />;
  }

  const when = (iso: string): string => {
    const now = dayAndTime(new Date().toISOString(), locale, zone, false);
    const then = dayAndTime(iso, locale, zone, false);
    return then !== null && then.day === now?.day
      ? t('today', { time: then.time })
      : shortInstantInZone(iso, locale, zone, true);
  };
  const result = (check: MoneyCheck) => {
    const ran = check.state === 'ran';
    const missing = check.state === 'days-missing';
    const money = (check.openAmounts ?? []).map(({ amountMinor, currency }) =>
      formatMinor(amountMinor, currency, locale),
    );
    return (
      <span className="flex flex-col items-start gap-1 lg:whitespace-normal">
        {check.openCount > 0 ? (
          <a
            href={`/money-checks?check=${encodeURIComponent(check.check)}`}
            className="underline decoration-transparent hover:decoration-current"
          >
            <Badge tone="critical">
              {money.length === 0
                ? t('result.differences', { count: check.openCount })
                : t('result.differences-amount', {
                    count: check.openCount,
                    amount: listText(money, locale),
                  })}
            </Badge>
          </a>
        ) : null}
        {ran && check.openCount === 0 && !check.truncated ? (
          <Badge tone="success">{t('result.match')}</Badge>
        ) : null}
        {ran || missing ? null : <Badge tone="attention">{t('result.not-run')}</Badge>}
        {missing ? (
          <Badge tone="attention">{t('result.days-missing', { count: check.daysMissing })}</Badge>
        ) : null}
        {ran || check.reason === null ? null : (
          <span className="text-sm text-fg-muted">
            {t(`not-run.${known(check.reason, NOT_RUN_REASONS)}` as 'not-run.no-key')}
          </span>
        )}
        {check.truncated ? (
          <span className="text-sm text-fg-muted">{t('result.truncated')}</span>
        ) : null}
      </span>
    );
  };

  const order = (check: MoneyCheck) => {
    const at = (CHECKS as readonly string[]).indexOf(check.check);
    return at === -1 ? CHECKS.length : at;
  };
  const columns: SuperColumn<MoneyCheck>[] = [
    {
      id: 'check',
      header: t('col.check'),
      primary: true,
      cell: (row) => <span className="font-medium">{text.check(row.check)}</span>,
    },
    {
      id: 'compares',
      header: t('col.compares'),
      cell: (row) => (
        <span className="whitespace-normal">
          {t(`check.${known(row.check, CHECKS)}.compares` as 'check.refunds.compares')}
        </span>
      ),
    },
    {
      id: 'last-run',
      header: t('col.last-run'),
      cell: (row) =>
        row.lastRunAt === null ? (
          <EmptyWord>{t('never-run')}</EmptyWord>
        ) : (
          <span className="whitespace-nowrap">{when(row.lastRunAt)}</span>
        ),
    },
    { id: 'result', header: t('col.result'), cell: result },
  ];
  return (
    <SuperTable<MoneyCheck>
      caption={t('checks')}
      rows={[...checks].sort((left, right) => order(left) - order(right))}
      rowId={(row) => row.check}
      rowName={(row) => text.check(row.check)}
      columns={columns}
      minWidthClass="lg:min-w-200"
    />
  );
}
