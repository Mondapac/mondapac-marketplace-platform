'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  DataList,
  LinkButton,
  toast,
  type DataListRow,
  PageHeader,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { OrderName } from '../sales/order-name.tsx';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { BucketBadge } from './bucket-badge.tsx';
import type { DisputeCaseWork } from './case-types.ts';
import { DecisionDialog, type DecisionTarget } from './decision-dialog.tsx';
import { EvidenceCard } from './evidence-card.tsx';
import { EvidenceDueText } from './evidence-due.tsx';
import { MoneyStateBadge } from './money-state-badge.tsx';
import { OwnerNotesCard } from './owner-notes-card.tsx';
import { useReasonText } from './use-reason-text.ts';
import {
  REASON_CODES,
  STRIPE_DASHBOARD_DISPUTES,
  type DisputeDetail,
  type DisputeMoney,
  type DisputeSellerOrder,
} from './types.ts';

const TIMELINE_KINDS = [
  'opened',
  'funds-withdrawn',
  'funds-reinstated',
  'closed',
  'decided',
  'decision-reversed',
];

/**
 * One dispute case: the summary, what the evidence needs, a part for each seller order (where a
 * decision is recorded), the owner and the notes, and the timeline. The case is read by the page server; a saved decision reads it again from the
 * relay, and nothing on screen is guessed.
 */
export function DisputeDetailView({
  initial,
  initialWork,
  zone,
  canDecide,
  canOpenOrders,
  canOpenSellers,
  accountId,
  csrfToken,
}: {
  readonly initial: DisputeDetail;
  /** The case's evidence checklist, owner and notes; null when they could not be read. */
  readonly initialWork: DisputeCaseWork | null;
  readonly zone: string;
  /** The session holds commission-payouts.dispute.attribute (the API decides again). */
  readonly canDecide: boolean;
  /** The session holds ordering.order.view: the order is a link. */
  readonly canOpenOrders: boolean;
  /** The session holds sellers.seller.view: the stores are links. */
  readonly canOpenSellers: boolean;
  readonly accountId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('disputes');
  const reasonText = useReasonText();
  const locale = useLocale();
  const [detail, setDetail] = useState(initial);
  const [work, setWork] = useState(initialWork);
  const [target, setTarget] = useState<DecisionTarget | null>(null);
  const [notice, setNotice] = useState<'stale' | null>(null);
  const [now] = useState(() => Date.now());
  const noticeRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (notice !== null) noticeRef.current?.focus();
  }, [notice]);

  const money = (value: DisputeMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const when = (iso: string) => shortInstantInZone(iso, locale, zone);
  const who = (id: string, name: string | null) =>
    id === accountId ? t('you') : (name ?? t('another-admin', { id: shortId(id) }));
  const reasonLabel = (code: string) =>
    (REASON_CODES as readonly string[]).includes(code) ? t(`decision.reason.${code}`) : code;
  const storeOf = (order: { storeName: string | null; sellerId: string }) =>
    order.storeName ?? t('unnamed', { id: shortId(order.sellerId) });

  async function refresh(): Promise<boolean> {
    const result = await callApi<DisputeDetail>(
      'GET',
      `commission-payouts/admin/disputes/${encodeURIComponent(detail.disputeId)}`,
    );
    if (result.ok) {
      setDetail(result.body);
      return true;
    }
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return false;
  }

  // The owner, a note, an answer or a reminder was saved: the cards show it.
  async function refreshWork(): Promise<void> {
    const result = await callApi<DisputeCaseWork>(
      'GET',
      `commission-payouts/admin/disputes/${encodeURIComponent(detail.disputeId)}/work`,
    );
    if (result.ok) setWork(result.body);
    else if (result.failure.status === 401) window.location.assign('/session-ended');
    else toast.error(t('work-stale'));
  }

  const summary: DataListRow[] = [
    { label: t('summary.amount'), value: money(detail.amount) },
    {
      label: t('summary.money'),
      value: detail.moneyState === 'none' ? null : <MoneyStateBadge state={detail.moneyState} />,
    },
    {
      label: t('summary.evidence'),
      value: (
        <EvidenceDueText iso={detail.closed ? null : detail.evidenceDueBy} zone={zone} now={now} />
      ),
    },
    { label: t('summary.reason'), value: reasonText(detail.reason) },
    {
      label: t('summary.order'),
      value: (
        <OrderName
          id={detail.orderId}
          reference={detail.orderReference}
          fallback={shortId(detail.orderId)}
          href={canOpenOrders ? `/orders/${encodeURIComponent(detail.orderId)}` : undefined}
        />
      ),
    },
    { label: t('summary.opened'), value: when(detail.openedAt) },
    {
      label: t('summary.stripe'),
      value: (
        <a
          className="font-medium text-link underline"
          href={`${STRIPE_DASHBOARD_DISPUTES}${encodeURIComponent(detail.providerDisputeId)}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('stripe.open')}
          <span className="sr-only"> {t('stripe.new-tab')}</span>
        </a>
      ),
    },
  ];

  function decidedRows(order: DisputeSellerOrder): DataListRow[] {
    const decided = order.decided;
    if (decided === null) return [];
    const rows: DataListRow[] = [
      {
        label: t('part.decided-by'),
        value: <bdi title={decided.decidedBy}>{who(decided.decidedBy, decided.decidedByName)}</bdi>,
      },
      { label: t('part.decided-at'), value: when(decided.decidedAt) },
      {
        label: t('part.option'),
        value: decided.bearer === 'seller' ? t('part.option-seller') : t('part.option-platform'),
      },
      { label: t('part.reason'), value: reasonLabel(decided.reasonCode) },
      {
        label: t('part.amount'),
        value: decided.amount === null ? t('part.amount-none') : money(decided.amount),
      },
    ];
    const { reversal } = decided;
    if (reversal !== null) {
      rows.push(
        {
          label: t('part.returned'),
          value: t.rich('part.returned-value', {
            who: (name) => <bdi title={reversal.decidedBy}>{name}</bdi>,
            name: who(reversal.decidedBy, reversal.decidedByName),
            when: when(reversal.decidedAt),
          }),
        },
        { label: t('part.returned-reason'), value: reasonLabel(reversal.reasonCode) },
      );
    }
    return rows;
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/disputes" label={t('title')} />
      <PageHeader
        title={t.rich('detail.title', {
          id: detail.orderReference ?? shortId(detail.orderId),
          ref: (text) => (
            <bdi className="whitespace-nowrap" title={detail.orderId}>
              {text}
            </bdi>
          ),
        })}
        headingRef={headingRef}
        badges={<BucketBadge bucket={detail.bucket} />}
        actions={
          work?.canOpenEvidence === true ? (
            <LinkButton
              href={`/disputes/${encodeURIComponent(detail.disputeId)}/evidence`}
              variant={detail.bucket === 'needs-response' ? 'primary' : 'secondary'}
            >
              {t('pack.open')}
            </LinkButton>
          ) : undefined
        }
      />
      {detail.needsReview ? (
        <Banner tone="attention">
          <p className="flex flex-wrap items-center gap-2">
            <Badge tone="attention">{t('review.badge')}</Badge>
            <span>{t('review.body')}</span>
          </p>
        </Banner>
      ) : null}
      {notice === null ? null : (
        <div ref={noticeRef} tabIndex={-1}>
          <Banner tone="attention">{t('decision.saved-stale')}</Banner>
        </div>
      )}
      <Card title={t('summary.title')}>
        <DataList missing="-" rows={summary} />
      </Card>
      {work === null ? (
        <Card title={t('evidence-list.title')}>
          <p className="text-fg-muted">{t('work-not-loaded')}</p>
        </Card>
      ) : (
        <EvidenceCard
          work={work}
          closed={detail.closed}
          zone={zone}
          csrfToken={csrfToken}
          onChanged={() => void refreshWork()}
        />
      )}
      <Card title={t('part.title')}>
        <p className="text-sm text-fg-muted">{t('footnote')}</p>
        <ul className="flex flex-col gap-4">
          {detail.sellerOrders.map((order) => {
            const canAct =
              canDecide && (order.decision === 'allowed' || order.decision === 'reversal-allowed');
            return (
              <li
                key={order.sellerOrderId}
                className="flex flex-col gap-3 rounded-md border border-line p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words font-semibold text-fg">
                      {canOpenSellers ? (
                        <a
                          className="text-link underline"
                          href={`/sellers/${encodeURIComponent(order.sellerId)}`}
                        >
                          <bdi>{storeOf(order)}</bdi>
                        </a>
                      ) : (
                        <bdi>{storeOf(order)}</bdi>
                      )}
                    </h3>
                    <p className="text-sm text-fg-muted">
                      <OrderName
                        id={order.sellerOrderId}
                        reference={order.reference}
                        fallback={t('part.order', { id: shortId(order.sellerOrderId) })}
                      />
                    </p>
                  </div>
                  <Badge tone={order.holdActive ? 'attention' : 'neutral'}>
                    {t(order.holdActive ? 'part.held' : 'part.not-held')}
                  </Badge>
                </div>
                <DataList
                  missing="-"
                  rows={[
                    { label: t('part.share'), value: money(order.sellerShare) },
                    { label: t('part.cap'), value: money(order.recoverableCap) },
                    ...decidedRows(order),
                  ]}
                />
                {canAct ? (
                  <div>
                    <Button
                      variant={order.decision === 'allowed' ? 'primary' : 'secondary'}
                      onClick={() => {
                        setNotice(null);
                        setTarget({
                          disputeId: detail.disputeId,
                          sellerOrder: order,
                          mode: order.decision === 'allowed' ? 'decide' : 'reverse',
                        });
                      }}
                    >
                      {t(order.decision === 'allowed' ? 'part.decide' : 'part.return')}
                    </Button>
                  </div>
                ) : order.decided === null ? (
                  <p className="text-sm text-fg-muted">{t('part.not-yet')}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      </Card>
      {work === null ? null : (
        <OwnerNotesCard
          work={work}
          zone={zone}
          csrfToken={csrfToken}
          onChanged={() => void refreshWork()}
        />
      )}
      <Card title={t('timeline.title')}>
        <ol className="flex flex-col gap-3">
          {detail.timeline.map((entry, index) => {
            const order = detail.sellerOrders.find((o) => o.sellerOrderId === entry.sellerOrderId);
            const kind = TIMELINE_KINDS.includes(entry.kind) ? entry.kind : 'unknown';
            return (
              <li
                key={`${entry.kind}-${entry.at}-${index}`}
                className="flex flex-col gap-0.5 sm:flex-row sm:gap-4"
              >
                <time dateTime={entry.at} className="text-sm text-fg-muted sm:w-40 sm:shrink-0">
                  {when(entry.at)}
                </time>
                <span className="text-fg">
                  {t(`timeline.kind.${kind}` as 'timeline.kind.opened')}
                  {order === undefined ? '' : ` · ${storeOf(order)}`}
                </span>
              </li>
            );
          })}
        </ol>
      </Card>
      <DecisionDialog
        target={target}
        csrfToken={csrfToken}
        onClose={() => setTarget(null)}
        onSaved={() => {
          setTarget(null);
          // The decision is saved either way; a page that could not reload keeps its banner.
          void refresh().then((ok) => {
            if (ok) {
              toast.success(t('decision.saved'));
              // The decision buttons are gone; the toast takes no focus, so the page heading does.
              headingRef.current?.focus();
            } else setNotice('stale');
          });
        }}
        onStale={() => void refresh()}
      />
    </div>
  );
}
