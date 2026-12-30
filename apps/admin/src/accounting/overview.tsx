'use client';

import {
  Banner,
  DashboardGrid,
  DashboardLoading,
  DashboardSlot,
  type DashboardSource,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { RetryError } from '../dashboard/retry-error.tsx';
import type { Widget } from '../dashboard/types.ts';
import type { PayoutMoney } from '../payouts/types.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { listText } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { NeedsYou } from './needs-you.tsx';
import {
  PartSlot,
  Section,
  Tile,
  tileLayout,
  Tiles,
  type TileContent,
  type TileFrame,
} from './section.tsx';
import {
  PAYOUT_VIEW,
  type NextRunAnswer,
  type OverviewSources,
  type OwedToSellers,
} from './types.ts';

const OWED: readonly TileFrame[] = [
  { id: 'ready', icon: 'wallet', tile: 'blue', span: 4, phoneSpan: 6 },
  { id: 'waiting', icon: 'clock', tile: 'violet', span: 4, phoneSpan: 6 },
  { id: 'in-payouts', icon: 'receipt', tile: 'aqua', span: 4, phoneSpan: 12 },
  { id: 'held', icon: 'lock', tile: 'slate', span: 6, phoneSpan: 6 },
  { id: 'blocked', icon: 'ban', tile: 'slate', span: 6, phoneSpan: 6 },
];
const NEEDED: TileFrame = { id: 'needed', icon: 'receipt', tile: 'blue', span: 4, phoneSpan: 12 };
const STRIPE: readonly TileFrame[] = [
  { id: 'available', icon: 'wallet', tile: 'aqua', span: 4, phoneSpan: 12 },
  { id: 'on-the-way', icon: 'clock', tile: 'violet', span: 4, phoneSpan: 12 },
];
const CREDIT: TileFrame = {
  id: 'store-credit',
  icon: 'wallet',
  tile: 'blue',
  span: 6,
  phoneSpan: 12,
};
const DISPUTES: TileFrame = {
  id: 'open-disputes',
  icon: 'shield-check',
  tile: 'slate',
  span: 6,
  phoneSpan: 12,
};
const DAY_MS = 24 * 3_600_000;
const isAboveZero = ({ amountMinor }: PayoutMoney) => BigInt(amountMinor) > 0n;
const skeletons = (frames: readonly TileFrame[]) => (
  <Tiles tiles={frames.map((frame) => ({ frame, content: null }))} />
);

/** Money in the page's locale; a balance may be below zero. */
function useMoney() {
  const locale = useLocale();
  return ({ amountMinor, currency }: PayoutMoney): string =>
    amountMinor.startsWith('-')
      ? `-${formatMinor(amountMinor.slice(1), currency, locale)}`
      : formatMinor(amountMinor, currency, locale);
}

function Owed({
  owed,
  zone,
  canOpenPayouts,
}: {
  readonly owed: OwedToSellers;
  readonly zone: string;
  readonly canOpenPayouts: boolean;
}) {
  const t = useTranslations('accounting');
  const locale = useLocale();
  const money = useMoney();
  const amounts: Partial<Record<TileFrame['id'], PayoutMoney>> = {
    ready: owed.ready,
    waiting: owed.waiting,
    'in-payouts': owed.inPayouts,
    held: owed.held,
    blocked: owed.blocked,
  };
  // Only a list that shows exactly that money is linked.
  const links: Partial<Record<TileFrame['id'], string>> = {
    held: '/held-money?view=held',
    blocked: '/held-money?view=blocked',
  };
  return (
    <Section
      id="accounting-owed"
      title={t('owed.title-total', { total: money(owed.total) })}
      links={canOpenPayouts ? [{ href: '/payouts', label: t('owed.open-payouts') }] : []}
    >
      <Tiles
        tiles={OWED.map((frame) => {
          const href = links[frame.id];
          return {
            frame,
            content: {
              value: money(amounts[frame.id]!),
              scope: t(`tile.${frame.id}.scope`),
              ...(href === undefined ? {} : { href }),
            },
          };
        })}
      />
      <div className="flex flex-col gap-1 text-sm text-fg-muted">
        {isAboveZero(owed.sellersOwe) ? (
          <p>{t('owed.sellers-owe', { amount: money(owed.sellersOwe) })}</p>
        ) : null}
        {isAboveZero(owed.notScheduled) ? (
          <p>{t('owed.not-scheduled', { amount: money(owed.notScheduled) })}</p>
        ) : null}
        <p>{t('owed.counted', { time: formatInstantInZone(owed.countedAt, locale, zone) })}</p>
      </div>
    </Section>
  );
}

function NextRun({ answer, zone }: { readonly answer: NextRunAnswer; readonly zone: string }) {
  const t = useTranslations('accounting');
  const locale = useLocale();
  const money = useMoney();
  const { owed, funding } = answer;
  const run = owed.nextRun;
  const { check } = funding;
  const readAt = check === null ? '' : formatInstantInZone(check.checkedAt, locale, zone);
  // An old balance is no balance: it is neither shown nor compared.
  const balance =
    check !== null && check.current && check.available !== null && check.pending !== null
      ? { available: check.available, pending: check.pending }
      : null;
  const tile = (amount: PayoutMoney | undefined): TileContent => {
    if (amount !== undefined) {
      return { value: money(amount), scope: t('balance.read', { time: readAt }) };
    }
    if (check === null) return { note: t('balance.never'), scope: t('balance.stripe') };
    return {
      note: t('balance.not-available'),
      scope: t(check.available === null ? 'balance.last-tried' : 'balance.last-read', {
        time: readAt,
      }),
    };
  };
  const isSoon = run !== null && Date.parse(run.at) - Date.parse(owed.countedAt) <= DAY_MS;
  const missing =
    run === null || balance === null
      ? 0n
      : BigInt(run.needed.amountMinor) - BigInt(balance.available.amountMinor);
  const short = (currency: string) => money({ amountMinor: missing.toString(), currency });
  return (
    <Section
      id="accounting-next-run"
      title={
        run === null
          ? t('next-run.none')
          : t('next-run.title-at', { time: formatInstantInZone(run.at, locale, zone) })
      }
    >
      {run !== null && isSoon && balance === null ? (
        <Banner tone="attention">{t('next-run.unknown')}</Banner>
      ) : null}
      {run !== null && balance !== null && missing > 0n ? (
        isSoon ? (
          <Banner tone="critical" title={t('next-run.short-title')}>
            {t('next-run.short', {
              needed: money(run.needed),
              available: money(balance.available),
              short: short(run.needed.currency),
            })}
          </Banner>
        ) : (
          <p className="text-sm text-fg-muted">
            {t('next-run.short-early', {
              short: short(run.needed.currency),
              pending: money(balance.pending),
            })}
          </p>
        )
      ) : null}
      <Tiles
        tiles={[
          ...(run === null
            ? []
            : [
                {
                  frame: NEEDED,
                  content: { value: money(run.needed), scope: t('tile.needed.scope') },
                },
              ]),
          { frame: STRIPE[0]!, content: tile(balance?.available) },
          { frame: STRIPE[1]!, content: tile(balance?.pending) },
        ]}
      />
    </Section>
  );
}

/** One figure over a read of its own; a failed one says so in its place. */
function OwnTile<T>({
  frame,
  source,
  failed,
  children,
}: {
  readonly frame: TileFrame;
  readonly source: DashboardSource<Widget<T> | null> | null;
  readonly failed: string;
  readonly children: (value: T) => TileContent;
}) {
  if (source === null) return null;
  return (
    <DashboardSlot
      source={source}
      layout={tileLayout(frame)}
      fallback={<Tile frame={frame} content={null} />}
    >
      {(widget) =>
        widget === null ? null : widget.kind === 'error' ? (
          <div className="flex-1">
            <RetryError message={failed} />
          </div>
        ) : (
          <Tile frame={frame} content={children(widget.value)} />
        )
      }
    </DashboardSlot>
  );
}

/** What customers are owed: the store credit they hold, and the money in dispute. */
function Customers({ credit, disputes }: Pick<OverviewSources, 'credit' | 'disputes'>) {
  const t = useTranslations('accounting');
  const locale = useLocale();
  const money = useMoney();
  if (credit === null && disputes === null) return null;
  return (
    <Section
      id="accounting-customers"
      title={t('customers.title')}
      // The list has no view of all the open ones, so the tile itself is no link.
      links={disputes === null ? [] : [{ href: '/disputes', label: t('customers.open-disputes') }]}
    >
      <DashboardGrid>
        <OwnTile frame={CREDIT} source={credit} failed={t('customers.credit-failed')}>
          {({ owed, currency }) => ({
            value: money({ amountMinor: owed, currency }),
            scope: t('tile.store-credit.scope'),
            href: '/store-credit',
          })}
        </OwnTile>
        <OwnTile frame={DISPUTES} source={disputes} failed={t('customers.disputes-failed')}>
          {({ count, amounts }) => ({
            value: listText(amounts.map(money), locale),
            scope: t('tile.open-disputes.scope', { count }),
          })}
        </OwnTile>
      </DashboardGrid>
    </Section>
  );
}

/**
 * The accounting Overview (accounting PR 2.1): what needs an admin today, the money owed to sellers,
 * whether the next payout run is covered, and what customers are owed. Each part has its own read
 * and key; without the key it is absent.
 */
export function AccountingOverview({
  sources,
  permissionKeys,
  zone,
}: {
  readonly sources: OverviewSources;
  readonly permissionKeys: readonly string[];
  /** The IANA zone of the viewer's times (ADR-0005). */
  readonly zone: string;
}) {
  const t = useTranslations('accounting');
  return (
    <DashboardLoading label={t('loading')} className="flex flex-col gap-6">
      <NeedsYou source={sources.queues} />
      {sources.owed === null ? null : (
        <PartSlot
          id="accounting-owed"
          title={t('owed.title')}
          source={sources.owed}
          loading={skeletons(OWED)}
          failed={t('owed.failed')}
        >
          {(owed) => (
            <Owed owed={owed} zone={zone} canOpenPayouts={permissionKeys.includes(PAYOUT_VIEW)} />
          )}
        </PartSlot>
      )}
      {sources.nextRun === null ? null : (
        <PartSlot
          id="accounting-next-run"
          title={t('next-run.title')}
          source={sources.nextRun}
          loading={skeletons([NEEDED, ...STRIPE])}
          failed={t('next-run.failed')}
        >
          {(answer) => <NextRun answer={answer} zone={zone} />}
        </PartSlot>
      )}
      <Customers credit={sources.credit} disputes={sources.disputes} />
    </DashboardLoading>
  );
}
