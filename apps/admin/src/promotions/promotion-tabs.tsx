'use client';

import {
  Badge,
  Button,
  Card,
  DataList,
  EmptyState,
  LoadError,
  SkeletonRows,
  SuperTable,
  type BadgeTone,
  type SuperColumn,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useState } from 'react';
import { callApi } from '../api/client.ts';
import { useSellerNames } from '../customers/seller-names.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { formatMinor } from '../wallet/money.ts';
import { GenerateCodesDialog } from './generate-codes.tsx';
import { promotionPath, type PromotionDetail } from './types.ts';
import { usePages } from './use-pages.ts';

/** One read of a tab: loading, failed (with a retry) or its body. */
function useBody<Body>(path: string, version: number) {
  const [body, setBody] = useState<Body | 'loading' | 'failed'>('loading');
  const load = useCallback(async () => {
    setBody('loading');
    const result = await callApi<Body>('GET', path);
    if (result.ok) setBody(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else setBody('failed');
  }, [path]);
  useEffect(() => {
    void load();
  }, [load, version]);
  return { body, retry: () => void load() };
}

interface CodeSummary {
  readonly total: number;
  readonly used: number;
  /** Over all the codes, which may each be good for several orders. */
  readonly uses: number;
  readonly maxUses: number;
  readonly maxPerPromotion: number;
  readonly maxPerBatch: number;
}

/**
 * Unique codes: how many were made, used and left. The codes themselves are shown only once,
 * when they are made (`GenerateCodesDialog`).
 */
export function PromotionCodes({
  promotion,
  version,
  closed,
  csrfToken,
  onMade,
}: {
  readonly promotion: Pick<PromotionDetail, 'id' | 'maxTotalUses' | 'maxUsesPerCustomer'>;
  readonly version: number;
  /** The promotion has ended or was rejected: more codes would be of no use. */
  readonly closed: boolean;
  readonly csrfToken: string;
  readonly onMade: () => void;
}) {
  const t = useTranslations('promotions');
  const tc = useTranslations('promotions.codes');
  const locale = useLocale();
  const { body, retry } = useBody<CodeSummary>(
    `${promotionPath(promotion.id)}/batch-codes`,
    version,
  );
  const [asking, setAsking] = useState(false);
  if (body === 'loading') return <SkeletonRows label={tc('loading')} rows={3} />;
  if (body === 'failed') {
    return <LoadError message={tc('failed')} retryLabel={t('retry')} onRetry={retry} />;
  }
  const number = (value: number) => numberFormat(locale, {}).format(value);
  const most = Math.min(body.maxPerBatch, Math.max(0, body.maxPerPromotion - body.total));
  return (
    <Card title={tc('title')}>
      {body.total === 0 && !closed ? <p className="text-fg-muted">{tc('none')}</p> : null}
      <DataList
        missing=""
        rows={[
          { label: tc('made'), value: number(body.total) },
          { label: tc('used'), value: number(body.used) },
          { label: tc('left'), value: number(Math.max(0, body.maxUses - body.uses)) },
          { label: tc('most'), value: number(body.maxPerPromotion) },
        ]}
      />
      {closed || body.maxPerBatch === 0 ? null : most === 0 ? (
        <p className="text-sm text-fg-muted">{tc('full')}</p>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setAsking(true)}>
            {tc(body.total === 0 ? 'generate' : 'generate-more')}
          </Button>
        </div>
      )}
      {asking ? (
        <GenerateCodesDialog
          promotion={promotion}
          most={most}
          madeUses={body.maxUses}
          csrfToken={csrfToken}
          onClose={() => setAsking(false)}
          onMade={() => {
            setAsking(false);
            onMade();
          }}
        />
      ) : null}
    </Card>
  );
}

interface CampaignMember {
  readonly sellerId: string;
  readonly optedInAt: string;
  readonly withdrawnAt: string | null;
}

/** The sellers of a shared campaign: who joined, when, and who left. */
export function PromotionSellers({
  id,
  version,
  zone,
  csrfToken,
  canOpenSellers,
}: {
  readonly id: string;
  readonly version: number;
  readonly zone: string;
  readonly csrfToken: string;
  /** Holds the sellers list: names and links; without it a seller shows as a short id. */
  readonly canOpenSellers: boolean;
}) {
  const t = useTranslations('promotions');
  const ts = useTranslations('promotions.sellers');
  const locale = useLocale();
  const { names, resolve } = useSellerNames();
  const { body, retry } = useBody<{
    readonly liveCount: number;
    readonly members: readonly CampaignMember[];
  }>(`${promotionPath(id)}/sellers`, version);

  useEffect(() => {
    if (typeof body === 'string' || !canOpenSellers) return;
    void resolve(
      body.members.map((member) => member.sellerId),
      csrfToken,
    );
  }, [body, canOpenSellers, resolve, csrfToken]);

  if (body === 'loading') return <SkeletonRows label={ts('loading')} rows={4} />;
  if (body === 'failed') {
    return <LoadError message={ts('failed')} retryLabel={t('retry')} onRetry={retry} />;
  }
  const nameOf = (member: CampaignMember) =>
    names.get(member.sellerId) ?? t('store-unknown', { id: member.sellerId.slice(0, 8) });
  const columns: readonly SuperColumn<CampaignMember>[] = [
    {
      id: 'seller',
      header: ts('col.seller'),
      primary: true,
      cell: (member) =>
        canOpenSellers ? (
          <a
            href={`/sellers/${encodeURIComponent(member.sellerId)}`}
            className="font-semibold wrap-anywhere text-link underline-offset-2 hover:underline"
          >
            {nameOf(member)}
          </a>
        ) : (
          nameOf(member)
        ),
    },
    {
      id: 'state',
      header: ts('col.state'),
      corner: true,
      cell: (member) => (
        <Badge tone={member.withdrawnAt === null ? 'success' : 'neutral'}>
          {ts(member.withdrawnAt === null ? 'joined' : 'left')}
        </Badge>
      ),
    },
    {
      id: 'joined',
      header: ts('col.joined'),
      cell: (member) => shortInstantInZone(member.optedInAt, locale, zone, true),
    },
    {
      id: 'left',
      header: ts('col.left'),
      cell: (member) =>
        member.withdrawnAt === null
          ? '—'
          : shortInstantInZone(member.withdrawnAt, locale, zone, true),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm text-fg-muted">{ts('count', { count: body.liveCount })}</p>
      <SuperTable
        caption={ts('title')}
        rows={body.members}
        rowId={(member) => `${member.sellerId}-${member.optedInAt}`}
        rowName={nameOf}
        columns={columns}
        empty={<EmptyState icon="store" title={ts('empty')} />}
      />
    </div>
  );
}

interface Credit {
  readonly id: string;
  readonly kind: 'CASHBACK' | 'REFERRER_REWARD' | 'REFEREE_REWARD';
  readonly recipientAccountId: string;
  readonly orderId: string | null;
  readonly amountMinor: string;
  readonly currency: string;
  readonly status: 'PENDING' | 'GRANTED' | 'RECORDED' | 'FAILED';
  readonly failureCode: string | null;
  readonly createdAt: string;
  readonly settledAt: string | null;
}
const CREDIT_TONE: Readonly<Record<Credit['status'], BadgeTone>> = {
  PENDING: 'info',
  GRANTED: 'success',
  RECORDED: 'neutral',
  FAILED: 'critical',
};

/** The store credit a referral or cashback promotion owes or has paid, newest first. */
export function PromotionCredits({
  id,
  version,
  zone,
  canOpenCustomers,
  canOpenOrders,
}: {
  readonly id: string;
  readonly version: number;
  readonly zone: string;
  readonly canOpenCustomers: boolean;
  readonly canOpenOrders: boolean;
}) {
  const t = useTranslations('promotions');
  const tc = useTranslations('promotions.credits');
  const locale = useLocale();
  const pages = usePages<Credit>(
    `${promotionPath(id)}/credits?limit=25`,
    'cursor',
    'nextCursor',
    version,
  );
  if (pages.state === 'loading') return <SkeletonRows label={tc('loading')} rows={4} />;
  if (pages.state === 'failed') {
    return <LoadError message={tc('failed')} retryLabel={t('retry')} onRetry={pages.retry} />;
  }
  const customer = (credit: Credit) =>
    tc('customer', { id: credit.recipientAccountId.slice(0, 8) });
  const link = (href: string, text: string) => (
    <a href={href} className="text-link underline-offset-2 hover:underline">
      {text}
    </a>
  );
  const columns: readonly SuperColumn<Credit>[] = [
    {
      id: 'customer',
      header: tc('col.customer'),
      primary: true,
      cell: (credit) =>
        canOpenCustomers
          ? link(`/customers/${encodeURIComponent(credit.recipientAccountId)}`, customer(credit))
          : customer(credit),
    },
    { id: 'kind', header: tc('col.kind'), cell: (credit) => tc(`kind.${credit.kind}`) },
    {
      id: 'amount',
      header: tc('col.amount'),
      numeric: true,
      cell: (credit) => formatMinor(credit.amountMinor, credit.currency, locale),
    },
    {
      id: 'status',
      header: tc('col.status'),
      corner: true,
      cell: (credit) => (
        <span className="flex flex-col items-start gap-1">
          <Badge tone={CREDIT_TONE[credit.status]}>{tc(`status.${credit.status}`)}</Badge>
          {credit.failureCode === null ? null : (
            <span className="text-sm text-fg-muted">
              {tc(
                tc.has(`failure.${credit.failureCode.replaceAll('.', '-')}`)
                  ? `failure.${credit.failureCode.replaceAll('.', '-')}`
                  : 'failure.other',
              )}
            </span>
          )}
        </span>
      ),
    },
    {
      id: 'order',
      header: tc('col.order'),
      cell: ({ orderId }) =>
        orderId === null
          ? '—'
          : canOpenOrders
            ? link(
                `/orders/${encodeURIComponent(orderId)}`,
                tc('order', { id: orderId.slice(0, 8) }),
              )
            : tc('order', { id: orderId.slice(0, 8) }),
    },
    {
      id: 'created',
      header: tc('col.created'),
      cell: (credit) => shortInstantInZone(credit.createdAt, locale, zone, true),
    },
  ];
  return (
    <div className="flex flex-col gap-3">
      <SuperTable
        caption={tc('title')}
        rows={pages.items}
        rowId={(credit) => credit.id}
        rowName={customer}
        columns={columns}
        empty={<EmptyState icon="wallet" title={tc('empty')} />}
      />
      {pages.more ? (
        <div>
          <Button variant="secondary" loading={pages.loadingMore} onClick={pages.loadMore}>
            {tc('older')}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
