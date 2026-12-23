'use client';

import {
  ADMIN_POLL_MILLISECONDS,
  createChime,
  NoticeCenter,
  useNoticeFeed,
  type IconName,
  type NoticeItem,
  type NoticeTone,
} from '@mondapac/ui';
import { useFormatter, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import {
  AI_IN_HOUSE_ROLLED_BACK,
  ASSISTANT_SPEND_CAP_REACHED,
  CERTIFICATE_SUBMITTED,
  DELIVERY_FALLBACK_OVER_CAP,
  LANGUAGE_TURNED_OFF,
  OFFER_QUEUE_BACKLOG,
  PAGE_SCHEDULE_ALERT,
  PLATFORM_IMPORT_FINISHED,
  PRICE_HOLD_OPENED,
  PRODUCT_REVISION_SUBMITTED,
  REVIEW_HELD,
  REVIEW_REPORTED,
  SELLER_REVIEW_ALERT,
  SELLER_REFUND_LIMIT_REACHED,
  RINGING_KINDS,
  SELLER_FILE_SUBMITTED,
  SYSTEM_REQUEST_OVERDUE_KINDS,
  type AdminNotice,
} from './types.ts';

const BASE = 'notifications/admin/notices';
/** Names this panel's browser state (heard notice, sound switch, tab channel); see the hook. */
const STORAGE = 'mp.admin.notices';

/** How each kind looks (plan 6c): certificates and products info, prices attention. */
const LOOK: Readonly<
  Record<string, { readonly icon: IconName; readonly tone: NoticeTone; readonly category: string }>
> = {
  [CERTIFICATE_SUBMITTED]: { icon: 'shield-check', tone: 'info', category: 'certificates' },
  [PRODUCT_REVISION_SUBMITTED]: { icon: 'package', tone: 'info', category: 'products' },
  [SELLER_FILE_SUBMITTED]: { icon: 'store', tone: 'neutral', category: 'sellers' },
  [PRICE_HOLD_OPENED]: { icon: 'tag', tone: 'attention', category: 'prices' },
  [DELIVERY_FALLBACK_OVER_CAP]: { icon: 'map-pin', tone: 'attention', category: 'delivery' },
  [PLATFORM_IMPORT_FINISHED]: { icon: 'package', tone: 'info', category: 'products' },
  [REVIEW_HELD]: { icon: 'star', tone: 'info', category: 'reviews' },
  [REVIEW_REPORTED]: { icon: 'star', tone: 'attention', category: 'reviews' },
  [SELLER_REVIEW_ALERT]: { icon: 'star', tone: 'attention', category: 'reviews' },
  [SELLER_REFUND_LIMIT_REACHED]: { icon: 'wallet', tone: 'attention', category: 'refunds' },
  [ASSISTANT_SPEND_CAP_REACHED]: { icon: 'wallet', tone: 'attention', category: 'assistant' },
  [OFFER_QUEUE_BACKLOG]: { icon: 'alert-circle', tone: 'attention', category: 'offer-queue' },
  [AI_IN_HOUSE_ROLLED_BACK]: { icon: 'alert-circle', tone: 'attention', category: 'ai-models' },
  [LANGUAGE_TURNED_OFF]: { icon: 'alert-circle', tone: 'attention', category: 'languages' },
  [PAGE_SCHEDULE_ALERT]: { icon: 'alert-circle', tone: 'attention', category: 'pages' },
};
const OVERDUE_LOOK = {
  icon: 'alert-circle',
  tone: 'attention',
  category: 'system-requests',
} as const;
const UNKNOWN_LOOK = { icon: 'bell', tone: 'neutral', category: 'other' } as const;

/** A page link is built only from an id of this shape. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The page a notice opens. Certificate and product reviews have no admin page yet, so their rows
 * only mark the notice read.
 */
function hrefOf(notice: AdminNotice): string | null {
  if (notice.kind === SELLER_FILE_SUBMITTED && notice.params.sellerId !== undefined) {
    return `/sellers/${notice.params.sellerId}`;
  }
  if (notice.kind === PRICE_HOLD_OPENED) return '/price-holds';
  if (notice.kind === OFFER_QUEUE_BACKLOG) return '/review?type=offer';
  if (
    notice.kind === REVIEW_HELD ||
    notice.kind === REVIEW_REPORTED ||
    notice.kind === SELLER_REVIEW_ALERT
  ) {
    return '/reviews';
  }
  if (
    notice.kind === SELLER_REFUND_LIMIT_REACHED &&
    notice.params.sellerId !== undefined &&
    UUID.test(notice.params.sellerId)
  ) {
    return `/sellers/${notice.params.sellerId}`;
  }
  if (
    SYSTEM_REQUEST_OVERDUE_KINDS.has(notice.kind) &&
    notice.params.requestId !== undefined &&
    UUID.test(notice.params.requestId)
  ) {
    return `/system-requests/${notice.params.requestId}`;
  }
  if (
    notice.kind === PAGE_SCHEDULE_ALERT &&
    notice.params.pageId !== undefined &&
    UUID.test(notice.params.pageId)
  ) {
    return `/content/pages/${notice.params.pageId}`;
  }
  if (notice.kind === DELIVERY_FALLBACK_OVER_CAP) return '/settings/delivery';
  if (notice.kind === ASSISTANT_SPEND_CAP_REACHED) return '/settings/assistant';
  if (notice.kind === AI_IN_HOUSE_ROLLED_BACK) return '/settings/ai-models';
  if (notice.kind === PLATFORM_IMPORT_FINISHED && notice.params.importId !== undefined) {
    return `/catalog/products/import?id=${notice.params.importId}`;
  }
  return null;
}

/**
 * The admin topbar's bell (in-app notifications package 3): approval notices for the queues the
 * admin may work, polled every 60 s while the tab is visible (paused while hidden, asked again
 * on return), the drawer with its Unread / Read / All tabs, and a sound that is off until the
 * admin switches it on on this device. When on, it rings once per burst of new notices, in one
 * tab, and never as the only signal: the badge changes and a polite live region says so.
 */
export function AdminNotifications({ csrfToken }: { readonly csrfToken: string }) {
  const t = useTranslations('notifications');
  const format = useFormatter();
  const router = useRouter();
  const chime = useMemo(() => createChime(), []);
  const feed = useNoticeFeed<AdminNotice>({
    call: callApi,
    base: BASE,
    csrfToken,
    pollMilliseconds: ADMIN_POLL_MILLISECONDS,
    storageName: STORAGE,
    ringingKinds: RINGING_KINDS,
    soundByDefault: false,
    chime,
    announce: (count) => t('announce', { count }),
  });

  async function openItem(item: NoticeItem, event: MouseEvent<HTMLElement>) {
    // A new-tab click opens the page as a link does; the notice stays unread until opened here.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    if (!item.read) await feed.markRead(item.id);
    if (item.href === null) return;
    feed.close();
    router.push(item.href);
  }

  function message(notice: AdminNotice): ReactNode {
    const strong = (chunks: ReactNode) => <strong className="font-semibold">{chunks}</strong>;
    switch (notice.kind) {
      case CERTIFICATE_SUBMITTED:
        return t.rich('kind.certificate-submitted', {
          strong,
          submission: notice.params.submission ?? 'initial',
        });
      case PRODUCT_REVISION_SUBMITTED:
        return t.rich('kind.product-revision-submitted', { strong });
      case SELLER_FILE_SUBMITTED:
        return notice.params.fileKind === 'identity-change'
          ? t.rich('kind.seller-identity-changed', { strong })
          : t.rich('kind.seller-application-submitted', { strong });
      case PRICE_HOLD_OPENED:
        return t.rich('kind.price-hold-opened', {
          strong,
          direction: notice.params.direction ?? 'other',
        });
      case DELIVERY_FALLBACK_OVER_CAP:
        return t.rich('kind.delivery-fallback-over-cap', { strong });
      case PLATFORM_IMPORT_FINISHED:
        return t.rich('kind.platform-import-finished', {
          strong,
          outcome: notice.params.outcome ?? 'completed',
        });
      case REVIEW_HELD:
        return t.rich('kind.review-held', { strong });
      case REVIEW_REPORTED:
        return t.rich('kind.review-reported', { strong });
      case SELLER_REVIEW_ALERT:
        return t.rich('kind.seller-review-alert', {
          strong,
          // ICU selectors cannot hold a hyphen.
          alert:
            notice.params.alert === 'arrival-problems'
              ? 'arrivals'
              : (notice.params.alert ?? 'other'),
        });
      case SELLER_REFUND_LIMIT_REACHED:
        return t.rich('kind.seller-refund-limit-reached', {
          strong,
          limit: notice.params.limit ?? 'other',
        });
      case ASSISTANT_SPEND_CAP_REACHED:
        return t.rich('kind.assistant-spend-cap-reached', {
          strong,
          cap: notice.params.cap ?? 'other',
        });
      case AI_IN_HOUSE_ROLLED_BACK:
        return t.rich('kind.ai-in-house-rolled-back', {
          strong,
          task: notice.params.task ?? 'other',
          stage: notice.params.stage ?? 'other',
          reason: notice.params.reason ?? 'other',
        });
      case LANGUAGE_TURNED_OFF:
        return t.rich('kind.language-turned-off', {
          strong,
          language: notice.params.language ?? 'other',
        });
      case PAGE_SCHEDULE_ALERT:
        return t.rich('kind.page-schedule-alert', {
          strong,
          alert: notice.params.alert ?? 'other',
        });
      case OFFER_QUEUE_BACKLOG:
        return t.rich('kind.offer-queue-backlog', {
          strong,
          reason: notice.params.reason ?? 'other',
          count: notice.params.count ?? 0,
          hours: notice.params.hours ?? 0,
        });
      default:
        if (SYSTEM_REQUEST_OVERDUE_KINDS.has(notice.kind)) {
          return t.rich('kind.system-request-overdue', {
            strong,
            number: notice.params.number ?? 0,
            ageDays: notice.params.ageDays ?? 0,
          });
        }
        return t('kind.other');
    }
  }

  function toItem(notice: AdminNotice, now: number): NoticeItem {
    const look =
      LOOK[notice.kind] ??
      (SYSTEM_REQUEST_OVERDUE_KINDS.has(notice.kind) ? OVERDUE_LOOK : UNKNOWN_LOOK);
    return {
      id: notice.id,
      href: hrefOf(notice),
      // No names on admin notices (v1): the kind's icon stands in for the avatar.
      ownerName: null,
      icon: look.icon,
      tone: look.tone,
      message: message(notice),
      time: format.relativeTime(new Date(notice.createdAt), now),
      dateTime: notice.createdAt,
      category: t(`category.${look.category}`),
      read: notice.read,
    };
  }

  const unread = feed.unread;
  return (
    <NoticeCenter
      feed={feed}
      toItem={toItem}
      onOpenItem={(item, event) => void openItem(item, event)}
      labels={{
        bell: unread > 0 ? t('bell-unread', { count: unread }) : t('bell'),
        enableSound: t('enable-sound'),
        title: t('title'),
        close: t('close'),
        filters: t('filters'),
        unread: t('filter.unread'),
        read: t('filter.read'),
        all: t('filter.all'),
        unreadCount: t('unread-count', { count: unread }),
        soundOn: t('sound-on'),
        soundOff: t('sound-off'),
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
  );
}
