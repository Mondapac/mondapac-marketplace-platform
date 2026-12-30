'use client';

import { ActivityTable, Banner, Card, EmptyState, PageHeader, Select } from '@mondapac/ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstantInZone } from '../shared/format.ts';
import {
  CreateButton,
  DownloadButton,
  monthTitle,
  StatusBadge,
  useFigure,
  useLookAgain,
} from './month-end-parts.tsx';
import {
  MONTH_END_HREF,
  statusOf,
  type MonthEndKeys,
  type MonthEndList,
  type MonthEndRow,
} from './types.ts';

/** Accounting > Month end: the ended months of a year, at most twelve, and the package of each. */
export function MonthEndListView({
  list,
  zone,
  keys,
  csrfToken,
}: {
  readonly list: MonthEndList;
  readonly zone: string;
  readonly keys: MonthEndKeys;
  readonly csrfToken: string;
}) {
  const t = useTranslations('month-end');
  const locale = useLocale();
  const router = useRouter();
  const figure = useFigure();
  const { months, years, year } = list;
  useLookAgain(months.some(({ lastRequest }) => lastRequest?.state === 'waiting'));

  /** One amount a currency; the first is the Market's own. */
  const amounts = (row: MonthEndRow, line: string) => {
    const found = row.highlights.filter((one) => one.line === line);
    if (found.length === 0) return '-';
    return found.map((one) => (
      <span key={one.currency} className="block tabular-nums">
        {figure(one, one.value)}
      </span>
    ));
  };
  const actions = (row: MonthEndRow) => {
    const status = statusOf(row.latest, row.lastRequest);
    const name = monthTitle(row.month, locale);
    if (row.latest !== null && row.latest.purgedAt === null) {
      return keys.download ? (
        <DownloadButton
          month={row.month}
          version={row.latest.version}
          label={t('download.of', { version: row.latest.version, month: name })}
        />
      ) : (
        '-'
      );
    }
    return keys.create ? (
      <CreateButton
        month={row.month}
        again={row.latest !== null}
        csrfToken={csrfToken}
        waiting={status === 'waiting'}
        named
      />
    ) : (
      '-'
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('title')}
        actions={
          years.length < 2 ? undefined : (
            <Select
              label={t('year')}
              hideLabel
              value={String(year)}
              options={years.map((one) => ({ value: String(one), label: String(one) }))}
              onChange={(event) => router.push(`${MONTH_END_HREF}?year=${event.target.value}`)}
            />
          )
        }
      />
      <Banner tone="info">{t('not-locked')}</Banner>
      {months.length === 0 ? (
        <EmptyState icon="file" title={t('empty-title')} body={t('empty')} />
      ) : (
        <Card title={t('months-of', { year: String(year) })} flush>
          <ActivityTable
            caption={t('months-of', { year: String(year) })}
            rows={months}
            rowKey={({ month }) => month}
            columns={[
              {
                id: 'month',
                header: t('col.month'),
                kind: 'title',
                cell: ({ month }) => (
                  <Link
                    href={`${MONTH_END_HREF}/${month}`}
                    className="font-medium text-link hover:underline"
                  >
                    {monthTitle(month, locale)}
                  </Link>
                ),
              },
              {
                id: 'status',
                header: t('col.status'),
                kind: 'corner',
                size: 'status',
                cell: ({ latest, lastRequest }) => (
                  <StatusBadge status={statusOf(latest, lastRequest)} />
                ),
              },
              {
                id: 'made',
                header: t('col.made'),
                kind: 'labelled',
                size: 'zoned-date',
                cell: ({ latest }) =>
                  latest === null ? (
                    '-'
                  ) : (
                    <>
                      <span className="block">{t('version', { version: latest.version })}</span>
                      <span className="block text-sm text-fg-muted">
                        {shortInstantInZone(latest.madeAt, locale, zone, true)}
                      </span>
                    </>
                  ),
              },
              {
                id: 'sales',
                header: t('col.sales'),
                kind: 'labelled',
                size: 'figure',
                align: 'end',
                cell: (row) => amounts(row, 'sales.goods'),
              },
              {
                id: 'balance',
                header: t('col.balance'),
                kind: 'labelled',
                size: 'figure',
                align: 'end',
                cell: (row) => amounts(row, 'seller-balances.closing'),
              },
              {
                id: 'files',
                header: t('col.files'),
                kind: 'labelled',
                size: 'text',
                cell: actions,
              },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
