'use client';

import {
  BackLink,
  Badge,
  Banner,
  Button,
  Card,
  DataList,
  PageHeader,
  toast,
  type DataListRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useRef, useState } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstantInZone } from '../shared/format.ts';
import { shortId } from '../shared/short-id.ts';
import { formatMinor } from '../wallet/money.ts';
import { CloseDialog } from './close-dialog.tsx';
import { StatusBadge } from './status-badge.tsx';
import type { CheckMoney, DifferenceDetail, DifferenceSide } from './types.ts';
import { useDifferenceText } from './use-difference-text.ts';

/**
 * One difference: the two records side by side, what it is about, the payout holds it placed and,
 * once closed, who closed it and why. Nothing is corrected here: Close only says that the cause is
 * known. The page server reads it; after a close it is read again from the relay.
 */
export function DifferenceDetailView({
  initial,
  zone,
  canOpenOrders,
  canOpenPayouts,
  canOpenSellers,
  accountId,
  csrfToken,
}: {
  readonly initial: DifferenceDetail;
  readonly zone: string;
  readonly canOpenOrders: boolean;
  readonly canOpenPayouts: boolean;
  readonly canOpenSellers: boolean;
  readonly accountId: string;
  readonly csrfToken: string;
}) {
  const t = useTranslations('money-checks');
  const text = useDifferenceText();
  const locale = useLocale();
  const [detail, setDetail] = useState(initial);
  const [closing, setClosing] = useState(false);
  const [stale, setStale] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  const when = (iso: string) => shortInstantInZone(iso, locale, zone, true);
  const money = (value: CheckMoney) => formatMinor(value.amountMinor, value.currency, locale);
  const link = (href: string, label: string) => (
    <a className="font-medium text-link underline" href={href}>
      <bdi>{label}</bdi>
    </a>
  );
  const store = (seller: { readonly sellerId: string; readonly storeName: string | null }) => {
    const name = seller.storeName?.trim() || t('unnamed', { id: shortId(seller.sellerId) });
    return canOpenSellers ? (
      link(`/sellers/${encodeURIComponent(seller.sellerId)}`, name)
    ) : (
      <bdi>{name}</bdi>
    );
  };

  async function refresh(): Promise<boolean> {
    const result = await callApi<DifferenceDetail>(
      'GET',
      `commission-payouts/admin/money-checks/differences/${encodeURIComponent(detail.differenceId)}`,
    );
    if (result.ok) {
      setDetail(result.body);
      setStale(false);
      return true;
    }
    if (result.failure.status === 401) window.location.assign('/session-ended');
    return false;
  }

  const [oursName, otherName] = text.sides(detail);
  const side = (value: DifferenceSide | null) =>
    value === null ? (
      <span className="text-fg-muted">{t('detail.not-there')}</span>
    ) : (
      <span className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium tabular-nums">{money(value)}</span>
        {value.state === null ? null : (
          <span className="text-sm text-fg-muted">
            {t('detail.state', { state: text.state(value.state) })}
          </span>
        )}
      </span>
    );

  const subject =
    detail.subjectType === 'payout' && canOpenPayouts
      ? link(`/payouts/${encodeURIComponent(detail.subjectRef)}`, text.subject(detail))
      : text.subject(detail);
  const about: DataListRow[] = [
    { label: t('detail.check'), value: text.check(detail.check) },
    { label: t('detail.about'), value: <span title={detail.subjectRef}>{subject}</span> },
    ...(detail.orderId === null
      ? []
      : [
          {
            label: t('detail.order'),
            value: canOpenOrders
              ? link(`/orders/${encodeURIComponent(detail.orderId)}`, shortId(detail.orderId))
              : shortId(detail.orderId),
          },
        ]),
    ...(detail.providerRef === null
      ? []
      : [
          {
            label: t('detail.stripe-object'),
            value: <span className="[overflow-wrap:anywhere]">{detail.providerRef}</span>,
          },
        ]),
    ...(detail.seller === null ? [] : [{ label: t('detail.seller'), value: store(detail.seller) }]),
    { label: t('detail.found'), value: when(detail.foundAt) },
    { label: t('detail.last-found'), value: when(detail.lastFoundAt) },
    ...(detail.clearedAt === null
      ? []
      : [{ label: t('detail.cleared'), value: when(detail.clearedAt) }]),
  ];

  return (
    <div className="flex flex-col gap-4">
      <BackLink href="/money-checks" label={t('title')} />
      <PageHeader
        title={text.kind(detail.kind)}
        headingRef={headingRef}
        badges={<StatusBadge status={detail.status} />}
        actions={
          detail.actions.includes('close') ? (
            <Button onClick={() => setClosing(true)}>{t('detail.close')}</Button>
          ) : undefined
        }
      />
      {stale ? <Banner tone="attention">{t('close.done-stale')}</Banner> : null}
      <Card title={t('detail.records')}>
        <DataList
          missing="-"
          rows={[
            { label: oursName, value: side(detail.ours) },
            { label: otherName, value: side(detail.other) },
            {
              label: t('detail.amount'),
              value:
                detail.amount === null ? (
                  <span className="text-fg-muted">{t('no-amount')}</span>
                ) : (
                  money(detail.amount)
                ),
            },
          ]}
        />
      </Card>
      <Card title={t('detail.summary')}>
        <DataList missing="-" rows={about} />
      </Card>
      {detail.holds.length === 0 ? null : (
        <Card title={t('detail.holds')}>
          <p className="text-sm text-fg-muted">{t('detail.holds-note')}</p>
          <ul className="flex flex-col gap-2">
            {detail.holds.map((hold) => (
              <li key={hold.holdId} className="flex flex-wrap items-center justify-between gap-2">
                {store(hold)}
                {hold.releasedAt === null ? (
                  <Badge tone="attention">{t('detail.held')}</Badge>
                ) : (
                  <span className="text-sm text-fg-muted">
                    {t('detail.released', { when: when(hold.releasedAt) })}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {detail.closedAt === null ? null : (
        <Card title={t('detail.closed')}>
          <DataList
            missing="-"
            rows={[
              {
                label: t('detail.reason'),
                value: detail.closeReason === null ? null : text.reason(detail.closeReason),
              },
              {
                label: t('detail.closed-by'),
                value:
                  detail.closedBy === null ? null : detail.closedBy === accountId ? (
                    t('you')
                  ) : (
                    <bdi title={detail.closedBy}>
                      {detail.closedByName ?? t('another-admin', { id: shortId(detail.closedBy) })}
                    </bdi>
                  ),
              },
              { label: t('detail.closed-at'), value: when(detail.closedAt) },
            ]}
          />
        </Card>
      )}
      <CloseDialog
        difference={closing ? detail : null}
        csrfToken={csrfToken}
        onClose={() => setClosing(false)}
        onClosed={() => {
          setClosing(false);
          // Closed either way; a page that could not reload says so.
          void refresh().then((ok) => {
            if (ok) {
              toast.success(t('close.done'));
              // The Close button is gone; the toast takes no focus, so the page heading does.
              headingRef.current?.focus();
            } else setStale(true);
          });
        }}
        onStale={() => void refresh()}
      />
    </div>
  );
}
