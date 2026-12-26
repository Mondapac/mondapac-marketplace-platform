'use client';

import { Button, IconButton } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { minorToMajor } from '../dashboard/kpi-format.ts';
import type { KpiMoney } from '../dashboard/kpi-types.ts';
import { keepPostcode } from '../sellers/seller-map-filters.ts';
import type { ActivityName } from '../sellers/use-activity-names.ts';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import { StatusDot } from './circle-layer.tsx';
import { COUNTRY, sellersHref } from './place.ts';
import { LINK } from './side-cards.tsx';
import type { MapTotals, OpenedPostcode, PostcodeSeller } from './types.ts';

/** A day in a zone ("12 Dec"), with its year when that is not this one. */
function dayIn(iso: string, locale: string, zone: string): string {
  const date = new Date(iso);
  const year = (value: Date) =>
    dateFormat(locale, { year: 'numeric', timeZone: zone }).format(value);
  return dateFormat(locale, {
    day: 'numeric',
    month: 'short',
    ...(year(date) === year(new Date()) ? {} : { year: 'numeric' }),
    timeZone: zone,
  }).format(date);
}

/** An amount without its cents: the sales of a whole postcode. */
const wholeMoney = ({ amountMinor, currency }: KpiMoney, locale: string): string =>
  numberFormat(locale, { style: 'currency', currency, maximumFractionDigits: 0 }).format(
    minorToMajor(amountMinor, currency, locale),
  );

/** The sellers of one postcode: who, how they stand and why, each with a link to its own page. */
export function PostcodeList({
  opened,
  settings,
  activities,
  activityId,
  zone,
  busy,
  onPage,
}: {
  readonly opened: OpenedPostcode;
  readonly settings: MapTotals['settings'];
  readonly activities: readonly ActivityName[];
  readonly activityId: string | null;
  /** The reader's zone. */
  readonly zone: string;
  readonly busy: boolean;
  /** False when the page could not be read. */
  readonly onPage: (page: number) => Promise<boolean>;
}) {
  const t = useTranslations('analytics.seller-map');
  const locale = useLocale();
  const [turning, setTurning] = useState(false);
  const [failed, setFailed] = useState(false);
  const { sellers, sellerCount, page, pageSize, total } = opened;
  const pages = Math.max(1, Math.ceil(sellerCount / pageSize));
  const money = total.money?.gmvWithTax ?? null;
  const place = opened.council?.name ?? opened.area?.name ?? opened.region?.name ?? null;

  const turn = async (next: number) => {
    setTurning(true);
    setFailed(!(await onPage(next)));
    setTurning(false);
  };
  const detail = (seller: PostcodeSeller): string => {
    const activity = activities.find(({ id }) => id === seller.mainActivityId)?.name;
    const parts: (string | undefined)[] = [t(`status.${seller.status}`)];
    if (seller.status === 'waiting') {
      parts.push(activity, t('seller.sent', { day: dayIn(seller.since, locale, zone) }));
    } else if (seller.status === 'suspended') {
      parts.push(activity, t('seller.since', { day: dayIn(seller.since, locale, zone) }));
    } else if (seller.status === 'selling') {
      parts.push(activity, t('seller.orders', { count: seller.orders ?? 0 }));
    } else if (seller.reason === 'paused' && seller.pausedUntil !== null) {
      const until = dayIn(seller.pausedUntil, locale, seller.pausedZone ?? zone);
      parts.push(activity, t('seller.paused-until', { day: until }));
    } else {
      parts.push(activity, seller.reason === null ? undefined : t(`why.${seller.reason}`));
    }
    return parts.filter((part) => part !== undefined).join(' \u00b7 ');
  };

  return (
    <div aria-busy={busy || turning} className={busy || turning ? 'opacity-60' : ''}>
      <p className="border-b border-line pb-2 text-sm text-fg-muted">
        {[
          place,
          t('sellers', { count: sellerCount }),
          money === null ? null : t('gmv', { amount: wholeMoney(money, locale) }),
        ]
          .filter((part) => part !== null)
          .join(' \u00b7 ')}
      </p>
      {opened.hasShape ? null : (
        <p className="border-b border-line py-2 text-sm text-fg-muted">
          {t('no-shape', { label: settings.postcodeLabel.toLowerCase() })}
        </p>
      )}
      {sellerCount === 0 ? (
        <p className="py-3 text-sm text-fg">
          {activityId === null ? t('postcode-empty') : t('no-match')}
        </p>
      ) : (
        <ul>
          {sellers.map((seller) => (
            <li
              key={seller.sellerId}
              className="relative flex min-h-11 gap-2 border-b border-line py-2 text-sm"
            >
              <StatusDot tone={seller.status} className="mt-1.5" />
              <span className="min-w-0">
                {/* The whole row is the link: a target for a finger. */}
                <a
                  className={`${LINK} break-words after:absolute after:inset-0`}
                  href={`/sellers/${seller.sellerId}`}
                >
                  {seller.storeName ?? t('seller.no-name')}
                </a>
                <span className="block text-fg-muted">{detail(seller)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {opened.selling === 'error' || opened.money?.status === 'error' ? (
        <p role="status" className="pt-2 text-sm text-fg-muted">
          {opened.selling === 'error' ? t('orders-failed.short') : t('money-failed')}
        </p>
      ) : null}
      {opened.reasonsRead ? null : (
        <p role="status" className="pt-2 text-sm text-fg-muted">
          {t('why.failed')}
        </p>
      )}
      {failed ? (
        <p role="alert" className="pt-2 text-sm text-critical-fg">
          {t('error.unavailable')}
        </p>
      ) : null}
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 pt-3 text-sm">
          <Button
            variant="secondary"
            size="sm"
            disabled={page <= 1 || turning}
            onClick={() => void turn(page - 1)}
          >
            {t('page.previous')}
          </Button>
          <span className="tabular-nums text-fg-muted">
            {t('page.of', {
              page: numberFormat(locale, {}).format(page),
              pages: numberFormat(locale, {}).format(pages),
            })}
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={page >= pages || turning}
            onClick={() => void turn(page + 1)}
          >
            {t('page.next')}
          </Button>
        </div>
      ) : null}
      {sellerCount === 0 ? null : (
        <p className="pt-3 text-sm">
          {/* A button, not a link: the postcode goes with it through this tab, never an address. */}
          <button
            type="button"
            className={`${LINK} min-h-11 lg:min-h-0`}
            onClick={() => {
              keepPostcode(opened.postcode);
              window.location.assign(
                sellersHref({ status: 'any' }, COUNTRY, activityId, { id: '30d' }),
              );
            }}
          >
            {t('open-in-sellers', { count: sellerCount })}
          </button>
        </p>
      )}
    </div>
  );
}

/** The opened postcode beside the map; on a phone the page shows its list in a sheet instead. */
export function PostcodeCard({
  title,
  onClose,
  children,
}: {
  readonly title: string;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}) {
  const t = useTranslations('analytics.seller-map');
  const heading = useRef<HTMLHeadingElement>(null);
  // A new postcode is read out, and Tab goes on from its first seller.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: 'nearest' });
  }, [title]);
  return (
    <section className="rounded-lg border border-line bg-surface px-4 py-3">
      <div className="mb-1 flex items-start justify-between gap-2">
        <h2
          ref={heading}
          tabIndex={-1}
          className="text-base font-semibold text-fg outline-none focus-visible:outline-2 focus-visible:outline-focus"
        >
          {title}
        </h2>
        <IconButton icon="x" label={t('close-postcode')} onClick={onClose} />
      </div>
      {children}
    </section>
  );
}
