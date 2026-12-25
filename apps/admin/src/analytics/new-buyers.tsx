import { ChartEmpty, DashboardCard, StatDelta, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { guardDelta, kpiDayLabel, kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import {
  CardSkeleton,
  Slot,
  part,
  useDelta,
  useRange,
  type CardProps,
} from '../dashboard/kpi-parts.tsx';
import { FIGURE, Hint, MUTED, Tile, failedCard } from '../dashboard/kpi-phase2.tsx';
import type {
  BoughtAgainKpi,
  FirstOrderEffectKpi,
  FriendInvitesKpi,
  NewBuyersKpis,
} from '../dashboard/kpi-types.ts';
import { MIN_ORDERS } from '../dashboard/kpis.tsx';
import { BuyerOrdersBar } from './new-buyers-bar.tsx';

/** 1 to 4: too few to show without pointing at someone. None at all is a plain fact. */
const tooFew = (count: number): boolean => count > 0 && count < MIN_ORDERS;

/** Words in the place of a figure: a missing one is said, never shown as zero. */
const WORDS = 'text-sm font-medium text-fg-secondary';

function Orders({ orders }: { readonly orders: NewBuyersKpis['orders'] }) {
  const t = useTranslations('analytics.marketing');
  const { first, repeat, unknown } = orders;
  return (
    <div className="flex flex-col gap-2">
      <h3 className="m-0 text-xs font-semibold text-fg-secondary">
        {t('new-buyers.orders.title')}
      </h3>
      {tooFew(first) || tooFew(repeat) ? (
        <ChartEmpty
          height={72}
          message={t('not-enough')}
          hint={t('new-buyers.orders.too-few', { minimum: MIN_ORDERS })}
        />
      ) : (
        <BuyerOrdersBar first={first} repeat={repeat} />
      )}
      {unknown === 0 ? null : (
        <p className={`m-0 ${MUTED}`}>
          {tooFew(unknown)
            ? t('new-buyers.orders.unknown-few', { minimum: MIN_ORDERS })
            : t('new-buyers.orders.unknown', { count: unknown })}
        </p>
      )}
    </div>
  );
}

/** The share of an earlier group of new buyers that came back; the group's days are always named.
 * A share of 1 to 4 buyers is held back like their count. */
function BoughtAgain({ again }: { readonly again: BoughtAgainKpi }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  return (
    <Tile
      label={t('new-buyers.again.label', { days: again.withinDays })}
      hint={t('new-buyers.again.group', {
        from: kpiDayLabel(again.group.from, locale),
        to: kpiDayLabel(again.group.to, locale),
      })}
    >
      {again.status === 'available' && !tooFew(again.boughtAgain) ? (
        <span className={FIGURE}>{kpiRate(again.rateBp, locale)}</span>
      ) : (
        <span className={WORDS}>
          {t(again.status === 'unavailable' ? 'unavailable' : 'not-enough')}
        </span>
      )}
    </Tile>
  );
}

/** What stands in for the two figures of the first-order discount; null when they can be shown. */
const missingEffect = (effect: FirstOrderEffectKpi): 'preparing' | 'not-enough' | null =>
  effect.status === 'preparing'
    ? 'preparing'
    : effect.status === 'not-enough-data' || tooFew(effect.orders)
      ? 'not-enough'
      : null;

function CostPerNewBuyer({ effect }: { readonly effect: FirstOrderEffectKpi }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const missing = missingEffect(effect);
  return (
    <Tile label={t('new-buyers.cost.label')} hint={t('new-buyers.cost.of')}>
      {missing === null && effect.status === 'available' ? (
        <span className={FIGURE}>{kpiMoney(effect.costPerNewBuyer, locale)}</span>
      ) : (
        <span className={WORDS}>{t(missing ?? 'not-enough')}</span>
      )}
    </Tile>
  );
}

/** How many of the new buyers came in one way: the share, or the words in its place. */
function CameBy({
  label,
  share,
  newBuyers,
  words,
}: {
  readonly label: string;
  /** Null: `words` stand in for it. */
  readonly share: { readonly buyers: number; readonly shareBp: number } | null;
  readonly newBuyers: number;
  readonly words: string;
}) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  return (
    <div className="flex items-start justify-between gap-4 text-sm">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-fg">{label}</span>
        {share === null ? null : (
          <span className={MUTED}>
            {t('new-buyers.came-of', { count: share.buyers, buyers: newBuyers })}
          </span>
        )}
      </span>
      {share === null ? (
        <span className="shrink-0 font-medium text-fg-secondary">{words}</span>
      ) : (
        <span className="shrink-0 font-semibold tabular-nums text-fg">
          {kpiRate(share.shareBp, locale)}
        </span>
      )}
    </div>
  );
}

function CameWithDiscount({
  effect,
  newBuyers,
}: {
  readonly effect: FirstOrderEffectKpi;
  readonly newBuyers: number;
}) {
  const t = useTranslations('analytics.marketing');
  const missing = missingEffect(effect);
  return (
    <CameBy
      label={t('new-buyers.first-order.label')}
      share={
        missing === null && effect.status === 'available'
          ? { buyers: effect.orders, shareBp: effect.shareBp }
          : null
      }
      newBuyers={newBuyers}
      words={t(missing ?? 'not-enough')}
    />
  );
}

function CameByFriend({
  invites,
  newBuyers,
}: {
  readonly invites: FriendInvitesKpi;
  readonly newBuyers: number;
}) {
  const t = useTranslations('analytics.marketing');
  return (
    <CameBy
      label={t('new-buyers.friend.label')}
      share={invites.status === 'available' ? invites : null}
      newBuyers={newBuyers}
      words={t(invites.status === 'unavailable' ? 'unavailable' : 'not-enough')}
    />
  );
}

/**
 * The buyers whose first order was paid in the period, and whether new buyers stay. The two figures
 * of the first-order discount are there only while the API sends them: off, they are absent.
 */
export function NewBuyersCard({
  source,
  allowed,
  period,
  canOpenCustomers,
}: CardProps & { readonly canOpenCustomers: boolean }) {
  const t = useTranslations('analytics.marketing');
  const locale = useLocale();
  const range = useRange();
  const delta = useDelta(period);
  const frame = { id: 'analytics-new-buyers', title: t('new-buyers.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={260} />}>
      {(result) => {
        const buyers = part(result, allowed.discounts, (value) => value.newBuyers);
        if (buyers.kind === 'hidden') return null;
        if (buyers.kind === 'failed') return failedCard(frame);
        const k = buyers.kpis;
        const scope = range(buyers.value);
        const effect = k.firstOrderDiscount;
        const invites = k.friendInvites ?? null;
        const few = tooFew(k.newBuyers);
        const change = few
          ? undefined
          : delta(guardDelta(k.change, k.newBuyers, k.previousNewBuyers), 'percent', 'better');
        return (
          <DashboardCard
            {...frame}
            {...(scope === null ? {} : { scope })}
            {...(canOpenCustomers
              ? { action: { href: '/customers', label: t('new-buyers.action') } }
              : {})}
            titleAdornment={
              <Hint
                name={frame.title}
                definition={[
                  t('new-buyers.definition'),
                  ...(effect === null ? [] : [t('new-buyers.definition-cost')]),
                  ...(invites === null ? [] : [t('new-buyers.definition-friend')]),
                ].join(' ')}
              />
            }
          >
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-1">
                {few ? (
                  <>
                    <span className="text-lg font-medium text-fg-secondary">{t('not-enough')}</span>
                    <span className={MUTED}>
                      {t('new-buyers.too-few', { minimum: MIN_ORDERS })}
                    </span>
                  </>
                ) : (
                  <span className="text-sm text-fg-secondary">
                    <span className="text-2xl font-semibold tabular-nums text-fg">
                      {formatCount(k.newBuyers, false, locale)}
                    </span>{' '}
                    {t('new-buyers.unit', { count: k.newBuyers })}
                  </span>
                )}
                {change === undefined ? null : <StatDelta {...change} />}
              </div>
              <Orders orders={k.orders} />
              <div className="grid grid-cols-2 gap-3">
                <BoughtAgain again={k.boughtAgain} />
                {effect === null ? null : <CostPerNewBuyer effect={effect} />}
              </div>
              {effect === null ? null : (
                <CameWithDiscount effect={effect} newBuyers={k.newBuyers} />
              )}
              {invites === null ? null : <CameByFriend invites={invites} newBuyers={k.newBuyers} />}
            </div>
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
