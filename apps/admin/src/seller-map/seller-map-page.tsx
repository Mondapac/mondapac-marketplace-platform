'use client';

import {
  BottomSheet,
  Button,
  DESKTOP_QUERY,
  EmptyState,
  LoadError,
  PeriodSelector,
  Select,
  SkeletonRows,
  useMediaQuery,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { kpiMinor, PERIOD_KEY } from '../dashboard/kpi-format.ts';
import { validateRange, type KpiSelection } from '../dashboard/kpi-range.ts';
import { KPI_PERIODS } from '../dashboard/kpi-types.ts';
import { PeriodSwitch } from '../dashboard/period-switch.tsx';
import type { SellerMapConfig } from '../server/seller-map-config.ts';
import { useActivityNames } from '../sellers/use-activity-names.ts';
import type { Spot } from './circles.ts';
import { FindBox } from './find-box.tsx';
import { useDistance } from './distance.ts';
import { KpiRow } from './kpi-row.tsx';
import { bandsOf, salesOf, salesTone, stepOf } from './layers.ts';
import { COUNTRY, mapHref, samePlace, sellersHref, type MapPlace, type MapView } from './place.ts';
import { PostcodeCard, PostcodeList } from './postcode-card.tsx';
import { SellerMap, type MapPaint, type SellerMapHandle } from './seller-map.tsx';
import { LINK, ROW_LINK, PlaceLink, PlacesCard, WhyCard } from './side-cards.tsx';
import { sellersOf, type MapCoverage, type MapTotals } from './types.ts';
import { useCoverage } from './use-coverage.ts';
import { useOutlines } from './use-map-files.ts';
import { useSellerMap } from './use-seller-map.ts';
import { CoverageCard, CoverageLegend, SalesCard, SalesLegend } from './view-cards.tsx';
import { WorthCard } from './worth-card.tsx';
import { worthALook, type WorthLine } from './worth.ts';

/**
 * Analytics > Seller map: the figures of one level (the country, a region, a service area), the map
 * under them and the same figures in tables beside it. A postcode opens in the side column, on a
 * phone in a sheet.
 */
export function SellerMapPage({
  title,
  csrfToken,
  marketId,
  mapbox,
  regions,
  canSeePostcodes,
  canSeeProducts,
  canSeeMoney,
  selection,
  today,
  zone,
}: {
  readonly title: string;
  readonly csrfToken: string;
  readonly marketId: string;
  /** Null without a token or with the Market's switch off: the plain map of this site shows. */
  readonly mapbox: SellerMapConfig | null;
  /** The Market's regions by name, for the level above a service area; empty when not read. */
  readonly regions: readonly { readonly code: string; readonly name: string }[];
  /** The session may see names and circles by postcode; the API checks it again. */
  readonly canSeePostcodes: boolean;
  /** With the postcodes: the Coverage view. */
  readonly canSeeProducts: boolean;
  /** The Sales view. */
  readonly canSeeMoney: boolean;
  readonly selection: KpiSelection;
  /** The Market's day now. */
  readonly today: string;
  /** The reader's zone. */
  readonly zone: string;
}) {
  const t = useTranslations('analytics.seller-map');
  const tp = useTranslations('dashboard.kpis.period');
  const tr = useTranslations('dashboard.kpis.range');
  const refusals =
    selection.id === 'custom'
      ? validateRange({ from: selection.from, to: selection.to, today })
      : [];
  const valid = refusals.length === 0;
  const canCover = canSeePostcodes && canSeeProducts;
  const views = useMemo(
    (): readonly MapView[] => [
      'activity',
      ...(canSeeMoney ? (['sales'] as const) : []),
      ...(canCover ? (['coverage'] as const) : []),
    ],
    [canSeeMoney, canCover],
  );
  const map = useSellerMap(csrfToken, selection, valid, views);
  const { totals, opened, activityId, place, shown, view } = map;
  const outlines = useOutlines(marketId);
  const activities = useActivityNames();
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const canvas = useRef<SellerMapHandle>(null);
  const everyActivity = useId();
  const [said, setSpoken] = useState({ text: '', count: 0 });
  // A new element each time: the same words twice are read out twice.
  const setSaid = useCallback(
    (text: string) => setSpoken(({ count }) => ({ text, count: count + 1 })),
    [],
  );

  // What the map shows changed without a new page: say it once, for those who do not see it.
  const levelName = totals?.scope.name ?? null;
  const levelSellers = totals === null ? 0 : sellersOf(totals.total.counts);
  const saidLevel = useRef<string | null>(null);
  useEffect(() => {
    if (levelName === null || map.busy) return;
    const before = saidLevel.current;
    saidLevel.current = levelName;
    if (before !== null && before !== levelName) {
      setSaid(t('level', { place: levelName, sellers: levelSellers }));
      // The link or circle that was used is gone with its level: the focus goes on from the map.
      if (document.activeElement === document.body) canvas.current?.focusCircle(null);
    }
  }, [levelName, levelSellers, map.busy, t, setSaid]);

  const at: MapPlace =
    totals === null ? (place ?? COUNTRY) : { region: totals.scope.region, area: totals.scope.area };
  const inArea = totals?.scope.level === 'area';
  const { coverage, failed: coverageFailed } = useCoverage(
    csrfToken,
    canCover && inArea && view !== 'sales' ? at : null,
    activityId,
    map.attempt,
  );
  const activityName =
    activityId === null ? null : (activities.find(({ id }) => id === activityId)?.name ?? null);
  const paint = usePaint(view, totals, coverage, coverageFailed);
  const openedSellers = opened?.sellerCount ?? 0;
  const openedTitle =
    opened === null
      ? ''
      : t('postcode-title', {
          label: totals?.settings.postcodeLabel ?? '',
          postcode: opened.postcode,
        });

  useEffect(() => {
    if (openedTitle !== '') setSaid(t('opened', { place: openedTitle, sellers: openedSellers }));
  }, [openedTitle, openedSellers, t, setSaid]);

  const opener = useRef<Element | null>(null);
  const openAt = async (where: Parameters<typeof map.open>[0]) => {
    const from = document.activeElement;
    const outcome = await map.open(where);
    if (outcome === 'opened') opener.current = from;
    if (outcome === 'failed' || outcome === 'denied') setSaid(t('error.unavailable'));
    return outcome;
  };
  const pick = (spot: Pick<Spot, 'kind' | 'code'>) => {
    if (spot.kind === 'postcode') void openAt({ postcode: spot.code });
    else if (spot.kind === 'region') map.go({ region: spot.code, area: null });
    else if (spot.kind === 'area') map.go({ region: at.region, area: spot.code });
    else {
      // A council has no level below it: the map only goes closer.
      const centre = totals?.rows.find(({ code }) => code === spot.code)?.centre;
      if (centre != null) canvas.current?.show(centre);
      // The focus stays with the council, now in the middle of the map.
      canvas.current?.focusCircle(spot.code);
    }
  };
  const close = () => {
    const code = opened?.postcode ?? null;
    map.closeOpened();
    // Back to the row that opened it, else to its circle, once the page is drawn without it.
    requestAnimationFrame(() => {
      const from = opener.current;
      if (from instanceof HTMLButtonElement && from.isConnected && !('circle' in from.dataset)) {
        from.focus();
      } else canvas.current?.focusCircle(code);
    });
  };

  const showQuiet = (target: Extract<WorthLine, { kind: 'quiet' }>['target']) => {
    if ('place' in target) map.go(target.place);
    else if ('postcode' in target) void openAt({ postcode: target.postcode });
    else canvas.current?.show(target.centre);
  };
  const openCoverage = () => {
    map.chooseView('coverage');
    // The button is gone with its card.
    requestAnimationFrame(() => canvas.current?.focusCircle(null));
  };

  const content = () => {
    if (!valid) {
      return (
        <p className="rounded-lg border border-line bg-surface p-4 text-sm text-fg-secondary">
          {tr('choose')}{' '}
          <a className={LINK} href={mapHref(place, activityId, { id: '30d' }, view)}>
            {tr('back')}
          </a>
        </p>
      );
    }
    if (map.failure === 'no-map') {
      return <EmptyState icon="map-pin" title={t('error.no-map')} body={t('error.no-map-body')} />;
    }
    if (map.failure !== null) {
      return (
        <LoadError
          className=""
          message={map.failure === 'denied' ? t('find.denied') : t('error.unavailable')}
          retryLabel={t('retry')}
          onRetry={map.retry}
        />
      );
    }
    if (totals === null) return <SkeletonRows label={t('loading')} rows={6} />;

    const sellers = sellersOf(totals.total.counts);
    const regionName = regions.find(({ code }) => code === at.region)?.name ?? at.region;
    const levels: readonly { readonly name: string; readonly place: MapPlace }[] = [
      { name: totals.settings.countryName, place: COUNTRY },
      ...(at.region === null
        ? []
        : [
            {
              name: at.area === null ? totals.scope.name : regionName!,
              place: { region: at.region, area: null },
            },
          ]),
      ...(at.area === null ? [] : [{ name: totals.scope.name, place: at }]),
    ];
    const list =
      opened === null ? null : (
        <PostcodeList
          key={opened.postcode}
          opened={opened}
          settings={totals.settings}
          activities={activities}
          activityId={map.openedActivity}
          zone={zone}
          busy={map.openedStale}
          onPage={map.turnTo}
        />
      );
    const filtered = view === 'sales' ? null : activityId;
    const overlay =
      // In Coverage an activity that nobody has here is an answer: every postcode is far.
      sellers > 0 || (view === 'coverage' && inArea) ? null : filtered === null ? (
        <EmptyState size="compact" icon="map-pin" title={t('empty.title')} body={t('empty.body')} />
      ) : (
        <EmptyState
          size="compact"
          icon="map-pin"
          title={t('empty.filtered')}
          action={
            <Button variant="secondary" size="sm" onClick={() => map.chooseActivity(null)}>
              {t('empty.clear')}
            </Button>
          }
        />
      );
    const open = (postcode: string) => void openAt({ postcode });
    const places = (
      <PlacesCard
        totals={totals}
        activityId={activityId}
        period={selection}
        view={view}
        shown={shown}
        onGo={map.go}
        onPostcode={open}
      />
    );
    // The table under the map of the Sales and Coverage views.
    const failedRead = (message: string) => (
      <LoadError className="" message={message} retryLabel={t('retry')} onRetry={map.retry} />
    );
    const under =
      view === 'sales' ? (
        totals.money?.status !== 'ok' ? (
          failedRead(t('money-failed'))
        ) : (
          <SalesCard
            totals={totals}
            place={at}
            activityId={activityId}
            period={selection}
            shown={shown.period}
            onGo={map.go}
            onPostcode={open}
          />
        )
      ) : !inArea ? (
        places
      ) : coverageFailed ? (
        failedRead(t('coverage.failed'))
      ) : coverage === null ? (
        <SkeletonRows label={t('coverage.loading')} rows={3} />
      ) : (
        <CoverageCard
          coverage={coverage}
          settings={totals.settings}
          place={at}
          activityId={activityId}
          activity={activityName}
          period={selection}
          onPostcode={open}
        />
      );
    const sideColumn = view === 'activity' || (opened !== null && desktop);
    return (
      <>
        <nav aria-label={t('trail')}>
          <ol className="flex flex-wrap items-center gap-x-2 text-sm">
            {levels.map(({ name, place: level }, index) => (
              <li key={name} className="flex items-center gap-2">
                {samePlace(level, at) ? (
                  <span aria-current="true" className="font-semibold text-fg">
                    {name}
                  </span>
                ) : (
                  <PlaceLink
                    place={level}
                    activityId={activityId}
                    period={selection}
                    view={view}
                    onGo={map.go}
                  >
                    {name}
                  </PlaceLink>
                )}
                {index === levels.length - 1 ? null : (
                  <span aria-hidden="true" className="text-fg-muted">
                    {'\u203a'}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
        {view === 'activity' ? (
          <KpiRow totals={totals} place={at} activityId={shown.activityId} period={shown.period} />
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {views.length === 1 ? null : (
            <div className="w-full sm:w-auto">
              <PeriodSelector
                label={t('view.label')}
                options={views.map((id) => ({ id, label: t(`view.${id}`) }))}
                value={view}
                onChange={(id) => map.chooseView(id as MapView)}
              />
            </div>
          )}
          {activities.length === 0 && activityId === null ? null : (
            <div className="flex w-full items-center gap-2 sm:w-auto">
              <span aria-hidden="true" className="shrink-0 text-sm text-fg-secondary">
                {t('activity')}
              </span>
              <div className="min-w-0 flex-1 sm:w-56">
                <Select
                  label={t('activity')}
                  hideLabel
                  // Sales are of every activity (ADR-0074, 7.1); the choice waits for the other views.
                  disabled={view === 'sales'}
                  describedBy={view === 'sales' ? everyActivity : undefined}
                  value={view === 'sales' ? '' : (activityId ?? '')}
                  options={[
                    { value: '', label: t('activity-all') },
                    ...activities.map(({ id, name }) => ({ value: id, label: name })),
                  ]}
                  onChange={(event) =>
                    map.chooseActivity(event.target.value === '' ? null : event.target.value)
                  }
                />
              </div>
            </div>
          )}
          {canSeePostcodes ? (
            <div className="w-full sm:ms-auto sm:w-auto">
              <FindBox
                csrfToken={csrfToken}
                postcodeLabel={totals.settings.postcodeLabel}
                onOpen={openAt}
              />
            </div>
          ) : null}
        </div>
        {view === 'sales' && (activities.length > 0 || activityId !== null) ? (
          <p id={everyActivity} className="text-sm text-fg-muted">
            {t('sales.every-activity')}
          </p>
        ) : null}
        {view === 'coverage' && !inArea ? (
          <p className="text-sm text-fg-secondary">{t('coverage.choose-area')}</p>
        ) : null}
        <div
          className={`grid min-w-0 gap-4 ${sideColumn ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}
        >
          <div className="min-w-0">
            {outlines === null ? (
              <SkeletonRows label={t('loading')} rows={6} />
            ) : (
              <SellerMap
                ref={canvas}
                marketId={marketId}
                mapbox={totals.settings.mapboxEnabled ? mapbox : null}
                outlines={outlines}
                totals={totals}
                opened={
                  opened === null
                    ? null
                    : {
                        postcode: opened.postcode,
                        region: opened.region?.code ?? null,
                        centre: opened.centre,
                      }
                }
                busy={map.busy}
                overlay={overlay}
                paint={paint}
                onOpen={pick}
                onSplit={({ members, sellers: joined }) =>
                  setSaid(t('zoomed', { count: members.length, sellers: joined }))
                }
              />
            )}
            {totals.withoutCircle === 0 ? null : (
              <p className="mt-2 text-sm text-fg-muted">
                {t('not-on-map', { count: totals.withoutCircle })}{' '}
                <a
                  className={ROW_LINK}
                  href={sellersHref(
                    { status: 'any', selection: 'not-on-map' },
                    at,
                    shown.activityId,
                    shown.period,
                  )}
                >
                  {t('not-on-map-link', { count: totals.withoutCircle })}
                </a>
              </p>
            )}
          </div>
          {sideColumn ? (
            <div className="flex min-w-0 flex-col gap-4">
              {opened !== null && desktop ? (
                <PostcodeCard title={openedTitle} onClose={close}>
                  {list}
                </PostcodeCard>
              ) : null}
              {view === 'activity' ? (
                <>
                  {places}
                  <WhyCard
                    totals={totals}
                    place={at}
                    activityId={shown.activityId}
                    period={shown.period}
                    onRetry={map.retry}
                  />
                  <WorthCard
                    lines={worthALook(totals, coverage, shown.period)}
                    place={totals.scope.name}
                    postcodeLabel={totals.settings.postcodeLabel}
                    distances={totals.settings.coverage}
                    activity={activityName}
                    waitingHref={sellersHref(
                      { status: 'waiting' },
                      at,
                      shown.activityId,
                      shown.period,
                    )}
                    onShow={showQuiet}
                    onCoverage={openCoverage}
                  />
                </>
              ) : null}
            </div>
          ) : null}
        </div>
        {view === 'activity' ? null : under}
        <BottomSheet
          open={opened !== null && !desktop}
          title={openedTitle}
          closeLabel={t('close-postcode')}
          onClose={close}
        >
          {desktop ? null : list}
        </BottomSheet>
      </>
    );
  };

  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-4"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || opened === null || !desktop || event.defaultPrevented) return;
        close();
      }}
    >
      <PeriodSwitch
        title={title}
        label={tp('label')}
        options={[...KPI_PERIODS, 'custom' as const].map((id) => ({
          id,
          label: tp(PERIOD_KEY[id] as 'today'),
        }))}
        selection={selection}
        today={today}
        zone={zone}
        fields={refusals}
        canExport={false}
        hrefOf={(next) => mapHref(place, activityId, next, view)}
        off={view === 'coverage' && at.area !== null && valid ? t('coverage.no-period') : undefined}
      >
        {/* Figures of the period or activity before are dimmed until the new ones are here. */}
        <div
          aria-busy={map.busy}
          className={`flex min-w-0 flex-col gap-4 transition-opacity ${map.busy && totals !== null ? 'opacity-60' : ''}`}
        >
          {content()}
        </div>
      </PeriodSwitch>
      <p role="status" className="sr-only">
        <span key={said.count}>{said.text}</span>
      </p>
    </section>
  );
}

/** What the Sales and Coverage views paint; null: the circles by status. */
function usePaint(
  view: MapView,
  totals: MapTotals | null,
  coverage: MapCoverage | null,
  coverageFailed: boolean,
): MapPaint | null {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const distance = useDistance();
  return useMemo(() => {
    if (totals === null) return null;
    const { settings, areaPostcodes, money } = totals;
    const titled = (postcode: string, text: string) =>
      t('circle.paint', {
        place: t('postcode-title', { label: settings.postcodeLabel, postcode }),
        text,
      });
    if (view === 'sales' && money?.status === 'ok' && money.currency !== null) {
      const { currency } = money;
      const amounts = salesOf(totals);
      const step = stepOf(amounts);
      const words = (amount: number | null) =>
        amount === null
          ? t('sales.too-few')
          : amount === 0
            ? t('sales.none')
            : kpiMinor(String(amount), currency, locale);
      // Of joined circles the sum, unless one of them is not shown.
      const sumOf = (codes: readonly string[]) =>
        codes.reduce<number | null>((sum, code) => {
          const amount = amounts.get(code) ?? null;
          return sum === null || amount === null ? null : sum + amount;
        }, 0);
      const inside = new Set(areaPostcodes);
      return {
        ...(areaPostcodes === null
          ? {}
          : {
              postcodes: {
                toneOf: (postcode) =>
                  inside.has(postcode) ? salesTone(amounts.get(postcode) ?? 0, step) : null,
                titleOf: (postcode) => titled(postcode, words(amounts.get(postcode) ?? 0)),
              },
            }),
        circles: {
          toneOf: (codes) => salesTone(sumOf(codes), step),
          textOf: (codes) => words(sumOf(codes)),
        },
        legend: <SalesLegend amounts={amounts} currency={currency} />,
      };
    }
    // Without its figures a view never falls back to the circles by status, which answer another
    // question; the circles of Sales stay as the way to a place.
    if (view === 'sales') {
      return {
        circles: { toneOf: () => 'unknown', textOf: () => t('money-failed') },
        legend: <p className="text-sm text-fg">{t('money-failed')}</p>,
      };
    }
    if (view === 'coverage' && totals.scope.level === 'area' && coverage === null) {
      return {
        circles: null,
        legend: (
          <p className="text-sm text-fg">
            {t(coverageFailed ? 'coverage.failed' : 'coverage.loading')}
          </p>
        ),
      };
    }
    if (view === 'coverage' && coverage !== null) {
      const bands = bandsOf(coverage);
      const distances = new Map(coverage.postcodes.map((one) => [one.postcode, one.distance]));
      return {
        postcodes: {
          toneOf: (postcode) => bands.get(postcode) ?? null,
          titleOf: (postcode) => {
            const away = distances.get(postcode) ?? null;
            return titled(
              postcode,
              away === null
                ? t('coverage.nowhere')
                : t('coverage.away', { distance: distance(away, coverage.distances.unit) }),
            );
          },
        },
        circles: null,
        coverage,
        legend: <CoverageLegend coverage={coverage} postcodeLabel={settings.postcodeLabel} />,
      };
    }
    return null;
  }, [view, totals, coverage, coverageFailed, t, locale, distance]);
}
