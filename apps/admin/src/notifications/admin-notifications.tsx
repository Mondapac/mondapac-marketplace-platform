'use client';

import { withReturnTo } from '@mondapac/panel-server/return-to';
import {
  ADMIN_POLL_MILLISECONDS,
  createChime,
  NoticeCenter,
  useNoticeFeed,
  type Chime,
  type IconName,
  type NoticeItem,
  type NoticeProblem,
  type NoticeTone,
} from '@mondapac/ui';
import { platformLanguage } from '@mondapac/ui/languages';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { onSellerMap } from '../seller-map/leave-map.tsx';
import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { BUYER_SIGN_IN_HREF } from '../buyer-sign-in/types.ts';
import { connectionService } from '../connections/services.ts';
import { connectionHref, CONNECTIONS_HREF } from '../connections/types.ts';
import { EMAIL_SENDING_HREF } from '../email-sending/types.ts';
import { emailOfTextHref, EMAILS_HREF } from '../mail-texts/types.ts';
import { COMMISSION_HREF } from '../commission-settings/types.ts';
import { languageName } from '../shared/intl.ts';
import { usePanelFormat } from '../shared/use-panel-format.ts';
import {
  AI_IN_HOUSE_ROLLED_BACK,
  ASSISTANT_SPEND_CAP_REACHED,
  CERTIFICATE_SUBMITTED,
  CONNECTION_CHANGED,
  DELIVERY_FALLBACK_OVER_CAP,
  LANGUAGE_TURNED_OFF,
  LAW_RULE_RISK,
  MAIL_DELIVERY_PROBLEM,
  MAIL_TEXT_CHANGED,
  OFFER_QUEUE_BACKLOG,
  PAGE_SCHEDULE_ALERT,
  SLIDER_ALERT,
  CAMPAIGN_BUDGET_ALERT,
  ORDER_CREDIT_STUCK,
  WALLET_BOOKS_MISMATCH,
  COMMISSION_CHANGE,
  SELLER_RATE_CHANGE,
  SELLER_SETTING_CHANGE,
  WALLET_LIMIT_CHANGED,
  CANCELS_HELD,
  PAYOUT_ACCOUNT_REPORTED,
  EMAIL_CODE_CAP,
  PLATFORM_IMPORT_FINISHED,
  PRICE_HOLD_OPENED,
  PRODUCT_REVISION_SUBMITTED,
  PUSH_DELIVERY_FAILING,
  REVIEW_HELD,
  REVIEW_REPORTED,
  SELLER_REVIEW_ALERT,
  SELLER_REFUND_LIMIT_REACHED,
  SELLER_FILE_SUBMITTED,
  SELLER_REINSTATED_HOLD_REMAINS,
  SYSTEM_REQUEST_OVERDUE_KINDS,
  LAUNCH_ALERTS,
  ringsOf,
  type AdminNotice,
} from './types.ts';
import { PUSH_SERVICES } from '../alerts-settings/push-delivery-types.ts';
import {
  ADMIN_ALERTS_HREF,
  kindsOf,
  ORDER_ALERTS_HREF,
  type AdminAlertsInForce,
} from '../alerts-settings/types.ts';
import { LAW_RULES_HREF } from '../tax/law-rules-types.ts';

/** One for the panel, not one per page: moving to another page neither cuts a ring nor asks again. */
let panelChime: Chime | undefined;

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
  [SELLER_REINSTATED_HOLD_REMAINS]: { icon: 'wallet', tone: 'attention', category: 'commission' },
  [DELIVERY_FALLBACK_OVER_CAP]: { icon: 'map-pin', tone: 'attention', category: 'delivery' },
  [PLATFORM_IMPORT_FINISHED]: { icon: 'package', tone: 'info', category: 'products' },
  [REVIEW_HELD]: { icon: 'star', tone: 'info', category: 'reviews' },
  [REVIEW_REPORTED]: { icon: 'star', tone: 'attention', category: 'reviews' },
  [SELLER_REVIEW_ALERT]: { icon: 'star', tone: 'attention', category: 'reviews' },
  [SELLER_REFUND_LIMIT_REACHED]: { icon: 'wallet', tone: 'attention', category: 'refunds' },
  [ASSISTANT_SPEND_CAP_REACHED]: { icon: 'wallet', tone: 'attention', category: 'assistant' },
  [OFFER_QUEUE_BACKLOG]: { icon: 'alert-circle', tone: 'attention', category: 'offer-queue' },
  [AI_IN_HOUSE_ROLLED_BACK]: { icon: 'alert-circle', tone: 'attention', category: 'ai-models' },
  [CONNECTION_CHANGED]: { icon: 'alert-circle', tone: 'attention', category: 'connections' },
  [LAW_RULE_RISK]: { icon: 'alert-circle', tone: 'attention', category: 'rules' },
  [LANGUAGE_TURNED_OFF]: { icon: 'alert-circle', tone: 'attention', category: 'languages' },
  [PAGE_SCHEDULE_ALERT]: { icon: 'alert-circle', tone: 'attention', category: 'pages' },
  [SLIDER_ALERT]: { icon: 'alert-circle', tone: 'attention', category: 'pages' },
  [COMMISSION_CHANGE]: { icon: 'wallet', tone: 'attention', category: 'commission' },
  [SELLER_RATE_CHANGE]: { icon: 'wallet', tone: 'attention', category: 'commission' },
  [SELLER_SETTING_CHANGE]: { icon: 'wallet', tone: 'attention', category: 'commission' },
  [MAIL_TEXT_CHANGED]: { icon: 'alert-circle', tone: 'attention', category: 'emails' },
  [CAMPAIGN_BUDGET_ALERT]: { icon: 'tag', tone: 'attention', category: 'campaigns' },
  [WALLET_BOOKS_MISMATCH]: { icon: 'wallet', tone: 'attention', category: 'wallet' },
  [WALLET_LIMIT_CHANGED]: { icon: 'wallet', tone: 'attention', category: 'wallet' },
  [PAYOUT_ACCOUNT_REPORTED]: { icon: 'alert-circle', tone: 'attention', category: 'sellers' },
  [CANCELS_HELD]: { icon: 'alert-circle', tone: 'attention', category: 'orders' },
  [EMAIL_CODE_CAP]: { icon: 'alert-circle', tone: 'attention', category: 'sign-in' },
  [ORDER_CREDIT_STUCK]: { icon: 'wallet', tone: 'attention', category: 'wallet' },
  [PUSH_DELIVERY_FAILING]: {
    icon: 'alert-circle',
    tone: 'attention',
    category: 'phone-notifications',
  },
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
    (notice.kind === SELLER_REFUND_LIMIT_REACHED ||
      notice.kind === SELLER_REINSTATED_HOLD_REMAINS ||
      notice.kind === SELLER_RATE_CHANGE ||
      notice.kind === SELLER_SETTING_CHANGE) &&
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
  if (
    notice.kind === SLIDER_ALERT &&
    notice.params.sliderId !== undefined &&
    UUID.test(notice.params.sliderId)
  ) {
    return `/content/sliders/${notice.params.sliderId}`;
  }
  if (
    notice.kind === CAMPAIGN_BUDGET_ALERT &&
    notice.params.campaignId !== undefined &&
    UUID.test(notice.params.campaignId)
  ) {
    return `/campaigns/${notice.params.campaignId}`;
  }
  if (notice.kind === PUSH_DELIVERY_FAILING) {
    const { service } = notice.params;
    const known = PUSH_SERVICES.some((name) => name === service);
    return known ? `${ORDER_ALERTS_HREF}#setting-push-delivery-${service}` : ORDER_ALERTS_HREF;
  }
  if (
    notice.kind === ORDER_CREDIT_STUCK &&
    notice.params.orderId !== undefined &&
    UUID.test(notice.params.orderId)
  ) {
    return `/orders/${notice.params.orderId}`;
  }
  if (notice.kind === LAW_RULE_RISK) return LAW_RULES_HREF;
  if (notice.kind === COMMISSION_CHANGE) return COMMISSION_HREF;
  if (notice.kind === WALLET_BOOKS_MISMATCH || notice.kind === WALLET_LIMIT_CHANGED) {
    return '/settings/wallet';
  }
  if (notice.kind === EMAIL_CODE_CAP) return BUYER_SIGN_IN_HREF;
  if (notice.kind === CONNECTION_CHANGED) {
    const known = connectionService(notice.params.service ?? '');
    return known === undefined ? CONNECTIONS_HREF : connectionHref(known.code);
  }
  if (notice.kind === MAIL_DELIVERY_PROBLEM) {
    return notice.params.problem === 'staff-address' ? '/settings/admins' : EMAIL_SENDING_HREF;
  }
  if (notice.kind === MAIL_TEXT_CHANGED) return emailOfTextHref(notice.params.textId);
  if (notice.kind === PAYOUT_ACCOUNT_REPORTED) {
    const { sellerId } = notice.params;
    return sellerId !== undefined && UUID.test(sellerId)
      ? `/payout-accounts/${sellerId}`
      : '/payout-accounts';
  }
  if (notice.kind === CANCELS_HELD) {
    const { cause, sellerId } = notice.params;
    return cause === 'store-hours' && sellerId !== undefined && UUID.test(sellerId)
      ? `/sellers/${sellerId}`
      : '/settings/order-acceptance';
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
 * The admin topbar's bell (in-app notifications package 3; panel sound phase 1): approval notices
 * for the queues the admin may work, polled every 60 s while the tab is visible or a sound is on,
 * and the drawer with its Unread / Read / All tabs and this device's sound settings. Urgent alerts
 * ring by default, a few times until they are seen; the rest ring only when switched on here. Which
 * are urgent, and how many times, comes from the Admin alerts settings with each page. A hidden
 * tab's poll does not count as the admin's activity, so an unattended admin is still signed out after the idle timeout; the panel then says that it cannot ring.
 */
export function AdminNotifications({
  csrfToken,
  alerts = LAUNCH_ALERTS,
  opensSettings = false,
}: {
  readonly csrfToken: string;
  readonly alerts?: AdminAlertsInForce;
  /** Whether the admin may open the Admin alerts settings: the drawer then links to them. */
  readonly opensSettings?: boolean;
}) {
  const t = useTranslations('notifications');
  const format = usePanelFormat();
  const locale = useLocale();
  const router = useRouter();
  const chime = useMemo(() => (panelChime ??= createChime()), []);
  // Each page brings a new object: only another choice makes new rings (they restart the polling).
  const { rings: times } = alerts;
  const urgent = alerts.urgent.join(',');
  const rings = useMemo(() => ringsOf({ urgent: kindsOf(urgent), rings: times }), [urgent, times]);
  const feed = useNoticeFeed<AdminNotice>({
    call: callApi,
    // A hidden tab goes on asking, but must not keep an unattended admin signed in.
    callInBackground: (path) => callApi('GET', path, undefined, undefined, undefined, true),
    base: BASE,
    csrfToken,
    pollMilliseconds: ADMIN_POLL_MILLISECONDS,
    storageName: STORAGE,
    rings,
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
    // The preview of an email needs the policy of its own page too.
    if (onSellerMap() || item.href.startsWith(EMAILS_HREF)) window.location.assign(item.href);
    else router.push(item.href);
  }

  /** The registry's own English name, else the name in the page's language; empty when unknown. */
  function languageOf(code: string | undefined): string {
    const language = platformLanguage(code);
    if (language === null) return '';
    return new Intl.Locale(locale).language === 'en'
      ? language.englishName
      : languageName(language.code, locale);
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
      case SELLER_REINSTATED_HOLD_REMAINS:
        return t.rich('kind.seller-reinstated-hold-remains', { strong });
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
          known: platformLanguage(notice.params.language) === null ? 'no' : 'yes',
          language: languageOf(notice.params.language),
        });
      case LAW_RULE_RISK:
        return t.rich('kind.law-rule-risk', {
          strong,
          // ICU select keys take no dash.
          rule: (notice.params.rule ?? 'other').replaceAll('-', '_'),
          decision: (notice.params.decision ?? 'scheduled').replaceAll('-', '_'),
        });
      case PAGE_SCHEDULE_ALERT:
        return t.rich('kind.page-schedule-alert', {
          strong,
          alert: notice.params.alert ?? 'other',
        });
      case SLIDER_ALERT:
        return t.rich('kind.slider-alert', {
          strong,
          // ICU select keys take no dash.
          alert: (notice.params.alert ?? 'other').replaceAll('-', '_'),
        });
      case CAMPAIGN_BUDGET_ALERT:
        return t.rich('kind.campaign-budget-alert', {
          strong,
          alert: (notice.params.alert ?? 'other').replaceAll('-', '_'),
        });
      case ORDER_CREDIT_STUCK:
        return t.rich('kind.order-credit-stuck', {
          strong,
          step: notice.params.step ?? 'refund',
        });
      case WALLET_BOOKS_MISMATCH:
        return t.rich('kind.wallet-books-mismatch', {
          strong,
          mismatches: notice.params.mismatches ?? 0,
        });
      case CONNECTION_CHANGED:
        return t.rich('kind.connection-changed', {
          strong,
          // ICU select keys take no dash.
          service: (notice.params.service ?? 'other').replaceAll('-', '_'),
          action: notice.params.action ?? 'other',
        });
      case WALLET_LIMIT_CHANGED:
        return t.rich('kind.wallet-limit-changed', {
          strong,
          // ICU select keys take no dash.
          setting: (notice.params.setting ?? 'other').replaceAll('-', '_'),
          news: notice.params.news ?? 'other',
        });
      case MAIL_DELIVERY_PROBLEM:
        return t.rich('kind.mail-delivery-problem', {
          strong,
          // ICU select keys take no dash.
          problem: (notice.params.problem ?? 'other').replaceAll('-', '_'),
        });
      case MAIL_TEXT_CHANGED:
        return t.rich('kind.mail-text-changed', {
          strong,
          // ICU select keys take no dash.
          action: (notice.params.action ?? 'other').replaceAll('-', '_'),
        });
      case SELLER_RATE_CHANGE:
        return t.rich('kind.seller-rate-change', {
          strong,
          decision: notice.params.decision ?? 'scheduled',
        });
      case COMMISSION_CHANGE:
      case SELLER_SETTING_CHANGE:
        return t.rich(
          `kind.${notice.kind === COMMISSION_CHANGE ? 'commission' : 'seller-setting'}-change`,
          {
            strong,
            decision: notice.params.decision ?? 'scheduled',
            // ICU select keys take no dash.
            setting: (notice.params.setting ?? 'other').replaceAll('-', '_'),
          },
        );
      case EMAIL_CODE_CAP:
        return t.rich('kind.email-code-cap', {
          strong,
          state: notice.params.share === 'popup' ? 'popup' : (notice.params.level ?? 'other'),
        });
      case PAYOUT_ACCOUNT_REPORTED:
        return t.rich('kind.payout-account-reported', {
          strong,
          news: (notice.params.news ?? 'other').replaceAll('-', '_'),
        });
      case CANCELS_HELD:
        return t.rich('kind.cancels-held', {
          strong,
          // ICU selectors cannot hold a hyphen.
          cause: (notice.params.cause ?? 'other').replaceAll('-', '_'),
        });
      case PUSH_DELIVERY_FAILING:
        return t.rich('kind.push-delivery-failing', {
          strong,
          service: notice.params.service ?? 'other',
          reason: notice.params.reason ?? 'other',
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

  const problem = (id: NoticeProblem) => ({
    title: t(`problem.${id}.title`),
    body: t(`problem.${id}.body`),
    action: t(`problem.${id}.action`),
  });

  const unread = feed.unread;
  return (
    <NoticeCenter
      feed={feed}
      toItem={toItem}
      onOpenItem={(item, event) => void openItem(item, event)}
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
          groups: {
            urgent: { label: t('sound.urgent.label'), help: t('sound.urgent.help', { times }) },
            sound: { label: t('sound.other.label'), help: t('sound.other.help') },
          },
          volume: {
            label: t('sound.volume.label'),
            normal: t('sound.volume.normal'),
            loud: t('sound.volume.loud'),
            maximum: t('sound.volume.maximum'),
          },
          deviceVolume: t('sound.device-volume'),
          test: t('sound.test'),
          page: opensSettings ? { href: ADMIN_ALERTS_HREF, label: t('sound.page') } : undefined,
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
  );
}
