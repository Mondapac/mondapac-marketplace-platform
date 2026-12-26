import {
  Badge,
  ChartCardSkeleton,
  Banner,
  DashboardCard,
  DashboardGrid,
  DashboardLoading,
  DashboardSlot,
  EmptyState,
  GridItem,
  LinkButton,
  PageHeader,
  formatCount,
  type BadgeTone,
  type DashboardSource,
  type GridLayout,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { known } from '../catalog/format.ts';
import { formatDay } from '../certificates/format.ts';
import { dashboardAlertOf, expiryToneOf } from '../certificates/status.ts';
import { certificatePath, type CertificateList } from '../certificates/types.ts';
import { PAYOUT_ACCOUNT_PATH, type PayoutAccount } from '../payout/types.ts';
import type { SourcesView } from '../stock/types.ts';
import { TodaysTasks } from '../work-queue/todays-tasks.tsx';
import { sellerNavItems } from '../nav.ts';
import type { OwnHealth } from '../performance/types.ts';
import type { SellerKpiSources } from './kpis/load.ts';
import { KpiItems } from './kpis/kpi-section.tsx';
import { PeriodSwitch } from './kpis/period-switch.tsx';
import { mayExport, type Selection } from './kpis/range.ts';
import { DEFAULT_PERIOD, PERIODS } from './kpis/types.ts';
import { GetReadyCard } from './get-ready/get-ready-card.tsx';
import { choiceOf } from './get-ready/types.ts';
import { GRID_CLASS, layoutOf } from './layout.ts';
import { LISTED, type SellerDashboardSources, type Widget } from './types.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';

const STOCK_STATUSES = ['low', 'out'] as const;
const STOCK_TONE: Record<string, BadgeTone> = { low: 'attention', out: 'critical' };
function ok<T>(widget: Widget<T> | null): T | null {
  return widget?.kind === 'ok' ? widget.value : null;
}

/** The text a card skeleton needs: "Still loading…" at 10 s, the card error at 30 s. */
function useSkeletonText() {
  const t = useTranslations();
  return { slowLabel: t('route.slow'), stalledLabel: t('dashboard.error.card') };
}

/** Which words the certificate alert uses for each status it warns about. */
const CERTIFICATE_ALERT: Readonly<Record<string, string>> = {
  expired: 'expired',
  'issuer-not-recognised': 'issuer',
  'approved-expiring': 'expiring',
  'changes-needed': 'changes',
  'approved-renewal-changes-needed': 'changes',
};

/**
 * The certificate alert (seller certificates design 3): an expired or expiring certificate stops
 * offers with its badge from being bought (CERT-15), and one sent back for changes waits on the
 * seller. One banner, the most urgent, linking to that certificate's page.
 */
function CertificateAlert({ list }: { readonly list: CertificateList }) {
  const t = useTranslations('dashboard');
  const format = usePanelFormat();
  const row = dashboardAlertOf(list.certificates);
  if (row === null) return null;
  const words = CERTIFICATE_ALERT[row.status];
  if (words === undefined) return null;
  const submitBy = formatDay(
    (date, options) => format.dateTime(date, options),
    row.renewalSubmitBy,
  );
  const tone =
    words === 'expiring'
      ? (expiryToneOf(row) ?? 'attention')
      : words === 'changes'
        ? 'attention'
        : 'critical';
  const body =
    words === 'expiring'
      ? submitBy === null
        ? t('notice.certificate.expiring.body-plain')
        : t('notice.certificate.expiring.body', { submitBy })
      : t(`notice.certificate.${words}.body`);
  return (
    <div data-testid="certificate-alert" data-status={row.status}>
      <Banner tone={tone} title={t(`notice.certificate.${words}.title`)}>
        <p>
          {body}{' '}
          <a className="font-medium underline" href={certificatePath(row.certificateId)}>
            {t('notice.certificate.action')}
          </a>
        </p>
      </Banner>
    </div>
  );
}

function SetupNotices({
  payout,
  sources,
}: {
  readonly payout: Widget<PayoutAccount> | null;
  readonly sources: Widget<SourcesView> | null;
}) {
  const t = useTranslations('dashboard');
  const notices: ReactNode[] = [];
  if (payout?.kind === 'error') {
    notices.push(
      <Banner key="payout-error" tone="info">
        {t('notice.payout-unreadable')}
      </Banner>,
    );
  }
  const account = ok(payout);
  if (account !== null && !account.ready) {
    notices.push(
      <Banner key="payout" tone="attention" title={t('notice.payout.title')}>
        <p>
          {t('notice.payout.body')}{' '}
          <a className="font-medium underline" href={PAYOUT_ACCOUNT_PATH}>
            {t('notice.payout.action')}
          </a>
        </p>
      </Banner>,
    );
  }
  const view = ok(sources);
  if (view !== null && view.sources.length === 0) {
    notices.push(
      <Banner key="sources" tone="attention" title={t('notice.sources.title')}>
        <p>
          {t('notice.sources.body')}{' '}
          <a className="font-medium underline" href="/settings/stock-locations">
            {t('notice.sources.action')}
          </a>
        </p>
      </Banner>,
    );
  }
  return <>{notices}</>;
}

const HEALTH_TONE = { 'at-risk': 'attention', unhealthy: 'critical' } as const;

/**
 * The store's health, only when its score is low. A new store, too little data or a failed read
 * says nothing here: the Performance page explains those.
 */
function HealthNotice({ widget }: { readonly widget: Widget<OwnHealth> | null }) {
  const t = useTranslations('dashboard.notice.health');
  const card = ok(widget)?.current ?? null;
  if (card?.kind !== 'scored' || (card.band !== 'at-risk' && card.band !== 'unhealthy')) {
    return null;
  }
  return (
    <div data-testid="health-notice" data-band={card.band}>
      <Banner tone={HEALTH_TONE[card.band]} title={t(`${card.band}.title`)}>
        <p>
          {t(`${card.band}.body`)}{' '}
          <a className="font-medium underline" href="/performance">
            {t('action')}
          </a>
        </p>
      </Banner>
    </div>
  );
}

/**
 * Things to fix before selling or being paid; shown above the figures (no skeleton: most of the
 * time there is nothing to say). Each has a slot of its own, so none waits for, or fails with,
 * another read. Only the payout and stock notices wait for "Get ready to sell", which says the same
 * and takes their place while it is open.
 */
function Notices({
  data,
  getReadyCookie,
}: {
  readonly data: SellerDashboardSources;
  readonly getReadyCookie: string | undefined;
}) {
  const setup = (
    <DashboardSlot source={data.payout} fallback={null}>
      {(payout) => (
        <DashboardSlot source={data.sources} fallback={null}>
          {(sources) => <SetupNotices payout={payout} sources={sources} />}
        </DashboardSlot>
      )}
    </DashboardSlot>
  );
  return (
    // Hidden while it holds no notice (a pending slot leaves only a template), so no gap is left.
    <div className="col-span-12 flex min-w-0 flex-col gap-3 xl:order-3 [&:not(:has(>:not(template)))]:hidden">
      <DashboardSlot source={data.certificates} fallback={null}>
        {(certificates) => {
          const list = ok(certificates);
          return list === null ? null : <CertificateAlert list={list} />;
        }}
      </DashboardSlot>
      <DashboardSlot source={data.getReady} fallback={null}>
        {(ready) =>
          ready === null ? (
            setup
          ) : (
            <GetReadyCard ready={ready} initial={choiceOf(getReadyCookie, ready.sellerId)}>
              {setup}
            </GetReadyCard>
          )
        }
      </DashboardSlot>
      <DashboardSlot source={data.health} fallback={null}>
        {(health) => <HealthNotice widget={health} />}
      </DashboardSlot>
    </div>
  );
}

/** Out of stock first, then low stock; the API's order (latest change first) holds within each. */
const byUrgency = (a: { readonly status: string }, b: { readonly status: string }): number =>
  Number(b.status === 'out') - Number(a.status === 'out');

/**
 * The stock watch: sell units that are low or out of stock, each opening that offer's stock page.
 * Best sellers first needs a per-offer sales read that does not exist yet (FE-20261124-seller-stock-watch-best-sellers-first), so the order
 * is out of stock first, then low stock, each by latest change.
 */
function LowStock({
  data,
  canOpenOffers,
  layout,
}: {
  readonly data: SellerDashboardSources;
  /** The session may open the offers list (the "View all" link). */
  readonly canOpenOffers: boolean;
  readonly layout: GridLayout;
}) {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  const text = useSkeletonText();
  if (data.lowStock === null) return null;
  const frame = {
    id: 'dash-low-stock',
    title: t('low-stock.title'),
    scope: t('low-stock.scope'),
    // No low-stock filter on the offers list yet (FE-20261124-offers-list-low-stock-filter): the link opens the list itself.
    ...(canOpenOffers ? { action: { href: '/offers', label: t('view-all') } } : {}),
  };
  return (
    <DashboardSlot
      layout={layout}
      source={data.lowStock}
      fallback={<ChartCardSkeleton {...frame} height={160} {...text} />}
    >
      {(widget) => {
        if (widget === null) return null;
        const page = ok(widget);
        const rows = [...(page?.items ?? [])].sort(byUrgency).slice(0, LISTED);
        return (
          <DashboardCard {...frame} {...(page === null ? { error: t('error.card') } : {})}>
            {rows.length === 0 ? (
              <EmptyState size="compact" icon="check" title={t('low-stock.empty')} />
            ) : (
              <ul aria-label={frame.title} className="flex flex-col divide-y divide-line-row">
                {rows.map((row) => {
                  const status = known(row.status, STOCK_STATUSES);
                  return (
                    <li
                      key={`${row.offerId}:${row.variantId}`}
                      className="flex items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0"
                    >
                      <a
                        className="min-w-0 break-words font-medium text-link underline"
                        href={`/offers/${encodeURIComponent(row.offerId)}/stock`}
                      >
                        {[row.productName ?? t('unnamed-product'), row.variantLabel]
                          .filter((part) => part !== null && part !== '')
                          .join(' · ')}
                      </a>
                      <Badge tone={STOCK_TONE[status] ?? 'neutral'}>
                        {status === 'low' && row.onlyLeft !== null
                          ? t('low-stock.left', { count: formatCount(row.onlyLeft, false, locale) })
                          : t(`low-stock.status.${status}`)}
                      </Badge>
                    </li>
                  );
                })}
              </ul>
            )}
          </DashboardCard>
        );
      }}
    </DashboardSlot>
  );
}

/** True once a card turns out to be absent: no key, or the API refused after all. */
function absent(card: unknown): DashboardSource<boolean> {
  return card instanceof Promise ? card.then((answer) => answer === null) : card === null;
}

/** For a member whose role has no figures: says so, and leads to the first section they work in. */
function NoFigures({ permissionKeys }: { readonly permissionKeys: readonly string[] }) {
  const t = useTranslations();
  // The menu's own rule and order, so the button never opens a page the member may not see.
  const own = sellerNavItems('approved', permissionKeys).filter(
    (item) => item.id !== 's_home' && item.id !== 's_tasks',
  );
  // Performance is open to everyone, so it is a member's own section only when nothing else is.
  const item = own.find((candidate) => candidate.id !== 's_performance') ?? own[0];
  if (item === undefined) return null;
  const section = t(item.labelKey as 'nav.products');
  return (
    <GridItem span={12} mobileOrder="page" className="xl:order-7 *:flex-1">
      <EmptyState
        size="card"
        icon="home"
        title={t('dashboard.none.title')}
        body={t('dashboard.none.body', { section })}
        action={
          <LinkButton variant="secondary" href={item.href}>
            {t('dashboard.none.action', { section })}
          </LinkButton>
        }
      />
    </GridItem>
  );
}

/**
 * The seller dashboard (the home page of an approved seller): what needs doing now, and how sales
 * go. One 12-column grid; its order in the page is the phone, reading and Tab order (layout.ts):
 * notices, today's tasks, the period, the headline figures, the sales chart, the monthly goal, then
 * the best-selling categories and the stock watch. Every card is present only when the session
 * holds the key its read needs. Given promises (the page), each card shows its skeleton until its
 * own read answers (panel loading L4). The period drives the figures, the chart and the
 * categories; it lives in the address (`?period=`).
 */
export function SellerDashboard({
  title,
  data,
  permissionKeys,
  kpis,
  selection = { id: DEFAULT_PERIOD },
  today,
  zone = null,
  getReadyCookie,
}: {
  /** The page title (the h1 of the title row, which holds the period switch). */
  readonly title: string;
  readonly data: SellerDashboardSources;
  readonly permissionKeys: readonly string[];
  /** The KPI reads; absent without the orders key (the figures are sums of the orders). */
  readonly kpis?: SellerKpiSources | null;
  /** What the address asks for: a preset or a custom range. */
  readonly selection?: Selection;
  /** The day now (`YYYY-MM-DD`): the last day a custom range may end on. */
  readonly today: string;
  /** The IANA zone of the counted time and of the file name's day. */
  readonly zone?: string | null;
  /** The `GET_READY_COOKIE` cookie: whether the owner hid "Get ready to sell" on this browser. */
  readonly getReadyCookie?: string | undefined;
}) {
  const t = useTranslations('dashboard');
  const tk = useTranslations('dashboard.kpi');
  const layout = layoutOf({
    figures:
      kpis == null
        ? 0
        : (kpis.kpis === null ? 0 : 2) +
          (kpis.netEarnings === null ? 0 : 1) +
          (kpis.nextPayout === null ? 0 : 1),
    chart: kpis != null && kpis.kpis !== null,
    tasks: data.tasks !== null,
    stock: data.lowStock !== null,
  });
  return (
    <DashboardLoading label={t('loading')}>
      <DashboardGrid className={GRID_CLASS}>
        <PageHeader
          title={title}
          actionsSlot={kpis == null}
          className={`col-span-12 min-w-0 xl:order-1 ${kpis == null ? '' : 'xl:col-span-3'}`}
        />
        <Notices data={data} getReadyCookie={getReadyCookie} />
        <TodaysTasks source={data.tasks} zone={zone} layout={layout.tasks} />
        {kpis == null ? (
          <DashboardSlot source={absent(data.lowStock)} fallback={null}>
            {(refused) => (refused ? <NoFigures permissionKeys={permissionKeys} /> : null)}
          </DashboardSlot>
        ) : (
          <PeriodSwitch
            label={tk('period.label')}
            options={[...PERIODS, 'custom' as const].map((id) => ({
              id,
              label: tk(`period.${id}`),
            }))}
            selection={selection}
            today={today}
            zone={zone}
            canExport={mayExport(permissionKeys)}
          >
            <KpiItems sources={kpis} period={selection.id} layout={layout} />
          </PeriodSwitch>
        )}
        <LowStock
          data={data}
          canOpenOffers={permissionKeys.includes('catalog.own-product.view')}
          layout={layout.stock}
        />
      </DashboardGrid>
    </DashboardLoading>
  );
}
