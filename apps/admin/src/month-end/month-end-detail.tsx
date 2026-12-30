'use client';

import {
  ActivityTable,
  BackLink,
  Banner,
  Card,
  DataList,
  EmptyState,
  PageHeader,
} from '@mondapac/ui';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { known } from '../sellers/format.ts';
import { shortInstantInZone } from '../shared/format.ts';
import {
  CreateButton,
  DownloadButton,
  monthTitle,
  StatusBadge,
  useFigure,
  useLineName,
  useLookAgain,
} from './month-end-parts.tsx';
import {
  FAILURES,
  MONTH_END_HREF,
  statusOf,
  type MonthEndChange,
  type MonthEndDetail,
  type MonthEndKeys,
  type MonthEndLine,
} from './types.ts';

const partOf = (line: string) => line.slice(0, line.indexOf('.'));

/** The lines by part, each part once, in the order the server gives them. */
function byPart(lines: readonly MonthEndLine[]): readonly [string, readonly MonthEndLine[]][] {
  const parts = new Map<string, MonthEndLine[]>();
  for (const line of lines) {
    const part = partOf(line.line);
    parts.set(part, [...(parts.get(part) ?? []), line]);
  }
  return [...parts];
}

/** Store credit: its end stands under what made it, as the lines read. The sellers' does already. */
const closingLast = (rows: readonly MonthEndLine[]): readonly MonthEndLine[] =>
  rows[0]?.line.startsWith('store-credit.') === true
    ? [
        ...rows.filter(({ line }) => !line.endsWith('.closing')),
        ...rows.filter(({ line }) => line.endsWith('.closing')),
      ]
    : rows;

/** One month: the figures of its newest version, what changed in it, and every version there is. */
export function MonthEndDetailView({
  detail,
  zone,
  keys,
  csrfToken,
}: {
  readonly detail: MonthEndDetail;
  readonly zone: string;
  readonly keys: MonthEndKeys;
  readonly csrfToken: string;
}) {
  const t = useTranslations('month-end');
  const locale = useLocale();
  const figure = useFigure();
  const lineName = useLineName();
  const { month, versions, lastRequest, lines, changes, currency } = detail;
  const [latest = null, before = null] = versions;
  const status = statusOf(latest, lastRequest);
  useLookAgain(status === 'waiting');

  const partName = (part: string) =>
    t.has(`part.${part}` as 'part.sales') ? t(`part.${part}` as 'part.sales') : part;
  /** Two currencies have a line each: the one that is not the Market's names itself. */
  const nameOf = (row: { readonly line: string; readonly currency: string }) =>
    row.currency === '' || row.currency === currency
      ? lineName(row.line)
      : `${lineName(row.line)} (${row.currency})`;
  const side = (row: MonthEndChange, there: boolean, value: string | null) =>
    there ? figure(row, value) : '-';
  const onlyRows = (changes?.parts ?? []).filter(
    (part) => !changes!.lines.some(({ line }) => partOf(line) === part),
  );

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={MONTH_END_HREF} label={t('title')} />
      <PageHeader
        title={monthTitle(month, locale)}
        badges={<StatusBadge status={status} />}
        actions={
          <>
            {keys.create ? (
              <CreateButton
                month={month}
                again={latest !== null}
                csrfToken={csrfToken}
                waiting={status === 'waiting'}
              />
            ) : null}
            {keys.download && latest !== null && latest.purgedAt === null ? (
              <DownloadButton month={month} version={latest.version} primary />
            ) : null}
          </>
        }
      />
      {status === 'waiting' ? <Banner tone="info">{t('waiting')}</Banner> : null}
      {status === 'failed' ? (
        <Banner tone="critical" title={t('failure.title')}>
          {t.rich(
            `failure.${known(lastRequest!.failure ?? '', FAILURES)}` as 'failure.unexpected',
            {
              link: (chunks: ReactNode) => (
                <Link href="/money-checks" className="underline">
                  {chunks}
                </Link>
              ),
            },
          )}
        </Banner>
      ) : null}
      {lastRequest?.state === 'unchanged' && latest !== null ? (
        <Banner tone="info">
          {t('unchanged', {
            version: latest.version,
            time: shortInstantInZone(lastRequest.finishedAt, locale, zone, true),
          })}
        </Banner>
      ) : null}
      {latest === null ? (
        status === 'none' ? (
          <EmptyState
            icon="file"
            title={t('none-title')}
            body={keys.create ? `${t('none')} ${t('none-create')}` : t('none')}
          />
        ) : null
      ) : (
        <>
          <p className="text-fg-muted">
            {t('made', {
              version: latest.version,
              time: shortInstantInZone(latest.madeAt, locale, zone, true),
            })}
          </p>
          {latest.incomplete ? <Banner tone="attention">{t('incomplete')}</Banner> : null}
          {changes === null || before === null ? null : (
            <Card title={t('changes.title', { version: before.version })} flush>
              {changes.lines.length === 0 ? null : (
                <ActivityTable
                  caption={t('changes.title', { version: before.version })}
                  rows={changes.lines}
                  rowKey={({ line, currency: of }) => `${line}|${of}`}
                  columns={[
                    {
                      id: 'line',
                      header: t('changes.line'),
                      kind: 'title',
                      cell: (row) => (
                        <>
                          <span className="block text-sm text-fg-muted">
                            {partName(partOf(row.line))}
                          </span>
                          {nameOf(row)}
                        </>
                      ),
                    },
                    {
                      id: 'before',
                      header: t('version', { version: before.version }),
                      kind: 'labelled',
                      size: 'figure',
                      align: 'end',
                      cell: (row) => side(row, row.wasThere, row.before),
                    },
                    {
                      id: 'after',
                      header: t('version', { version: latest.version }),
                      kind: 'labelled',
                      size: 'figure',
                      align: 'end',
                      cell: (row) => side(row, row.isThere, row.after),
                    },
                    {
                      id: 'difference',
                      header: t('changes.difference'),
                      kind: 'labelled',
                      size: 'figure',
                      align: 'end',
                      cell: (row) => figure(row, row.difference),
                    },
                  ]}
                />
              )}
              {changes.lines.length === 0 && onlyRows.length === 0 ? (
                <p className="px-4 py-3 text-sm text-fg-muted">{t('changes.same')}</p>
              ) : null}
              {onlyRows.length === 0 ? null : (
                <p className="px-4 py-3 text-sm text-fg-muted">
                  {t('changes.only-rows', {
                    parts: new Intl.ListFormat(locale).format(onlyRows.map(partName)),
                  })}
                </p>
              )}
            </Card>
          )}
          <div className="gap-4 lg:columns-2">
            {byPart(lines).map(([part, rows]) => (
              <div key={part} className="mb-4 break-inside-avoid last:mb-0">
                <Card title={partName(part)}>
                  <DataList
                    variant="totals"
                    missing={t('not-known')}
                    rows={closingLast(rows).map((row) => ({
                      label: nameOf(row),
                      value: figure(row, row.value),
                      emphasis: row.line.endsWith('.closing'),
                    }))}
                  />
                  {part === 'seller-balances' ? (
                    <p className="mt-3 text-sm text-fg-muted">{t('balances-note')}</p>
                  ) : null}
                </Card>
              </div>
            ))}
          </div>
          <Card title={t('versions.title')} flush>
            <ActivityTable
              caption={t('versions.title')}
              rows={versions}
              rowKey={({ version }) => String(version)}
              columns={[
                {
                  id: 'version',
                  header: t('versions.version'),
                  kind: 'title',
                  cell: ({ version }) => t('version', { version }),
                },
                {
                  id: 'made',
                  header: t('col.made'),
                  kind: 'labelled',
                  size: 'zoned-date',
                  cell: ({ madeAt }) => shortInstantInZone(madeAt, locale, zone, true),
                },
                {
                  id: 'by',
                  header: t('versions.by'),
                  kind: 'labelled',
                  size: 'text',
                  cell: ({ byAdmin }) => t(byAdmin ? 'versions.admin' : 'versions.automatic'),
                },
                {
                  id: 'files',
                  header: t('col.files'),
                  kind: 'labelled',
                  size: 'text',
                  cell: ({ version, purgedAt }) =>
                    purgedAt !== null ? (
                      t('versions.purged', {
                        time: shortInstantInZone(purgedAt, locale, zone, true),
                      })
                    ) : keys.download ? (
                      <DownloadButton
                        month={month}
                        version={version}
                        label={t('download.version', { version })}
                      />
                    ) : (
                      '-'
                    ),
                },
              ]}
            />
          </Card>
        </>
      )}
    </div>
  );
}
