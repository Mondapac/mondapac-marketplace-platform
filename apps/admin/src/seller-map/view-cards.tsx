'use client';

import { Badge } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { kpiMoney } from '../dashboard/kpi-format.ts';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { numberFormat } from '../shared/intl.ts';
import { decimalsOf } from '../wallet/money.ts';
import { useDistance } from './distance.ts';
import { amountOf, MAX_RINGED, stepOf, type PaintTone } from './layers.ts';
import { Swatch } from './paint-layer.tsx';
import { postcodesHref, type MapPlace } from './place.ts';
import { CELL, HEAD, ROW_LINK, SideCard, PlaceLink } from './side-cards.tsx';
import { sellersOf, type Figures, type MapCoverage, type MapTotals } from './types.ts';

/** How many postcodes stand under the map; "Show all" has the rest. */
const TOP = 5;

function LegendLine({
  tone,
  children,
}: {
  readonly tone: PaintTone;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex items-center gap-1.5">
      <Swatch tone={tone} />
      <span>{children}</span>
    </li>
  );
}
const LEGEND = 'flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-fg-secondary';

/** A round sum in minor units, without decimals that are zero. */
function useRoundMoney(currency: string) {
  const locale = useLocale();
  return (minor: number): string => {
    const digits = decimalsOf(currency) ?? 2;
    const major = minor / 10 ** digits;
    return numberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: Number.isInteger(major) ? 0 : digits,
      maximumFractionDigits: digits,
    }).format(major);
  };
}

/** The steps of the Sales view, in words. */
export function SalesLegend({
  amounts,
  currency,
}: {
  readonly amounts: ReadonlyMap<string, number | null>;
  readonly currency: string;
}) {
  const t = useTranslations('analytics.seller-map.sales');
  const money = useRoundMoney(currency);
  const step = stepOf(amounts);
  return (
    <ul aria-label={t('legend')} className={LEGEND}>
      <LegendLine tone="sales-none">{t('none')}</LegendLine>
      {step === null ? null : (
        <>
          <LegendLine tone="sales-1">{t('under', { to: money(step) })}</LegendLine>
          <LegendLine tone="sales-2">
            {t('between', { from: money(step), to: money(2 * step) })}
          </LegendLine>
          <LegendLine tone="sales-3">
            {t('between', { from: money(2 * step), to: money(3 * step) })}
          </LegendLine>
          <LegendLine tone="sales-4">{t('over', { from: money(3 * step) })}</LegendLine>
        </>
      )}
      {[...amounts.values()].includes(null) ? (
        <LegendLine tone="unknown">{t('too-few-alone')}</LegendLine>
      ) : null}
    </ul>
  );
}

function Table({
  columns,
  children,
}: {
  readonly columns: readonly string[];
  readonly children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-line">
            {columns.map((column) => (
              <th key={column} scope="col" className={HEAD}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
function Row({ name, children }: { readonly name: ReactNode; readonly children: ReactNode }) {
  return (
    <tr className="border-b border-line last:border-b-0">
      <th scope="row" className="break-words py-2 text-start font-normal max-lg:py-0">
        {name}
      </th>
      {children}
    </tr>
  );
}
function PostcodeButton({
  postcode,
  onOpen,
}: {
  readonly postcode: string;
  readonly onOpen: (postcode: string) => void;
}) {
  return (
    <button
      type="button"
      className={`${ROW_LINK} max-lg:min-w-11 text-start`}
      onClick={() => onOpen(postcode)}
    >
      {postcode}
    </button>
  );
}
const NOTE = 'mt-2 text-xs text-fg-muted';

/** What the places of the level sold: of a service area its first postcodes, above it every place. */
export function SalesCard({
  totals,
  place,
  activityId,
  period,
  shown,
  onGo,
  onPostcode,
}: {
  readonly totals: MapTotals;
  readonly place: MapPlace;
  readonly activityId: string | null;
  readonly period: KpiSelection;
  /** What the figures were read for. */
  readonly shown: KpiSelection;
  readonly onGo: (place: MapPlace) => void;
  readonly onPostcode: (postcode: string) => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const { rows, rowKind, scope, settings, postcodes, total, otherAreas } = totals;
  const count = (value: number | null) =>
    value === null ? '-' : numberFormat(locale, {}).format(value);
  const known = totals.selling === 'known';
  const sum = ({ money }: Figures): string =>
    money === null
      ? '-'
      : money.gmvWithTax !== null
        ? kpiMoney(money.gmvWithTax, locale)
        : money.status === 'merged'
          ? t('sales.merged')
          : t('sales.too-few');
  const cells = (figures: Figures) => (
    <>
      {known ? <td className={CELL}>{count(figures.counts.selling)}</td> : null}
      <td className={CELL}>{sum(figures)}</td>
    </>
  );
  const sellingHead = known ? [t('status.selling')] : [];
  const totalLine = (
    <p className="mb-2 text-sm text-fg-secondary">
      {t('sales.total', { place: scope.name, amount: sum(total) })}
    </p>
  );
  const note = <p className={NOTE}>{t('sales.note')}</p>;
  // In the total, and in no place: without this line the table and the total would disagree.
  const offMap = totals.notOnMap;
  const notOnMap =
    (amountOf(offMap.money) ?? sellersOf(offMap.counts)) > 0 ? (
      <p className="mt-2 text-sm text-fg-secondary">
        {t('sales.not-on-map', { amount: sum(offMap) })}
      </p>
    ) : null;

  if (scope.level === 'area' && postcodes !== null) {
    const sold = postcodes
      .filter((row) => (amountOf(row.money) ?? 0) > 0 && row.centre !== null)
      .sort((a, b) => amountOf(b.money)! - amountOf(a.money)!);
    const councils = settings.councilLabel !== null && sold.some(({ council }) => council !== null);
    return (
      <SideCard title={t('sales.highest')}>
        {totalLine}
        {sold.length === 0 ? (
          <p className="text-sm text-fg-muted">{t('sales.nothing')}</p>
        ) : (
          <Table
            columns={[
              settings.postcodeLabel,
              ...(councils ? [settings.councilLabel] : []),
              ...sellingHead,
              t('sales.gmv'),
            ]}
          >
            {sold.slice(0, TOP).map((row) => (
              <Row
                key={row.postcode}
                name={<PostcodeButton postcode={row.postcode} onOpen={onPostcode} />}
              >
                {councils ? <td className={CELL}>{row.council ?? '-'}</td> : null}
                {cells(row)}
              </Row>
            ))}
          </Table>
        )}
        {sold.length === 0 ? null : (
          <p className="mt-2 text-sm">
            <a className={ROW_LINK} href={postcodesHref('sales', place, null, shown)}>
              {t('show-all', { count: sold.length })}
            </a>
          </p>
        )}
        {notOnMap}
        {note}
      </SideCard>
    );
  }
  const listed = rows
    .filter(({ counts, money }) => counts.approved > 0 || amountOf(money) !== 0)
    .sort((a, b) => (amountOf(b.money) ?? -1) - (amountOf(a.money) ?? -1));
  const heading =
    rowKind === 'area'
      ? t('table.area')
      : ((rowKind === 'council' ? settings.councilLabel : settings.regionLabel) ??
        t('table.place'));
  return (
    <SideCard title={t('sales.title')}>
      {totalLine}
      {listed.length === 0 ? null : (
        <Table columns={[heading, ...sellingHead, t('sales.gmv')]}>
          {listed.map((row) => (
            <Row
              key={row.code ?? 'outside'}
              name={
                row.kind === 'outside' || row.code === null ? (
                  rowKind === 'area' ? (
                    t('outside')
                  ) : (
                    t('table.outside-councils')
                  )
                ) : row.kind === 'council' ? (
                  (row.name ?? row.code)
                ) : (
                  <PlaceLink
                    place={
                      row.kind === 'region'
                        ? { region: row.code, area: null }
                        : { region: scope.region, area: row.code }
                    }
                    activityId={activityId}
                    period={period}
                    view="sales"
                    onGo={onGo}
                  >
                    {row.name ?? row.code}
                  </PlaceLink>
                )
              }
            >
              {cells(row)}
            </Row>
          ))}
          {otherAreas === null ? null : (
            <Row name={t('sales.others')}>
              {known ? <td className={CELL} /> : null}
              <td className={CELL}>{kpiMoney(otherAreas, locale)}</td>
            </Row>
          )}
        </Table>
      )}
      {notOnMap}
      {scope.level === 'area' ? <p className={NOTE}>{t('sales.no-postcodes')}</p> : null}
      {note}
    </SideCard>
  );
}

/** The bands of the Coverage view with how many postcodes each holds. */
export function CoverageLegend({
  coverage: { bands, distances, from },
  postcodeLabel,
}: {
  readonly coverage: MapCoverage;
  readonly postcodeLabel: string;
}) {
  const t = useTranslations('analytics.seller-map.coverage');
  const distance = useDistance();
  const near = distance(distances.near, distances.unit);
  const far = distance(distances.far, distances.unit);
  const label = postcodeLabel.toLowerCase();
  return (
    <>
      <ul aria-label={t('legend')} className={LEGEND}>
        <li>
          <Badge tone="info">{t('as-of-now')}</Badge>
        </li>
        <LegendLine tone="near">{t('near', { near, count: bands.near, label })}</LegendLine>
        <LegendLine tone="between">
          {t('between', { near, far, count: bands.between, label })}
        </LegendLine>
        <LegendLine tone="far">{t('far', { far, count: bands.far, label })}</LegendLine>
        {from.length === 0 ? null : (
          <li className="flex items-center gap-1.5">
            <svg aria-hidden="true" width="14" height="14" viewBox="-7 -7 14 14">
              <circle r="5" className="seller-map-dot" />
            </svg>
            {t(from.length <= MAX_RINGED ? 'dot-with-circles' : 'dot', { near, far, label })}
          </li>
        )}
      </ul>
      <p className={NOTE}>{t('note', { label })}</p>
    </>
  );
}

/** The postcodes with nobody within the far distance, the farthest first. */
export function CoverageCard({
  coverage,
  settings,
  place,
  activityId,
  activity,
  period,
  onPostcode,
}: {
  readonly coverage: MapCoverage;
  readonly settings: MapTotals['settings'];
  readonly place: MapPlace;
  readonly activityId: string | null;
  /** The name of the chosen activity; null: any seller. */
  readonly activity: string | null;
  readonly period: KpiSelection;
  readonly onPostcode: (postcode: string) => void;
}) {
  const t = useTranslations('analytics.seller-map');
  const distance = useDistance();
  const { distances, bands, postcodes } = coverage;
  const far = postcodes
    .filter(({ band }) => band === 'far')
    .sort(
      (a, b) =>
        (b.distance ?? Infinity) - (a.distance ?? Infinity) || (a.postcode < b.postcode ? -1 : 1),
    );
  const councils = settings.councilLabel !== null && far.some(({ council }) => council !== null);
  const nearest =
    activity === null ? t('coverage.nearest') : t('coverage.nearest-activity', { activity });
  const limit = distance(distances.far, distances.unit);
  return (
    <SideCard
      title={
        far.length === 0
          ? nearest
          : activity === null
            ? t('coverage.none-within', { distance: limit })
            : t('coverage.none-within-activity', { activity, distance: limit })
      }
    >
      {far.length === 0 ? (
        <p className="text-sm text-fg-muted">
          {t('coverage.all-within', {
            label: settings.postcodeLabel.toLowerCase(),
            distance: limit,
          })}
        </p>
      ) : (
        <Table
          columns={[settings.postcodeLabel, ...(councils ? [settings.councilLabel] : []), nearest]}
        >
          {far.slice(0, TOP).map((row) => (
            <Row
              key={row.postcode}
              name={<PostcodeButton postcode={row.postcode} onOpen={onPostcode} />}
            >
              {councils ? <td className={CELL}>{row.council ?? '-'}</td> : null}
              <td className={CELL}>
                {row.distance === null
                  ? t('coverage.nowhere')
                  : distance(row.distance, distances.unit)}
              </td>
            </Row>
          ))}
        </Table>
      )}
      {far.length === 0 ? null : (
        <p className="mt-2 text-sm">
          <a className={ROW_LINK} href={postcodesHref('far', place, activityId, period)}>
            {t('show-all', { count: bands.far })}
          </a>
        </p>
      )}
    </SideCard>
  );
}
