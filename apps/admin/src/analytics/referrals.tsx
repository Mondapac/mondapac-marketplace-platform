import { DashboardCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from '../dashboard/kpi-parts.tsx';
import { FIGURE, Hint, MUTED, Tile, failedCard } from '../dashboard/kpi-phase2.tsx';
import { RetryError } from '../dashboard/retry-error.tsx';
import { MIN_ORDERS } from '../dashboard/kpis.tsx';
import type {
  FriendReferralsKpis,
  RewardsGiven,
  ShopReferralsKpis,
} from '../dashboard/kpi-types.ts';
import { BUYER_REFERRAL_HREF } from '../referrals/types.ts';
import { SELLER_REFERRAL_HREF } from '../seller-referral/types.ts';
import { FigureRow, RowAmount, SMALL_TITLE } from './coupons.tsx';

type Friends = Extract<FriendReferralsKpis, { status: 'available' }>;
type Shops = Extract<ShopReferralsKpis, { status: 'available' }>;

const LINK = 'text-link underline';

/** One half of the card: a title with the way to its page, then its figures. */
function Half({
  title,
  definition,
  link,
  children,
}: {
  readonly title: string;
  readonly definition: string;
  readonly link: { readonly href: string; readonly label: string };
  readonly children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-1">
          <h3 className={SMALL_TITLE}>{title}</h3>
          <Hint name={title} definition={definition} />
        </div>
        <a
          className={`inline-flex min-h-11 shrink-0 items-center text-xs font-medium lg:min-h-0 ${LINK}`}
          href={link.href}
        >
          {link.label}
        </a>
      </div>
      {children}
    </div>
  );
}

/** The rewards of the period, and what waits for a check now. */
function Rows({
  rewards,
  about,
  held,
  of,
  href,
}: {
  readonly rewards: RewardsGiven | null;
  readonly about: string;
  readonly held: number | null;
  /** The half's title, to tell the two links to held ones apart. */
  readonly of: string;
  readonly href: string;
}) {
  const t = useTranslations('analytics.marketing.referrals');
  const locale = useLocale();
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rewards === null ? null : (
        <FigureRow
          label={t('rewards.label')}
          about={rewards.amount === null ? t('rewards.few', { minimum: MIN_ORDERS }) : about}
        >
          {rewards.count === 0 ? (
            <span className="shrink-0 font-medium text-fg-secondary">{t('rewards.none')}</span>
          ) : (
            <RowAmount amount={rewards.amount} />
          )}
        </FigureRow>
      )}
      {held === null ? null : (
        <FigureRow
          label={
            held === 0 ? (
              t('held.label')
            ) : (
              <a
                className={`-my-3 inline-flex min-h-11 items-center lg:my-0 lg:min-h-0 ${LINK}`}
                href={`${href}?tab=review`}
                aria-label={t('held.of', { of })}
              >
                {t('held.label')}
              </a>
            )
          }
          about={t('held.about')}
        >
          <span className="shrink-0 font-semibold tabular-nums text-fg">
            {formatCount(held, false, locale)}
          </span>
        </FigureRow>
      )}
    </ul>
  );
}

function FriendsHalf({ k }: { readonly k: Friends }) {
  const t = useTranslations('analytics.marketing.referrals');
  const locale = useLocale();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Tile label={t('friends.invites')}>
          <span className={FIGURE}>{formatCount(k.invites, false, locale)}</span>
        </Tile>
        <Tile
          label={t('friends.first-orders')}
          hint={
            k.firstOrdersBp === null
              ? undefined
              : t('friends.of-invites', { share: kpiRate(k.firstOrdersBp, locale) })
          }
        >
          <span className={FIGURE}>{formatCount(k.firstOrders, false, locale)}</span>
        </Tile>
      </div>
      <Rows
        rewards={k.rewards}
        about={t('friends.rewards')}
        of={t('friends.title')}
        held={k.held}
        href={BUYER_REFERRAL_HREF}
      />
      {k.refundsCounted ? null : <p className={`m-0 ${MUTED}`}>{t('refunds-not-counted')}</p>}
    </>
  );
}

function ShopsHalf({ k }: { readonly k: Shops }) {
  const t = useTranslations('analytics.marketing.referrals');
  const locale = useLocale();
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Tile label={t('shops.joined')}>
          <span className={FIGURE}>{formatCount(k.joined, false, locale)}</span>
        </Tile>
        <Tile
          label={t('shops.reached')}
          hint={
            k.goal === null
              ? undefined
              : t('shops.goal', { amount: kpiMoney(k.goal.amount, locale), days: k.goal.days })
          }
        >
          <span className={FIGURE}>{formatCount(k.reached, false, locale)}</span>
        </Tile>
      </div>
      <Rows
        rewards={k.rewards}
        about={t('shops.rewards')}
        of={t('shops.title')}
        held={k.held}
        href={SELLER_REFERRAL_HREF}
      />
    </>
  );
}

/**
 * How the invites of buyers and of shops did in the period, and what waits for a check now
 * (marketing plan PR 3.10). Each half needs the key of the page it opens, and fails alone; a half
 * that is off and has nothing to tell is absent, and without both there is no card.
 */
export function ReferralsCard({ source, allowed }: Pick<CardProps, 'source' | 'allowed'>) {
  const t = useTranslations('analytics.marketing.referrals');
  const range = useRange();
  const frame = { id: 'analytics-referrals', title: t('title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={200} />}>
      {(result) => {
        const friends = part(result, allowed.friendReferrals, (value) => value.friendReferrals);
        const shops = part(result, allowed.shopReferrals, (value) => value.shopReferrals);
        const halves: { readonly id: 'friends' | 'shops'; readonly body: ReactNode }[] = [];
        if (friends.kind === 'failed') halves.push({ id: 'friends', body: null });
        else if (friends.kind === 'ok' && friends.kpis.status === 'available') {
          halves.push({ id: 'friends', body: <FriendsHalf k={friends.kpis} /> });
        }
        if (shops.kind === 'failed') halves.push({ id: 'shops', body: null });
        else if (shops.kind === 'ok' && shops.kpis.status === 'available') {
          halves.push({ id: 'shops', body: <ShopsHalf k={shops.kpis} /> });
        }
        if (halves.length === 0) return null;
        if (halves.every(({ body }) => body === null)) return failedCard(frame);
        const answer = friends.kind === 'ok' ? friends : shops.kind === 'ok' ? shops : null;
        const scope = answer === null ? null : range(answer.value);
        return (
          <DashboardCard
            {...frame}
            {...(scope === null ? {} : { scope })}
            titleAdornment={<Hint name={frame.title} definition={t('definition')} />}
          >
            <div className={`grid gap-x-8 gap-y-6 ${halves.length === 2 ? 'lg:grid-cols-2' : ''}`}>
              {halves.map(({ id, body }) => (
                <Half
                  key={id}
                  title={t(`${id}.title`)}
                  definition={t(`${id}.definition`)}
                  link={{
                    href: id === 'friends' ? BUYER_REFERRAL_HREF : SELLER_REFERRAL_HREF,
                    label: t(`${id}.action`),
                  }}
                >
                  {body ?? <RetryError />}
                </Half>
              ))}
            </div>
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
