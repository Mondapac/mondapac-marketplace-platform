'use client';

import {
  BackLink,
  Banner,
  Button,
  Card,
  DataList,
  ListThumb,
  PageHeader,
  toast,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { callApi } from '../api/client.ts';
import { useOwnProductNames } from '../discounts/own-products.ts';
import { CampaignBadges, orderLimitOf, useCampaignWords } from './campaign-terms.tsx';
import { OptInDialog } from './opt-in-dialog.tsx';
import { PayoutSampleCard } from './payout-sample.tsx';
import {
  CAMPAIGNS_HREF,
  CAMPAIGNS_PATH,
  campaignOf,
  type SellerCampaign,
  type SellerCampaigns,
} from './types.ts';

/** How many products the page names; the count of all of them is in the terms. */
const SHOWN_PRODUCTS = 25;

/**
 * One campaign Mondapac shares with sellers (marketing plan PR 0.7): its terms, what the store
 * would receive from a sale, and Join. Leaving is possible only before it starts.
 */
export function CampaignPage({
  initial,
  marketId,
  canReadProducts,
  canReadPrices,
  csrfToken,
  timeZone,
}: {
  readonly initial: SellerCampaign;
  readonly marketId: string;
  readonly canReadProducts: boolean;
  readonly canReadPrices: boolean;
  readonly csrfToken: string;
  /** The seller's own zone, or null when none was chosen (ADR-0005). */
  readonly timeZone: string | null;
}) {
  const t = useTranslations('campaigns');
  const td = useTranslations('campaigns.detail');
  const [campaign, setCampaign] = useState(initial);
  const [open, setOpen] = useState(false);
  /** `closed`: it is no longer open to the store; `stale`: it could not be read again. */
  const [state, setState] = useState<'current' | 'stale' | 'closed'>('current');
  const words = useCampaignWords(campaign, timeZone);
  const { eligible, optedIn, started } = campaign;
  const shown = eligible.productIds.slice(0, SHOWN_PRODUCTS);
  const names = useOwnProductNames(shown, marketId, canReadProducts);
  const limit = orderLimitOf(campaign);
  const rest = (eligible.count ?? 0) - shown.length;

  async function refresh() {
    const result = await callApi<SellerCampaigns>('GET', CAMPAIGNS_PATH);
    if (!result.ok) {
      if (result.failure.status === 401) window.location.assign('/session-ended');
      setState('stale');
      return;
    }
    const found = campaignOf(result.body, campaign.id);
    setState(found === null ? 'closed' : 'current');
    if (found !== null) setCampaign(found);
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink href={CAMPAIGNS_HREF} label={t('title')} />
      <PageHeader
        title={campaign.name}
        badges={<CampaignBadges campaign={campaign} />}
        actions={
          state !== 'current' ? null : !optedIn ? (
            <Button onClick={() => setOpen(true)}>{td('join')}</Button>
          ) : started ? null : (
            <Button variant="secondary" onClick={() => setOpen(true)}>
              {td('leave')}
            </Button>
          )
        }
      />
      {state === 'current' ? null : (
        <Banner tone="attention">{td(state === 'closed' ? 'closed' : 'stale')}</Banner>
      )}
      {campaign.testMode ? <Banner tone="attention">{td('test')}</Banner> : null}
      {optedIn ? (
        <Banner tone="success">
          {started ? td('joined-running') : td('joined-upcoming', { start: words.starts })}
        </Banner>
      ) : campaign.leftAt === null ? null : (
        <Banner tone="attention">{td('left', { date: words.instant(campaign.leftAt) })}</Banner>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title={td('terms')}>
          <p className="font-medium">{words.discount}</p>
          <DataList
            missing=""
            rows={[
              { label: t('terms.you-pay'), value: words.youPay },
              { label: t('terms.mondapac-pays'), value: words.mondapacPays },
              { label: t('terms.label-products'), value: words.products },
              ...(limit === null
                ? []
                : [{ label: t('terms.order-limit'), value: words.money(limit) }]),
              {
                label: t('terms.combines'),
                value: t(campaign.combinable ? 'terms.combines-yes' : 'terms.combines-no'),
              },
              { label: t('terms.starts'), value: words.starts },
              { label: t('terms.ends'), value: words.ends },
              ...(words.hours === null ? [] : [{ label: t('terms.hours'), value: words.hours }]),
              ...(campaign.optedInAt === null
                ? []
                : [{ label: t('terms.joined'), value: words.instant(campaign.optedInAt) }]),
            ]}
          />
          <ul className="list-disc space-y-1 ps-5 text-sm text-fg-muted">
            <li>{td('note-limit')}</li>
            <li>{td('note-own-sale')}</li>
            <li>{td('note-budget')}</li>
            <li>{td('note-where')}</li>
          </ul>
        </Card>
        <PayoutSampleCard
          campaign={campaign}
          timeZone={timeZone}
          marketId={marketId}
          canPickProduct={canReadProducts && canReadPrices}
        />
      </div>
      {eligible.scope === 'LISTED' && eligible.count === 0 ? (
        <Card title={td('products')}>
          <p>{td('no-products')}</p>
        </Card>
      ) : null}
      {shown.length === 0 || !canReadProducts ? null : (
        <Card title={td('products')}>
          <ul className="m-0 grid list-none gap-3 p-0 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((productId) => {
              const product = names.known.get(productId);
              return (
                <li key={productId} className="flex min-w-0 items-center gap-3">
                  <ListThumb src={product?.image ?? null} />
                  <span className="min-w-0 wrap-anywhere">
                    {product?.label ??
                      td(
                        names.missing.has(productId)
                          ? 'product-gone'
                          : names.failed
                            ? 'product-unknown'
                            : 'product-loading',
                      )}
                  </span>
                </li>
              );
            })}
          </ul>
          {rest > 0 ? (
            <p className="text-sm text-fg-muted">{td('more-products', { count: rest })}</p>
          ) : null}
        </Card>
      )}
      {open ? (
        <OptInDialog
          campaign={campaign}
          timeZone={timeZone}
          csrfToken={csrfToken}
          onClose={() => setOpen(false)}
          onStale={() => void refresh()}
          onDone={() => {
            setOpen(false);
            toast.success(td(optedIn ? 'done-left' : 'done-joined', { name: campaign.name }));
            void refresh();
          }}
        />
      ) : null}
    </div>
  );
}
