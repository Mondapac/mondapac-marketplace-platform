'use client';

import {
  Banner,
  Button,
  Card,
  EmptyState,
  LinkButton,
  SkeletonRows,
  SuperTable,
  toast,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { shortInstantInZone } from '../shared/format.ts';
import { CancelCouponDialog } from './cancel-coupon.tsx';
import { CouponStateBadges, useCouponDetail, useRewardText, useUsesText } from './coupon-words.tsx';
import { GiveCouponDialog } from './give-coupon-dialog.tsx';
import { customerCouponsHref, type Coupon, type CouponTarget, type GiveKind } from './types.ts';
import { useRead } from './use-options.ts';

/** The newest coupons shown; "View all" opens the rest on the Coupons page, a super list. */
const SHOWN = 5;

/**
 * The customer's coupons on their Overview (marketing plan PR 1.4): the newest five, a coupon as a
 * gift or an apology for who may give one, and Cancel for a manager. Without the promotions keys, or
 * while promotions are off in the Market, there is no card.
 */
export function CustomerCouponsCard({
  accountId,
  name,
  gives,
  manager,
  csrfToken,
  zone,
  onChanged,
}: {
  readonly accountId: string;
  readonly name: string;
  readonly gives: readonly GiveKind[];
  readonly manager: boolean;
  readonly csrfToken: string;
  readonly zone: string;
  readonly onChanged: () => void;
}) {
  const t = useTranslations('coupons');
  const tc = useTranslations('coupons.card');
  const tl = useTranslations('load');
  const locale = useLocale();
  const rewardText = useRewardText();
  const usesText = useUsesText();
  const { read, retry } = useRead<{
    readonly items: readonly Coupon[];
    readonly next: string | null;
  }>(`promotions/admin/customers/${encodeURIComponent(accountId)}/coupons`);
  const [giving, setGiving] = useState<GiveKind | null>(null);
  const [cancelling, setCancelling] = useState<CouponTarget | null>(null);
  const detailOf = useCouponDetail(zone);
  if (read.state === 'hidden') return null;
  const changed = () => {
    void retry();
    onChanged();
  };

  const columns: SuperColumn<Coupon>[] = [
    {
      id: 'coupon',
      header: tc('col.coupon'),
      primary: true,
      cell: (one) => (
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">{rewardText(one.reward, one.currency)}</span>
          <span className="text-sm wrap-anywhere text-fg-muted">{one.promotionName}</span>
        </span>
      ),
    },
    { id: 'source', header: tc('col.source'), cell: (one) => t(`source.${one.source}`) },
    {
      id: 'state',
      header: tc('col.state'),
      corner: true,
      cell: (one) => <CouponStateBadges state={one.state} testMode={one.testMode} />,
    },
    {
      id: 'uses',
      header: tc('col.uses'),
      numeric: true,
      cell: (one) => usesText(one.uses, one.maxUses),
    },
    {
      id: 'ends',
      header: tc('col.ends'),
      cell: (one) =>
        one.endsAt === null ? t('no-end') : shortInstantInZone(one.endsAt, locale, zone, true),
    },
    ...(manager
      ? [
          {
            id: 'actions',
            header: tc('col.actions'),
            cell: (one: Coupon) =>
              one.state === 'ready' || one.state === 'held' ? (
                <Button
                  variant="secondary"
                  aria-label={tc('cancel-for', { name: one.promotionName })}
                  onClick={() =>
                    setCancelling({
                      id: one.id,
                      name: one.promotionName,
                      detail: detailOf({ ...one, givenAt: one.grantedAt }),
                    })
                  }
                >
                  {tc('cancel')}
                </Button>
              ) : (
                '—'
              ),
          },
        ]
      : []),
  ];

  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{tc('title')}</h2>
        <div className="flex flex-wrap gap-2">
          {gives.map((kind) => (
            <Button key={kind} variant="secondary" onClick={() => setGiving(kind)}>
              {tc(`give.${kind}`)}
            </Button>
          ))}
        </div>
      </div>
      {read.state === 'loading' ? (
        <SkeletonRows label={tc('loading')} rows={2} />
      ) : read.state === 'failed' ? (
        <Banner tone="critical">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>{tc('failed')}</span>
            <Button variant="secondary" onClick={() => void retry()}>
              {tl('retry')}
            </Button>
          </div>
        </Banner>
      ) : (
        <div className="flex flex-col gap-3">
          <SuperTable
            caption={tc('title')}
            rows={read.body.items.slice(0, SHOWN)}
            rowId={(one) => one.id}
            rowName={(one) => one.promotionName}
            columns={columns}
            empty={<EmptyState size="compact" icon="tag" title={tc('empty')} />}
          />
          {read.body.items.length <= SHOWN ? null : (
            <div>
              <LinkButton variant="secondary" href={customerCouponsHref(accountId)}>
                {tc('all')}
              </LinkButton>
            </div>
          )}
        </div>
      )}
      {giving === null ? null : (
        <GiveCouponDialog
          kinds={[giving]}
          customer={{ accountId, name }}
          csrfToken={csrfToken}
          onClose={() => setGiving(null)}
          onDone={() => {
            setGiving(null);
            changed();
          }}
        />
      )}
      {cancelling === null ? null : (
        <CancelCouponDialog
          coupon={cancelling}
          csrfToken={csrfToken}
          onClose={(stale) => {
            setCancelling(null);
            if (stale) void retry();
          }}
          onDone={() => {
            toast.success(t('cancel.done', { name: cancelling.name }));
            setCancelling(null);
            changed();
          }}
        />
      )}
    </Card>
  );
}
