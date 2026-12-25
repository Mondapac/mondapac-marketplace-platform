'use client';

import { Card, DataList, LoadError } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { numberFormat } from '../shared/intl.ts';
import { EarnedRewards, ProgressBadge, SideReward } from './referral-words.tsx';
import { OWN_REFERRAL_PATH, type OwnMembership } from './types.ts';

/**
 * How this shop does itself when another shop brought it: the way to the goal and what it has. Shown
 * only when there is one, so it says nothing while it loads; a failed read says so with a retry.
 */
export function OwnReferralCard({ timeZone }: { readonly timeZone: string | null }) {
  const t = useTranslations('referrals.own');
  const tl = useTranslations('load');
  const locale = useLocale();
  const [own, setOwn] = useState<OwnMembership | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    const result = await callApi<{ referral: OwnMembership | null }>('GET', OWN_REFERRAL_PATH);
    if (result.ok) setOwn(result.body.referral);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setFailed(true);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (failed) {
    return <LoadError message={t('failed')} retryLabel={tl('retry')} onRetry={() => void load()} />;
  }
  if (own === null) return null;
  const { terms, progress, rewards } = own;
  const money = (minor: string) => formatMinor(minor, terms.currency, locale);
  // Whole percent, rounded down: full only at the goal. The API caps the amount at the goal.
  const percent =
    terms.goalMinor === '0'
      ? 100
      : Number((BigInt(own.countedMinor) * 100n) / BigInt(terms.goalMinor));
  // By these terms the lower rate does not wait for the goal, only for Mondapac's comparison.
  const early =
    progress === 'on-the-way' && terms.shopRateStart === 'APPROVAL' && terms.shop.rate !== null;
  const counted = t('counted', { counted: money(own.countedMinor), goal: money(terms.goalMinor) });
  return (
    <Card title={t('title')}>
      <div className="flex flex-col items-start gap-2">
        <ProgressBadge progress={progress} />
        <p className="text-fg-muted">{t(early ? 'text.early' : `text.${progress}`)}</p>
      </div>
      <div className="flex max-w-md flex-col gap-1">
        <span className="tabular-nums">{counted}</span>
        <span
          role="progressbar"
          aria-label={t('bar')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-valuetext={numberFormat(locale, { style: 'percent' }).format(percent / 100)}
          className="block h-2 w-full overflow-hidden rounded-full bg-muted"
        >
          <span className="block h-full bg-accent" style={{ width: `${percent}%` }} />
        </span>
        <span className="text-sm text-fg-muted">
          {own.countedAt === null
            ? t('not-counted')
            : t('counted-at', { when: shortInstant(own.countedAt, locale, timeZone) })}
        </span>
      </div>
      <DataList
        missing={t(progress === 'ended' ? 'none' : 'none-yet')}
        rows={[
          {
            label: t('goal-by'),
            value:
              own.goalEndsAt === null
                ? t('no-date')
                : shortInstant(own.goalEndsAt, locale, timeZone),
          },
          {
            label: t('promised'),
            value: <SideReward reward={terms.shop} currency={terms.currency} />,
          },
          {
            label: t('reward'),
            value:
              rewards === null ? (
                t('reward-failed')
              ) : rewards.length === 0 ? null : (
                <EarnedRewards rewards={rewards} timeZone={timeZone} />
              ),
          },
        ]}
      />
    </Card>
  );
}
