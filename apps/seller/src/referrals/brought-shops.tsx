'use client';

import { CARD_TABLE, Card, EmptyState } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { shortInstant } from '../catalog/format.ts';
import { EarnedRewards, ProgressBadge } from './referral-words.tsx';
import type { BroughtShop, OwnReferrals } from './types.ts';

function RewardCell({
  shop,
  timeZone,
}: {
  readonly shop: BroughtShop;
  readonly timeZone: string | null;
}) {
  const t = useTranslations('referrals.shops');
  if (shop.progress !== 'reached') return <span className="text-fg-muted">{t('no-reward')}</span>;
  if (!shop.rewarded) return <span className="text-fg-muted">{t('over-limit')}</span>;
  if (shop.rewards === null) return <span className="text-fg-muted">{t('reward-failed')}</span>;
  if (shop.rewards.length === 0) return <span className="text-fg-muted">{t('no-reward')}</span>;
  return <EarnedRewards rewards={shop.rewards} timeZone={timeZone} />;
}

/**
 * The shops this one brought, newest first. The API gives the newest 100 and a shop earns for about
 * ten a year, so this is no super list; the note says when some are left out.
 */
export function BroughtShops({
  own,
  timeZone,
}: {
  readonly own: OwnReferrals;
  readonly timeZone: string | null;
}) {
  const t = useTranslations('referrals.shops');
  const locale = useLocale();
  const { referrals, total } = own;
  const when = (iso: string | null) =>
    iso === null ? t('no-date') : shortInstant(iso, locale, timeZone);
  const heads = ['shop', 'joined', 'goal-by', 'status', 'reward'] as const;
  return (
    <Card title={t('title')}>
      {referrals.length === 0 ? (
        <EmptyState
          size="compact"
          icon="store"
          title={t('empty.title')}
          body={own.terms === null ? undefined : t('empty.body')}
        />
      ) : (
        <>
          <div className="overflow-hidden rounded-md border border-line lg:overflow-x-auto">
            <table className={CARD_TABLE.table}>
              <caption className="sr-only">{t('title')}</caption>
              <thead className={CARD_TABLE.head}>
                <tr>
                  {heads.map((head) => (
                    <th key={head} scope="col" className="px-4 py-3 text-start font-medium">
                      {t(`column.${head}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className={CARD_TABLE.body}>
                {referrals.map((shop) => (
                  <tr key={shop.number} className={CARD_TABLE.row}>
                    <th scope="row" className={`${CARD_TABLE.cell} text-start font-medium`}>
                      {t('name', { number: shop.number })}
                    </th>
                    <td className={CARD_TABLE.labelled} data-label={t('column.joined')}>
                      <span>{when(shop.joinedAt)}</span>
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('column.goal-by')}>
                      <span>{when(shop.goalEndsAt)}</span>
                    </td>
                    <td className={CARD_TABLE.corner}>
                      <ProgressBadge progress={shop.progress} />
                    </td>
                    <td className={CARD_TABLE.labelled} data-label={t('column.reward')}>
                      <RewardCell shop={shop} timeZone={timeZone} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > referrals.length ? (
            <p className="text-sm text-fg-muted">
              {t('newest', { shown: referrals.length, total })}
            </p>
          ) : null}
          <p className="text-sm text-fg-muted">{t('privacy')}</p>
          {referrals.some((shop) => shop.progress === 'waiting') ? (
            <p className="text-sm text-fg-muted">{t('waiting-hint')}</p>
          ) : null}
        </>
      )}
    </Card>
  );
}
