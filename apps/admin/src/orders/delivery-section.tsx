'use client';

import { Badge, DataList, type BadgeTone, type DataListRow } from '@mondapac/ui';
import { formatMoney as formatSignedMoney } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { formatMoney } from '../pricing/format.ts';
import { known } from '../sellers/format.ts';
import { formatInstantInZone } from '../shared/format.ts';
import { numberFormat } from '../shared/intl.ts';
import { useInstant, useShortInstant } from '../shared/panel-zone.tsx';
import {
  courierSteps,
  deliveryKindOf,
  FLEETS,
  hasProblem,
  isOpenedByHash,
  partAnchor,
  progressOf,
  safeTrackingUrl,
  type CourierProgress,
  type CourierStep,
} from './delivery-view.ts';
import type {
  OrderDelivery,
  PartCourierCharges,
  PartDelivery,
  PartFleetCost,
  SellerPart,
} from './types.ts';
import { useCourierStatus } from '../shared/code-words.ts';

const TONE: Readonly<Record<CourierProgress, BadgeTone>> = {
  booked: 'info',
  'picked-up': 'info',
  delivered: 'success',
  exception: 'critical',
  cancelled: 'critical',
};

/**
 * The delivery of one seller part, inside its card: the courier's steps, the courier card and the
 * fleet cost (design "Shipments and Orders", section 4). Collapsed to one status line unless the
 * part has a delivery problem or the page was opened at `#part-N`; a pickup, a cancelled part and
 * a part nobody paid have no courier, so nothing is shown. Read only: the actions come with the
 * delivery actions phase.
 */
export function DeliverySection({
  part,
  index,
  paid,
  delivery,
}: {
  readonly part: SellerPart;
  /** The part's position in the order, counted from 1: the `#part-N` of its link. */
  readonly index: number;
  /** The order was paid. */
  readonly paid: boolean;
  /** Null when the delivery route failed to load. */
  readonly delivery: OrderDelivery | null;
}) {
  const t = useTranslations('orders.delivery');
  const locale = useLocale();
  const shortInstant = useShortInstant();
  const available = delivery !== null && delivery.available;
  const detail = delivery?.parts.find((each) => each.sellerOrderId === part.sellerOrderId) ?? null;
  const kind = deliveryKindOf(part, paid, available, detail);
  const problem = hasProblem(part, detail);
  const [open, setOpen] = useState(problem);

  useEffect(() => {
    const sync = () => {
      if (isOpenedByHash(window.location.hash, index)) setOpen(true);
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, [index]);

  if (kind === 'none') return null;

  const progress = detail === null ? null : progressOf(detail);
  const status =
    progress !== null
      ? { tone: TONE[progress], text: t(`progress.${progress}`) }
      : kind === 'unavailable'
        ? { tone: 'neutral' as const, text: t('status.unavailable') }
        : problem
          ? { tone: 'attention' as const, text: t('status.needs-courier') }
          : { tone: 'neutral' as const, text: t('status.no-courier') };
  const late = isLate(part, detail);
  const line =
    detail === null
      ? kind === 'unavailable'
        ? null
        : t('line.no-booking')
      : t('line.booked', {
          fleet: fleetName(detail.fleet, t),
          when: shortInstant(detail.updatedAt),
        });

  return (
    <details
      id={partAnchor(index)}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className="scroll-mt-4 rounded-md border border-line target:ring-2 target:ring-accent"
    >
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
        <span className="font-semibold">{t('title')}</span>
        <Badge tone={status.tone}>{status.text}</Badge>
        {late ? <Badge tone="attention">{t('courier.late')}</Badge> : null}
        {line === null ? null : (
          <span className="min-w-0 text-sm text-fg-muted [overflow-wrap:anywhere]">{line}</span>
        )}
      </summary>
      <div className="flex flex-col gap-3 border-t border-line px-3 py-3">
        {detail === null ? (
          <p className="text-sm text-fg-muted">
            {kind === 'unavailable' ? t('body.unavailable') : t('body.no-booking')}
          </p>
        ) : (
          <>
            <CourierSteps detail={detail} />
            <CourierCard detail={detail} late={late} />
            {detail.fleetCost === null &&
            detail.feesPaid === null &&
            detail.charges == null ? null : (
              <FleetCostCard detail={detail} cost={detail.fleetCost} locale={locale} />
            )}
          </>
        )}
      </div>
    </details>
  );
}

/** The fleet said it will be late and neither the delivery nor the part is over. */
const isLate = (part: SellerPart, detail: PartDelivery | null): boolean =>
  part.fulfilment !== 'delivered' &&
  part.cancelledAt === null &&
  detail !== null &&
  (detail.delay ?? null) !== null &&
  (detail.progress === 'booked' || detail.progress === 'picked-up');

function fleetName(code: string, t: ReturnType<typeof useTranslations>): string {
  return FLEETS.some((fleet) => fleet === code) ? t(`fleet.${known(code, FLEETS)}`) : code;
}

function CourierSteps({ detail }: { readonly detail: PartDelivery }) {
  const shortInstant = useShortInstant();
  const t = useTranslations('orders.delivery');
  return (
    <ol
      aria-label={t('steps.label')}
      className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-4"
    >
      {courierSteps(detail).map((step) => (
        <li key={step.key} className="flex items-baseline gap-2">
          <span aria-hidden className={stepDot(step)} />
          <span className={step.state === 'pending' ? 'text-fg-muted' : 'font-medium'}>
            {t(`steps.${step.key}`)}
          </span>
          <span className="sr-only">{t(`steps.state.${step.state}`)}</span>
          {step.at === null ? null : (
            <span className="text-sm text-fg-muted">{shortInstant(step.at)}</span>
          )}
        </li>
      ))}
    </ol>
  );
}

const stepDot = (step: CourierStep): string =>
  `inline-block size-2.5 shrink-0 rounded-full ${
    step.state === 'failed'
      ? 'bg-critical-solid'
      : step.state === 'pending'
        ? 'border border-line bg-transparent'
        : 'bg-success-fg'
  }`;

function CourierCard({ detail, late }: { readonly detail: PartDelivery; readonly late: boolean }) {
  const statusOf = useCourierStatus();
  const instant = useInstant();
  const t = useTranslations('orders.delivery');
  const locale = useLocale();
  const tracking = safeTrackingUrl(detail.trackingUrl);
  const delay = detail.delay ?? null;
  const proof = detail.proof ?? null;
  const inZone = (iso: string, zone: string) => formatInstantInZone(iso, locale, zone);
  const proofWord = (): string => {
    if (proof === null) {
      return detail.proofOfDelivery ? t('courier.proof-yes') : t('courier.proof-none');
    }
    const method = proof.method === null ? 'none' : known(proof.method, ['pin', 'photo']);
    const word =
      method === 'unknown' ? t('courier.proof-yes') : t(`courier.proof-method.${method}`);
    return proof.recordedAt === null
      ? word
      : t('courier.proof-at', { method: word, when: instant(proof.recordedAt) });
  };
  const rows: readonly DataListRow[] = [
    { label: t('courier.fleet'), value: fleetName(detail.fleet, t) },
    {
      label: t('courier.reference'),
      value: <span className="break-all">{detail.carrierReference}</span>,
    },
    {
      label: t('courier.status'),
      value:
        detail.carrierStatus === null ? null : (
          <span title={detail.carrierStatus}>{statusOf(detail.carrierStatus)}</span>
        ),
    },
    { label: t('courier.updated'), value: instant(detail.updatedAt) },
    ...(detail.lastPolledAt === null
      ? []
      : [{ label: t('courier.polled'), value: instant(detail.lastPolledAt) }]),
    ...(delay === null
      ? []
      : [
          { label: t('courier.due'), value: inZone(delay.dueAt, delay.zone) },
          {
            label: t(late ? 'courier.new-time' : 'courier.last-new-time'),
            value: t('courier.late-by', {
              when: inZone(delay.estimatedArrivalAt, delay.zone),
              minutes: delay.lateMinutes,
            }),
          },
        ]),
    { label: t('courier.proof'), value: proofWord() },
    ...(proof === null
      ? []
      : [{ label: t('courier.attempt'), value: numberFormat(locale, {}).format(proof.attempt) }]),
    ...(proof === null || proof.temperatureCelsius === null
      ? []
      : [
          {
            label: t('courier.temperature'),
            value: t('courier.celsius', {
              degrees: numberFormat(locale, {}).format(proof.temperatureCelsius),
            }),
          },
        ]),
    {
      label: t('courier.tracking'),
      value:
        tracking === null ? null : (
          <a
            className="font-medium text-link underline"
            href={tracking}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('courier.open-tracking')}
            <span className="sr-only"> {t('courier.new-tab')}</span>
          </a>
        ),
    },
  ];
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-3">
      <h4 className="font-semibold">{t('courier.title')}</h4>
      <DataList rows={rows} missing={t('none')} />
    </section>
  );
}

function FleetCostCard({
  detail,
  cost,
  locale,
}: {
  readonly detail: PartDelivery;
  readonly cost: PartFleetCost | null;
  readonly locale: string;
}) {
  const t = useTranslations('orders.delivery');
  const unread = t('cost.unread');
  const rows: readonly DataListRow[] =
    cost === null
      ? []
      : [
          {
            label: t('cost.charged'),
            value: `${fleetName(cost.chargedFleet, t)} · ${formatMoney(cost.chargedQuote, locale)}`,
          },
          {
            label: t('cost.booked'),
            value: `${fleetName(cost.bookedFleet, t)} · ${
              cost.bookedPrice === null ? unread : formatMoney(cost.bookedPrice, locale)
            }`,
          },
          {
            label: t('cost.absorbed'),
            value: cost.absorbed === null ? unread : formatMoney(cost.absorbed, locale),
          },
          {
            label: t('cost.cap'),
            value: formatMoney(
              { amount: String(cost.capMinor), currency: cost.chargedQuote.currency },
              locale,
            ),
          },
        ];
  return (
    <section className="flex flex-col gap-2 border-t border-line pt-3">
      <h4 className="font-semibold">{t('cost.title')}</h4>
      {cost?.overCap === true ? (
        <div>
          <Badge tone="attention">{t('cost.over-cap')}</Badge>
        </div>
      ) : null}
      {cost === null ? null : <DataList rows={rows} missing={t('none')} />}
      {cost === null ? null : <p className="text-sm text-fg-muted">{t('cost.never-more')}</p>}
      {detail.feesPaid === null ? null : (
        <p className="text-sm">
          {t('cost.fees', { amount: formatMoney(detail.feesPaid, locale) })}
        </p>
      )}
      {detail.charges == null ? null : (
        <CourierCharges charges={detail.charges} quoteShown={cost !== null} locale={locale} />
      )}
    </section>
  );
}

/** What the courier says it charged: the trip apart from waiting, a cancellation and a credit. */
function CourierCharges({
  charges,
  quoteShown,
  locale,
}: {
  readonly charges: PartCourierCharges;
  /** The rows of a changed courier above show the quote already. */
  readonly quoteShown: boolean;
  readonly locale: string;
}) {
  const t = useTranslations('orders.delivery');
  const rows = (
    ['delivery', 'waiting', 'cancellation', 'credit', 'replaced', 'total'] as const
  ).flatMap((kind): DataListRow[] => {
    const money = charges[kind];
    return money === null
      ? []
      : [
          {
            label: t(`cost.charges.${kind}`),
            value: formatSignedMoney(money, locale),
            emphasis: kind === 'total',
          },
        ];
  });
  return (
    <>
      <h5 className="text-sm font-semibold">{t('cost.charges.title')}</h5>
      {charges.overCap ? (
        <div>
          <Badge tone="attention">{t('cost.charges.over-cap')}</Badge>
        </div>
      ) : null}
      <DataList rows={rows} variant="totals" missing={t('none')} />
      {quoteShown || charges.quote === null ? null : (
        <p className="text-sm">
          {t('cost.charges.quote', { amount: formatSignedMoney(charges.quote, locale) })}
        </p>
      )}
    </>
  );
}
