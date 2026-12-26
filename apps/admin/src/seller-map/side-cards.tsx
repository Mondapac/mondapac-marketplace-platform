'use client';

import { Button } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { MouseEvent, ReactNode } from 'react';
import { kpiRate } from '../dashboard/kpi-format.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import type { MapReason } from '../sellers/seller-map-filters.ts';
import { numberFormat } from '../shared/intl.ts';
import { mapHref, sellersHref, type MapPlace, type MapView } from './place.ts';
import { sellersOf, type Counts, type MapTotals } from './types.ts';

/** How many postcodes the table of a service area lists; the Sellers list has them all. */
const TOP_POSTCODES = 10;

export const LINK = 'text-link underline underline-offset-2';
/** A link that is a row of a table or list: a full target for a finger. */
export const ROW_LINK = `${LINK} max-lg:inline-flex max-lg:min-h-11 max-lg:items-center`;

export function SideCard({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="rounded-lg border border-line bg-surface px-4 py-3">
      <h2 className="mb-2 text-base font-semibold text-fg">{title}</h2>
      {children}
    </section>
  );
}

/** A plain click is ours; one with a key or another button opens the link as links do. */
const isPlainClick = (event: MouseEvent): boolean =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function PlaceLink({
  place,
  activityId,
  period,
  view,
  onGo,
  children,
}: {
  readonly place: MapPlace;
  readonly activityId: string | null;
  readonly period: KpiSelection;
  readonly view: MapView;
  readonly onGo: (place: MapPlace) => void;
  readonly children: ReactNode;
}) {
  return (
    <a
      className={ROW_LINK}
      href={mapHref(place, activityId, period, view)}
      onClick={(event) => {
        if (!isPlainClick(event)) return;
        event.preventDefault();
        onGo(place);
      }}
    >
      {children}
    </a>
  );
}

export const HEAD =
  'py-1.5 ps-3 text-end align-bottom font-medium text-fg-secondary first:ps-0 first:text-start';
export const CELL =
  'py-2 ps-3 text-end align-middle max-lg:py-0 tabular-nums first:ps-0 first:text-start';

/** The figures of the places one step down, in words and numbers: all the map says, without it. */
export function PlacesCard({
  totals,
  activityId,
  period,
  view,
  shown,
  onGo,
  onPostcode,
}: {
  readonly totals: MapTotals;
  readonly activityId: string | null;
  readonly period: KpiSelection;
  readonly view: MapView;
  /** What the figures were read for: the list behind one is asked the same. */
  readonly shown: { readonly activityId: string | null; readonly period: KpiSelection };
  readonly onGo: (place: MapPlace) => void;
  readonly onPostcode: (postcode: string) => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const { rowKind, rows, postcodes, scope, settings, selling } = totals;
  const known = selling === 'known';
  const count = (value: number | null) =>
    value === null ? '-' : numberFormat(locale, {}).format(value);
  const each = ({ orders, selling: sellers }: Counts) =>
    orders === null || sellers === null || sellers === 0
      ? '-'
      : numberFormat(locale, { maximumFractionDigits: 1 }).format(orders / sellers);
  const inArea = scope.level === 'area';

  const figures = (counts: Counts) => (
    <>
      <td className={CELL}>{count(counts.approved)}</td>
      {known ? (
        <td className={`${CELL} whitespace-nowrap`}>
          {counts.selling === 0
            ? t('table.none')
            : counts.sellingRateBp === null
              ? count(counts.selling)
              : `${count(counts.selling)} (${kpiRate(Math.round(counts.sellingRateBp / 100) * 100, locale)})`}
        </td>
      ) : (
        <td className={CELL}>{count(counts.waiting)}</td>
      )}
      {known && inArea ? <td className={CELL}>{each(counts)}</td> : null}
    </>
  );
  const table = (title: string, first: string, body: ReactNode, note?: string) => (
    <SideCard title={title}>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className={HEAD}>
                {first}
              </th>
              <th scope="col" className={HEAD}>
                {t('status.approved')}
              </th>
              <th scope="col" className={HEAD}>
                {known ? t('status.selling') : t('table.waiting')}
              </th>
              {known && inArea ? (
                <th scope="col" className={HEAD}>
                  {t('table.orders-each')}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>{body}</tbody>
        </table>
      </div>
      {note === undefined ? null : <p className="mt-2 text-xs text-fg-muted">{note}</p>}
    </SideCard>
  );
  const row = (key: string, name: ReactNode, counts: Counts) => (
    <tr key={key} className="border-b border-line last:border-b-0">
      <th
        scope="row"
        // A link brings the height of a target with it; a plain name needs the room.
        className={`break-words py-2 text-start font-normal ${typeof name === 'string' ? '' : 'max-lg:py-0'}`}
      >
        {name}
      </th>
      {figures(counts)}
    </tr>
  );

  if (rowKind !== null) {
    const heading =
      rowKind === 'area'
        ? t('table.area')
        : ((rowKind === 'region' ? settings.regionLabel : settings.councilLabel) ??
          t('table.place'));
    const listed = rows.filter(({ kind, counts }) => kind !== 'outside' || sellersOf(counts) > 0);
    const sorted = [...listed].sort(
      (a, b) =>
        Number(a.kind === 'outside') - Number(b.kind === 'outside') ||
        sellersOf(b.counts) - sellersOf(a.counts),
    );
    return table(
      rowKind === 'area' ? t('table.by-area') : t('table.by', { label: heading.toLowerCase() }),
      heading,
      sorted.map(({ kind, code, name, counts }) => {
        if (kind === 'outside' || code === null) {
          return row(
            'outside',
            rowKind === 'area' ? (
              <a
                className={ROW_LINK}
                href={sellersHref(
                  { status: 'any', selection: 'outside-areas' },
                  scope,
                  shown.activityId,
                  shown.period,
                )}
              >
                {t('outside')}
              </a>
            ) : (
              t('table.outside-councils')
            ),
            counts,
          );
        }
        const place: MapPlace | null =
          kind === 'region'
            ? { region: code, area: null }
            : kind === 'area'
              ? { region: scope.region, area: code }
              : null;
        return row(
          code,
          place === null ? (
            (name ?? code)
          ) : (
            <PlaceLink
              place={place}
              activityId={activityId}
              period={period}
              view={view}
              onGo={onGo}
            >
              {name ?? code}
            </PlaceLink>
          ),
          counts,
        );
      }),
    );
  }

  const top = (postcodes ?? [])
    .filter(({ counts }) => sellersOf(counts) > 0)
    .sort((a, b) => sellersOf(b.counts) - sellersOf(a.counts));
  if (top.length === 0) return null;
  return table(
    t('table.by', { label: settings.postcodeLabel.toLowerCase() }),
    settings.postcodeLabel,
    top.slice(0, TOP_POSTCODES).map(({ postcode, counts }) =>
      row(
        postcode,
        <button
          type="button"
          className={`${ROW_LINK} max-lg:min-w-11 text-start`}
          onClick={() => onPostcode(postcode)}
        >
          {postcode}
        </button>,
        counts,
      ),
    ),
    top.length > TOP_POSTCODES
      ? t('table.top', { shown: TOP_POSTCODES, total: top.length })
      : undefined,
  );
}

/** Why the sellers of "Not selling" are not selling: one reason each, and the list behind it. */
export function WhyCard({
  totals,
  place,
  activityId,
  period,
  onRetry,
}: {
  readonly totals: MapTotals;
  readonly place: MapPlace;
  readonly activityId: string | null;
  readonly period: KpiSelection;
  readonly onRetry: () => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const { selling, whyNotSelling: why, total } = totals;
  if (selling === 'before-first-order') {
    return (
      <SideCard title={t('first-weeks.title')}>
        <p className="text-sm text-fg-muted">{t('first-weeks.body')}</p>
      </SideCard>
    );
  }
  if (selling === 'error') {
    return (
      <SideCard title={t('orders-failed.title')}>
        <p role="status" className="mb-2 text-sm text-fg-muted">
          {t('orders-failed.body')}
        </p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      </SideCard>
    );
  }
  const notSelling = total.counts.notSelling ?? 0;
  if (why === null || notSelling === 0) return null;
  const title = t('why.title', { count: notSelling });
  if (why.status === 'error') {
    return (
      <SideCard title={title}>
        <p role="status" className="mb-2 text-sm text-fg-muted">
          {t('why.failed')}
        </p>
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t('retry')}
        </Button>
      </SideCard>
    );
  }
  const reasons: readonly (readonly [MapReason, number | null])[] = [
    ['no-product', why.noProduct],
    ['no-order', why.noOrder],
    ['paused', why.paused],
    ['recent', why.recent],
  ];
  const number = (value: number) => numberFormat(locale, {}).format(value);
  const line =
    'flex items-center justify-between gap-3 border-b border-line py-2 max-lg:py-0 max-lg:min-h-11 last:border-b-0';
  return (
    <SideCard title={title}>
      <ul className="text-sm">
        {reasons.map(([reason, count]) =>
          count === null ? null : (
            <li key={reason} className={line}>
              {count === 0 ? (
                <span>{t(`why.${reason}`)}</span>
              ) : (
                <a
                  className={ROW_LINK}
                  href={sellersHref({ status: 'not-selling', reason }, place, activityId, period)}
                >
                  {t(`why.${reason}`)}
                </a>
              )}
              <span className="tabular-nums">{number(count)}</span>
            </li>
          ),
        )}
        {(why.unknown ?? 0) > 0 ? (
          <li className={line}>
            <span>{why.noProduct === null ? t('why.other') : t('why.unknown')}</span>
            <span className="tabular-nums">{number(why.unknown!)}</span>
          </li>
        ) : null}
      </ul>
    </SideCard>
  );
}
