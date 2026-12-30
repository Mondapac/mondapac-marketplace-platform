'use client';

import { withReturnTo } from '@mondapac/panel-server/return-to';
import {
  NoticeCenter,
  SELLER_POLL_MILLISECONDS,
  useNoticeFeed,
  useOrderRing,
  type IconName,
  type NoticeItem,
  type NoticeProblem,
  type NoticeTone,
} from '@mondapac/ui';
import { isolate, ltr } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, type MouseEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import {
  ACCESS_CHANGED,
  BRAND_PROPOSAL_DECIDED,
  BRAND_PROPOSAL_REOPENED,
  DELIVERY_PROBLEM,
  FOOD_FACTS_CONFIRMATION_DUE,
  CERTIFICATE_DECIDED,
  CERTIFICATE_ENDED,
  ACTIVITY_REQUEST_DECIDED,
  CATEGORY_COMMISSION_CHANGED,
  CERTIFICATE_EXPIRING,
  COMMISSION_RATE_CHANGED,
  DISPUTE_DEADLINE_CHANGED,
  MOVED_PRODUCTS_COMMISSION_CHANGED,
  PAYOUT_SETTING_CHANGED,
  EXCLUSIVE_COMMISSION_CHANGED,
  IMAGE_TAKEN_DOWN,
  ISSUER_REQUEST_ANSWERED,
  LOW_STOCK,
  OFFER_CHANGES_REQUESTED,
  OFFER_PUBLISHED,
  OFFER_TAG_CHANGED,
  ORDER_ANSWER_SOON,
  ORDER_DISPUTED,
  ORDER_DISPUTE_REMINDER,
  ORDER_PAID,
  PRICE_HOLD_DECIDED,
  PRODUCT_CHANGES_REQUESTED,
  PRODUCT_PUBLISHED,
  REVIEW_HIDDEN,
  REVIEW_POSTED,
  REVIEW_RESTORED,
  NO_KINDS,
  ORDER_RING_KINDS,
  RINGS,
  ORDER_SOUND,
  type ListedNotice,
} from './types.ts';
import { ORDER_ALERTS_HREF } from '../order-alerts/types.ts';
import { NOTICES_STORAGE, WAITING_ORDERS_PATH } from './orders-answered.ts';
import { panelChime } from './panel-chime.ts';
import { useConfirmDevice } from '../push/use-confirm-device.ts';
import { useShopSound } from './use-shop-sound.ts';
import { WaitingOrdersStrip } from './waiting-orders-strip.tsx';
import { usePanelFormat } from '../shared/use-panel-format.ts';

const BASE = 'notifications/seller/notices';
interface Look {
  readonly icon: IconName;
  readonly tone: NoticeTone;
  readonly category: string;
}

/**
 * How each kind looks (plan 6c): orders success, certificates and catalog info, stock and
 * prices attention, access neutral. A refusal or a loss (declined, revoked, taken down,
 * suspended, rejected) is attention, whatever its group.
 */
function lookOf(notice: ListedNotice): Look {
  const { outcome, cause, change } = notice.params;
  const bad =
    outcome === 'declined' ||
    outcome === 'rejected' ||
    outcome === 'changes-requested' ||
    outcome === 'not-accepted' ||
    outcome === 'turned-down' ||
    cause !== undefined ||
    change === 'suspended' ||
    change === 'removed';
  switch (notice.kind) {
    case ORDER_PAID:
      return { icon: 'clipboard', tone: 'success', category: 'orders' };
    case ORDER_ANSWER_SOON:
      // Time-sensitive: an unanswered order is cancelled and refunded when its deadline passes.
      return { icon: 'clock', tone: 'attention', category: 'orders' };
    case ORDER_DISPUTED:
    case ORDER_DISPUTE_REMINDER:
      return { icon: 'alert-triangle', tone: 'attention', category: 'orders' };
    case LOW_STOCK:
      return { icon: 'package', tone: 'attention', category: 'stock' };
    case CERTIFICATE_DECIDED:
    case CERTIFICATE_EXPIRING:
    case CERTIFICATE_ENDED:
    case ISSUER_REQUEST_ANSWERED:
      return {
        icon: 'shield-check',
        tone: bad || notice.kind === CERTIFICATE_EXPIRING ? 'attention' : 'info',
        category: 'certificates',
      };
    case OFFER_PUBLISHED:
    case PRODUCT_PUBLISHED:
      return { icon: 'store', tone: 'success', category: 'catalogue' };
    case OFFER_CHANGES_REQUESTED:
    case PRODUCT_CHANGES_REQUESTED:
    case IMAGE_TAKEN_DOWN:
      return { icon: 'store', tone: 'attention', category: 'catalogue' };
    case OFFER_TAG_CHANGED:
      return { icon: 'shield-check', tone: bad ? 'attention' : 'info', category: 'catalogue' };
    case BRAND_PROPOSAL_DECIDED:
      return {
        icon: 'store',
        tone: outcome === 'turned-down' ? 'attention' : 'success',
        category: 'catalogue',
      };
    case BRAND_PROPOSAL_REOPENED:
      return { icon: 'store', tone: 'info', category: 'catalogue' };
    case PRICE_HOLD_DECIDED:
      return { icon: 'tag', tone: bad ? 'attention' : 'success', category: 'prices' };
    case ACCESS_CHANGED:
      return { icon: 'key', tone: 'neutral', category: 'account' };
    case COMMISSION_RATE_CHANGED:
    case CATEGORY_COMMISSION_CHANGED:
    case MOVED_PRODUCTS_COMMISSION_CHANGED:
    case EXCLUSIVE_COMMISSION_CHANGED:
    case PAYOUT_SETTING_CHANGED:
      return {
        icon: 'wallet',
        // Only what costs the seller more is told before it starts.
        tone: notice.params.moment === 'scheduled' ? 'attention' : 'info',
        category: 'earnings',
      };
    case DISPUTE_DEADLINE_CHANGED:
      return { icon: 'wallet', tone: 'info', category: 'earnings' };
    case ACTIVITY_REQUEST_DECIDED:
      return { icon: 'store', tone: bad ? 'attention' : 'success', category: 'account' };
    case REVIEW_POSTED:
      // A low rating is the one a seller wants to answer first.
      return {
        icon: 'star',
        tone: (notice.params.rating ?? 5) <= 2 ? 'attention' : 'info',
        category: 'reviews',
      };
    case REVIEW_HIDDEN:
    case REVIEW_RESTORED:
      return { icon: 'star', tone: 'neutral', category: 'reviews' };
    case DELIVERY_PROBLEM:
      return { icon: 'alert-triangle', tone: 'attention', category: 'orders' };
    case FOOD_FACTS_CONFIRMATION_DUE:
      return { icon: 'store', tone: 'attention', category: 'catalogue' };
    default:
      return { icon: 'bell', tone: 'neutral', category: 'other' };
  }
}

/**
 * The page a notice opens: its order, Offer, stock, prices or product. Certificates have no
 * seller page yet, so their rows only mark the notice read.
 */
function hrefOf(notice: ListedNotice): string | null {
  const { sellerOrderId, offerId, productId } = notice.params;
  switch (notice.kind) {
    case ORDER_PAID:
    case ORDER_ANSWER_SOON:
    case ORDER_DISPUTED:
    case ORDER_DISPUTE_REMINDER:
      return sellerOrderId ? `/orders/${sellerOrderId}` : '/orders';
    case ACTIVITY_REQUEST_DECIDED:
      return '/settings/store-profile#business-activities';
    case LOW_STOCK:
      return offerId ? `/offers/${offerId}/stock` : null;
    case PRICE_HOLD_DECIDED:
      return offerId ? `/offers/${offerId}/prices` : null;
    case OFFER_PUBLISHED:
    case OFFER_CHANGES_REQUESTED:
    case OFFER_TAG_CHANGED:
      return offerId ? `/offers/${offerId}` : null;
    case PRODUCT_PUBLISHED:
    case PRODUCT_CHANGES_REQUESTED:
    case IMAGE_TAKEN_DOWN:
    case FOOD_FACTS_CONFIRMATION_DUE:
      return productId ? `/products/${productId}` : null;
    case BRAND_PROPOSAL_DECIDED:
    case BRAND_PROPOSAL_REOPENED:
      // No brand page for sellers: their products, where the Brand field shows the proposal.
      return '/products';
    case COMMISSION_RATE_CHANGED:
    case CATEGORY_COMMISSION_CHANGED:
    case MOVED_PRODUCTS_COMMISSION_CHANGED:
    case EXCLUSIVE_COMMISSION_CHANGED:
    case DISPUTE_DEADLINE_CHANGED:
    case PAYOUT_SETTING_CHANGED:
      return '/earnings';
    case ACCESS_CHANGED:
      return '/';
    case REVIEW_POSTED:
    case REVIEW_HIDDEN:
    case REVIEW_RESTORED:
      return '/reviews';
    case DELIVERY_PROBLEM:
      return '/reviews';
    default:
      return null;
  }
}

/**
 * The seller topbar's bell (in-app notifications package 2; the other seller notices of package
 * 4 open their Offer, stock, prices or product; panel sound phase 1): the unread badge, polled
 * every 30 s while the tab is visible or the sound is on, and the notices drawer with its
 * Unread / Read / All tabs and this device's sound settings. The order sound is on by default, with
 * a different one for an order still unanswered close to its deadline. While orders wait
 * for an answer it rings again and again, in one tab, until each is accepted or rejected
 * (`useOrderRing`), and never as the only signal: a strip under the top bar, the tab's title and the
 * badge say so too. When it cannot ring, a strip under
 * the top bar says why.
 */
export function SellerNotifications({
  csrfToken,
  seesOrders,
}: {
  readonly csrfToken: string;
  /** Whether the member may see the shop's orders. */
  readonly seesOrders: boolean;
}) {
  const t = useTranslations('notifications');
  const locale = useLocale();
  const format = usePanelFormat();
  const router = useRouter();
  const chime = useMemo(panelChime, []);
  const speaks = useRef<() => boolean>(() => false);
  const feed = useNoticeFeed<ListedNotice>({
    call: callApi,
    base: BASE,
    csrfToken,
    pollMilliseconds: SELLER_POLL_MILLISECONDS,
    storageName: NOTICES_STORAGE,
    rings: RINGS,
    chime,
    quietKinds: () => (speaks.current() ? ORDER_RING_KINDS : NO_KINDS),
    announce: (count) => t('announce', { count }),
  });
  // Before the ring, so that a poll hears of a change first.
  useShopSound(feed.onPoll, seesOrders);
  useConfirmDevice(seesOrders, csrfToken);
  const orders = useOrderRing({
    feed,
    call: callApi,
    path: WAITING_ORDERS_PATH,
    enabled: seesOrders,
    storageName: NOTICES_STORAGE,
    rings: RINGS,
    group: ORDER_SOUND,
  });
  speaks.current = orders.speaks;

  async function openItem(item: NoticeItem, event: MouseEvent<HTMLElement>) {
    // A new-tab click opens the page as a link does; the notice stays unread until opened here.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (!item.read) await feed.markRead(item.id);
    if (item.href === null) return;
    feed.close();
    router.push(item.href);
  }

  function message(notice: ListedNotice): ReactNode {
    const strong = (chunks: ReactNode) => <strong className="font-semibold">{chunks}</strong>;
    const p = notice.params;
    const percent = (bps = 0) => ltr(`${Number((bps / 100).toFixed(2))}%`, locale);
    /** A day of the Market sent as 20270301: a calendar day, so no zone moves it. */
    const dayOf = (day = 0) =>
      format.dateTime(
        Date.UTC(Math.floor(day / 10_000), (Math.floor(day / 100) % 100) - 1, day % 100),
        {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        },
      );
    // ICU select keys take no hyphen: an enum value is passed with `_` for `-`. Every enum
    // falls back to `other`, so a value this panel does not know yet still reads.
    /** Any payout term but the smallest payout: the bell does not know the currency. */
    const payoutWords = (setting = '', value = 0): string => {
      if (setting === 'payout-days') {
        // A bitmask, bit 0 is Monday; 1 January 2024 was one.
        const days = [0, 1, 2, 3, 4, 5, 6].filter((bit) => (value & (1 << bit)) !== 0);
        const name = (bit: number) =>
          format.dateTime(Date.UTC(2024, 0, 1 + bit), { weekday: 'long', timeZone: 'UTC' });
        return format.list(days.map(name), { type: 'conjunction' });
      }
      if (setting === 'payout-time') {
        const two = (part: number) => String(part).padStart(2, '0');
        return ltr(`${two(Math.floor(value / 60))}:${two(value % 60)}`, locale);
      }
      return setting === 'payout-approval'
        ? t('payout-term.approval', { by: value === 1 ? 'us' : 'nobody' })
        : t('payout-term.hold', { days: value });
    };
    const key = (value: string | undefined) => (value ?? 'other').replaceAll('-', '_');
    switch (notice.kind) {
      case ORDER_PAID: {
        const customer = notice.customerShortName ?? null;
        const rich = { items: p.items ?? 0, strong };
        // The name is a text value, never markup: next-intl renders it as escaped text.
        return customer === null
          ? t.rich('kind.order-paid', rich)
          : t.rich('kind.order-paid-by', { ...rich, name: customer });
      }
      case ORDER_ANSWER_SOON:
        return t.rich('kind.order-answer-soon', { strong });
      case ORDER_DISPUTED:
        return t.rich('kind.order-disputed', { strong });
      case ORDER_DISPUTE_REMINDER:
        return t.rich('kind.order-dispute-reminder', { strong });
      case LOW_STOCK:
        return t.rich('kind.low-stock', { strong, left: p.onlyLeft ?? 0 });
      case CERTIFICATE_DECIDED:
        return t.rich('kind.certificate-decided', { strong, outcome: key(p.outcome) });
      case CERTIFICATE_EXPIRING:
        return t.rich('kind.certificate-expiring', { strong, days: p.days ?? 0 });
      case CERTIFICATE_ENDED:
        return t.rich('kind.certificate-ended', { strong, cause: key(p.cause) });
      case ISSUER_REQUEST_ANSWERED:
        return t.rich('kind.issuer-request-answered', { strong, outcome: key(p.outcome) });
      case ACTIVITY_REQUEST_DECIDED:
        return t.rich('kind.activity-request-decided', { strong, outcome: key(p.outcome) });
      case OFFER_PUBLISHED:
        return t.rich('kind.offer-published', { strong });
      case OFFER_CHANGES_REQUESTED:
        return t.rich('kind.offer-changes-requested', { strong, reason: key(p.reason) });
      case PRODUCT_PUBLISHED:
        return t.rich('kind.product-published', { strong });
      case PRODUCT_CHANGES_REQUESTED:
        return t.rich('kind.product-changes-requested', { strong, reason: key(p.reason) });
      case OFFER_TAG_CHANGED:
        return t.rich('kind.offer-tag-changed', { strong, change: key(p.change) });
      case IMAGE_TAKEN_DOWN:
        return t.rich('kind.image-taken-down', { strong, reason: key(p.reason) });
      case PRICE_HOLD_DECIDED:
        return t.rich('kind.price-hold-decided', {
          strong,
          outcome: key(p.outcome),
          priceKind: key(p.priceKind),
        });
      case BRAND_PROPOSAL_DECIDED:
        return t.rich('kind.brand-proposal-decided', { strong, outcome: key(p.outcome) });
      case BRAND_PROPOSAL_REOPENED:
        return t.rich('kind.brand-proposal-reopened', { strong });
      case MOVED_PRODUCTS_COMMISSION_CHANGED:
        return t.rich('kind.moved-products-commission-changed', {
          strong,
          moment: key(p.moment),
          day: dayOf(p.startsOn),
          count: p.products ?? 0,
          category: isolate(p.category ?? '', locale),
          from: percent(p.fromBps),
          to: percent(p.toBps),
        });
      case CATEGORY_COMMISSION_CHANGED:
        return t.rich('kind.category-commission-changed', {
          strong,
          moment: key(p.moment),
          day: dayOf(p.startsOn),
          category: isolate(p.category ?? '', locale),
          from: percent(p.fromBps),
          to: percent(p.toBps),
        });
      case COMMISSION_RATE_CHANGED:
        // The rate itself stays: only the rate of some categories is another one.
        if (p.fromBps !== undefined && p.fromBps === p.toBps) {
          return t.rich('kind.commission-rate-categories-changed', {
            strong,
            moment: key(p.moment),
            day: dayOf(p.startsOn),
          });
        }
        return t.rich('kind.commission-rate-changed', {
          strong,
          moment: key(p.moment),
          day: dayOf(p.startsOn),
          from: percent(p.fromBps),
          to: percent(p.toBps),
        });
      case EXCLUSIVE_COMMISSION_CHANGED:
        return t.rich('kind.exclusive-commission-changed', {
          strong,
          moment: key(p.moment),
          day: dayOf(p.startsOn),
        });
      case PAYOUT_SETTING_CHANGED:
        return p.setting === 'payout-minimum'
          ? t.rich('kind.smallest-payout-changed', {
              strong,
              moment: key(p.moment),
              day: dayOf(p.startsOn),
              way: (p.to ?? 0) > (p.from ?? 0) ? 'higher' : 'lower',
            })
          : t.rich('kind.payout-setting-changed', {
              strong,
              moment: key(p.moment),
              day: dayOf(p.startsOn),
              term: t('payout-term.name', { setting: key(p.setting) }),
              from: payoutWords(p.setting, p.from),
              to: payoutWords(p.setting, p.to),
            });
      case DISPUTE_DEADLINE_CHANGED:
        return t.rich('kind.dispute-deadline-changed', {
          strong,
          change: key(p.change),
          day: dayOf(p.startsOn),
        });
      case ACCESS_CHANGED:
        return t.rich('kind.access-changed', { strong, change: key(p.change) });
      case REVIEW_POSTED:
        return t.rich('kind.review-posted', { strong, rating: p.rating ?? 0 });
      case REVIEW_HIDDEN:
        return t.rich('kind.review-hidden', { strong });
      case REVIEW_RESTORED:
        return t.rich('kind.review-restored', { strong });
      case DELIVERY_PROBLEM:
        return t.rich('kind.delivery-problem', { strong });
      case FOOD_FACTS_CONFIRMATION_DUE:
        return t.rich('kind.food-facts-confirmation-due', { strong });
      default:
        return t('kind.other');
    }
  }

  function toItem(notice: ListedNotice, now: number): NoticeItem {
    const look = lookOf(notice);
    return {
      id: notice.id,
      href: hrefOf(notice),
      // Only an order notice names someone: the customer's short name, when the list carries it.
      ownerName: notice.kind === ORDER_PAID ? (notice.customerShortName ?? null) : null,
      icon: look.icon,
      tone: look.tone,
      message: message(notice),
      time: format.relativeTime(new Date(notice.createdAt), now),
      dateTime: notice.createdAt,
      category: t(`category.${look.category}`),
      read: notice.read,
    };
  }

  const problem = (id: NoticeProblem) => ({
    title: t(`problem.${id}.title`),
    body: t(`problem.${id}.body`),
    action: t(`problem.${id}.action`),
  });

  const unread = feed.unread;
  return (
    <>
      <WaitingOrdersStrip orders={orders} />
      <NoticeCenter
        feed={feed}
        toItem={toItem}
        onOpenItem={(item, event) => void openItem(item, event)}
        quickSound={ORDER_SOUND}
        signInHref={(here) => withReturnTo('/session-ended', here)}
        labels={{
          bell: unread > 0 ? t('bell-unread', { count: unread }) : t('bell'),
          problems: {
            'signed-out': problem('signed-out'),
            'no-access': problem('no-access'),
            offline: problem('offline'),
            blocked: problem('blocked'),
          },
          title: t('title'),
          close: t('close'),
          filters: t('filters'),
          unread: t('filter.unread'),
          read: t('filter.read'),
          all: t('filter.all'),
          unreadCount: t('unread-count', { count: unread }),
          soundSettings: t('sound.open'),
          soundBack: t('sound.back'),
          sound: {
            title: t('sound.title'),
            caption: t('sound.caption'),
            groups: { sound: { label: t('sound.orders.label'), help: t('sound.orders.help') } },
            tone: {
              label: t('sound.tone.label'),
              rising: t('sound.tone.rising'),
              bell: t('sound.tone.bell'),
              phone: t('sound.tone.phone'),
            },
            volume: {
              label: t('sound.volume.label'),
              normal: t('sound.volume.normal'),
              loud: t('sound.volume.loud'),
              maximum: t('sound.volume.maximum'),
            },
            deviceVolume: t('sound.device-volume'),
            test: t('sound.test'),
            locked: t('sound.locked'),
            page: seesOrders ? { href: ORDER_ALERTS_HREF, label: t('sound.page') } : undefined,
          },
          markAll: t('mark-all'),
          loadMore: t('load-more'),
          unreadItem: t('unread-item'),
          empty: {
            unread: { title: t('empty.unread.title'), body: t('empty.unread.body') },
            read: { title: t('empty.read.title'), body: t('empty.read.body') },
            all: { title: t('empty.all.title'), body: t('empty.all.body') },
          },
          error: t('error'),
          retry: t('retry'),
          loading: t('loading'),
        }}
      />
    </>
  );
}
