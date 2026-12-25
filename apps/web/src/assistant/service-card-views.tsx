'use client';

import { useFormatter, useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatInstantDay } from '../format/instant.ts';
import { formatMoney } from '../format/money.ts';
import type { CardMoney } from './card-values.ts';
import {
  orderPath,
  type DeliveryAreaCardView,
  type OfferLineView,
  type OffersCardView,
  type OrderStatusCardView,
  type OrderStatusView,
  type RatingCardView,
  type ServiceCard,
} from './service-cards.ts';

// The buyer service cards of the assistant (stage 4, S4-F). They only show what the server read:
// no button here changes anything. Every number, date and name is from the card; links are built
// here from checked ids and slugs, never from model text.

function useMoney() {
  const locale = useLocale();
  return (value: CardMoney) => formatMoney(value, locale);
}

function DeliveryAreaView({
  card,
  onNavigate,
}: {
  readonly card: DeliveryAreaCardView;
  readonly onNavigate?: () => void;
}) {
  const t = useTranslations('assistant');
  const postcode = <bdi className="num">{card.postcode}</bdi>;
  return (
    <section className="ascc" aria-label={t('service-delivery-title')}>
      <p className="ascc-t">{t('service-delivery-title')}</p>
      <p className={card.delivers ? 'ascc-ok' : 'ascc-err'}>
        {card.delivers
          ? t.rich('service-delivery-yes', { postcode: () => postcode })
          : t.rich('service-delivery-no', { postcode: () => postcode })}
      </p>
      {card.delivers && card.areaName ? (
        <small>{t('service-delivery-area', { area: card.areaName })}</small>
      ) : null}
      {card.store ? (
        <p className={card.store.serves ? undefined : 'ascc-flag'}>
          {card.store.serves
            ? t('service-delivery-store-yes', { store: card.store.name })
            : t('service-delivery-store-no', { store: card.store.name })}
        </p>
      ) : null}
      <small className="asnote">{t('service-delivery-note')}</small>
      {card.store ? (
        <div className="ascc-acts">
          <Link className="btn small alt" href={`/s/${card.store.slug}`} onClick={onNavigate}>
            {t('service-delivery-open-store')}
          </Link>
        </div>
      ) : null}
    </section>
  );
}

function RatingView({ card }: { readonly card: RatingCardView }) {
  const t = useTranslations('assistant');
  const format = useFormatter();
  const title =
    card.subject === 'product' ? t('service-rating-product') : t('service-rating-store');
  if (!card.shown || card.averageTimes100 === null) {
    return (
      <section className="ascc" aria-label={title}>
        <p className="ascc-t">{title}</p>
        <p>
          {card.subject === 'product' ? t('service-rating-none') : t('service-rating-store-few')}
        </p>
      </section>
    );
  }
  const average = format.number(card.averageTimes100 / 100, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const most = card.histogram === null ? 0 : Math.max(...card.histogram);
  return (
    <section className="ascc" aria-label={title}>
      <p className="ascc-t">{title}</p>
      <p className="asrate-avg">
        <b className="num" aria-hidden="true">
          ★ {average}
        </b>
        <span className="asvh">{t('service-rating-average', { average })}</span>
        <small className="num">
          {card.subject === 'product'
            ? t('service-rating-count', { count: card.count })
            : t('service-rating-store-count', { count: card.count })}
        </small>
      </p>
      {card.histogram === null ? null : (
        <ul className="asrate-bars" aria-label={t('service-rating-breakdown')}>
          {[5, 4, 3, 2, 1].map((stars) => {
            const count = card.histogram?.[stars - 1] ?? 0;
            return (
              <li key={stars}>
                <span className="num">{t('service-rating-stars', { stars })}</span>
                <span className="asrate-bar" aria-hidden="true">
                  <span style={{ inlineSize: `${most === 0 ? 0 : (count / most) * 100}%` }} />
                </span>
                <span className="num">{format.number(count)}</span>
              </li>
            );
          })}
        </ul>
      )}
      <small className="asnote">{t('service-rating-note')}</small>
    </section>
  );
}

function OfferLine({ offer }: { readonly offer: OfferLineView }) {
  const t = useTranslations('assistant');
  const format = useFormatter();
  const locale = useLocale();
  const money = useMoney();
  const reward =
    offer.reward.kind === 'percent'
      ? t('service-offer-percent', {
          percent: format.number(offer.reward.bps / 10_000, {
            style: 'percent',
            maximumFractionDigits: 2,
          }),
        })
      : t('service-offer-fixed', { amount: money(offer.reward.amount) });
  const conditions = [
    offer.cap === null ? null : t('service-offer-cap', { amount: money(offer.cap) }),
    offer.minSpend === null ? null : t('service-offer-min', { amount: money(offer.minSpend) }),
    offer.audience === 'everyone' ? null : t(`service-offer-${offer.audience}`),
    offer.oncePerCustomer ? t('service-offer-once') : null,
    offer.limitedAreas ? t('service-offer-areas') : null,
    offer.limitedItems ? t('service-offer-items') : null,
  ].filter((part): part is string => part !== null);
  return (
    <li>
      <span>
        {/* Each phrase is isolated, so a percent or an amount keeps its order in either direction. */}
        <b>
          <bdi>{reward}</bdi>
        </b>
        {conditions.map((part) => (
          <small key={part}>
            {' · '}
            <bdi>{part}</bdi>
          </small>
        ))}
      </span>
      {offer.endsAt === null ? null : (
        <small className="num">
          {t('service-offer-ends', {
            date: formatInstantDay(
              offer.endsAt.toISOString(),
              locale,
              true,
              offer.timeZone ?? 'UTC',
            ),
          })}
        </small>
      )}
    </li>
  );
}

function OffersView({ card }: { readonly card: OffersCardView }) {
  const t = useTranslations('assistant');
  const title = card.forStore ? t('service-offers-store') : t('service-offers-title');
  return (
    <section className="ascc" aria-label={title}>
      <p className="ascc-t">{title}</p>
      {card.offers.length === 0 ? (
        <p>{t('service-offers-none')}</p>
      ) : (
        <ul className="ascc-lines">
          {card.offers.map((offer) => (
            <OfferLine key={offer.promotionId} offer={offer} />
          ))}
        </ul>
      )}
      <small className="asnote">{t('service-offers-note')}</small>
    </section>
  );
}

function stageText(
  t: ReturnType<typeof useTranslations<'assistant'>>,
  order: OrderStatusView,
  part: OrderStatusView['parts'][number],
): string {
  if (order.status === 'cancelled') return t('service-order-stage-cancelled');
  if (part.stage === null) {
    return order.status === 'pending-payment'
      ? t('service-order-pending-payment')
      : t('service-order-stage-unknown');
  }
  if (part.stage === 'ready') {
    return part.pickup ? t('service-order-stage-ready-collect') : t('service-order-stage-ready');
  }
  if (part.stage === 'delivered' && part.pickup) return t('service-order-stage-collected');
  return t(`service-order-stage-${part.stage}`);
}

function OrderStatusCardViewInner({
  card,
  onNavigate,
}: {
  readonly card: OrderStatusCardView;
  readonly onNavigate?: () => void;
}) {
  const t = useTranslations('assistant');
  const locale = useLocale();
  const title = t('service-order-title');
  if (card.orders.length === 0) {
    return (
      <section className="ascc" aria-label={title}>
        <p className="ascc-t">{title}</p>
        <p>
          {card.reference === null
            ? t('service-order-none')
            : t.rich('service-order-not-found', {
                reference: () => <bdi className="num">{card.reference}</bdi>,
              })}
        </p>
        <div className="ascc-acts">
          <Link className="btn small alt" href="/account/orders" onClick={onNavigate}>
            {t('service-order-all')}
          </Link>
        </div>
      </section>
    );
  }
  return (
    <section className="ascc" aria-label={title}>
      <p className="ascc-t">{title}</p>
      {card.orders.map((order) => (
        <div className="ascc-group" key={order.orderId}>
          <div className="ascc-gh">
            <Link className="asorder" href={orderPath(order)} onClick={onNavigate}>
              <bdi className="num">{order.reference}</bdi>
            </Link>
            {order.placedAt === null ? null : (
              <small className="num">
                {formatInstantDay(order.placedAt.toISOString(), locale, true, 'UTC')}
              </small>
            )}
          </div>
          <ul className="ascc-lines">
            {order.parts.map((part) => (
              <li key={part.key}>
                <span>{part.storeName ?? t('cart-store-unknown')}</span>
                <span
                  className={
                    order.status === 'cancelled' ||
                    part.stage === 'rejected' ||
                    part.stage === 'expired' ||
                    part.stage === 'cancelled'
                      ? 'ascc-flag'
                      : undefined
                  }
                >
                  {stageText(t, order, part)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      <small className="asnote">{t('service-order-note')}</small>
      <div className="ascc-acts">
        <Link className="btn small alt" href="/account/orders" onClick={onNavigate}>
          {t('service-order-all')}
        </Link>
      </div>
    </section>
  );
}

/** One buyer service card, read only. */
export function ServiceCardView({
  card,
  onNavigate,
}: {
  readonly card: ServiceCard;
  readonly onNavigate?: () => void;
}) {
  if (card.kind === 'delivery-area')
    return <DeliveryAreaView card={card} onNavigate={onNavigate} />;
  if (card.kind === 'rating') return <RatingView card={card} />;
  if (card.kind === 'offers') return <OffersView card={card} />;
  return <OrderStatusCardViewInner card={card} onNavigate={onNavigate} />;
}
