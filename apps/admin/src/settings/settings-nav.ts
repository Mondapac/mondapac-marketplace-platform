import type { IconName, PaletteSettingSpec } from '@mondapac/ui';
import {
  DELIVERY_MANAGE_PERMISSION,
  DELIVERY_VIEW_PERMISSION,
} from '../delivery-settings/types.ts';
import {
  SETTINGS_MANAGE_PERMISSION as DELETION_MANAGE_PERMISSION,
  SETTINGS_VIEW_PERMISSION as DELETION_VIEW_PERMISSION,
} from '../account-deletion/types.ts';
import { FLEET_MANAGE_PERMISSION, FLEET_VIEW_PERMISSION } from '../fleet-selection/types.ts';
import { SETTINGS_MANAGE, SETTINGS_VIEW } from '../wallet/types.ts';
import { ASSISTANT_MANAGE_PERMISSION, ASSISTANT_VIEW_PERMISSION } from './assistant-types.ts';
import {
  SETTINGS_MANAGE_PERMISSION as LISTS_MANAGE_PERMISSION,
  SETTINGS_VIEW_PERMISSION as LISTS_VIEW_PERMISSION,
} from '../lists-settings/types.ts';
import { LANGUAGES_MANAGE_PERMISSION, LANGUAGES_VIEW_PERMISSION } from '../languages/types.ts';
import { AREAS_EDIT_PERMISSION, AREAS_VIEW_PERMISSION } from '../service-area-names/types.ts';
import { OWN_AMOUNTS_HREF } from '../free-delivery-list/types.ts';
import {
  PROMOTIONS_MANAGE,
  PROMOTIONS_SETTINGS_MANAGE,
  PROMOTIONS_SETTINGS_VIEW,
} from '../promotions-settings/types.ts';
import {
  TAX_SETTINGS_HREF,
  TAX_SETTINGS_MANAGE_PERMISSION,
  TAX_SETTINGS_VIEW_PERMISSION,
} from '../tax/settings-types.ts';
import {
  COMMISSION_HREF,
  COMMISSION_MANAGE_PERMISSION,
  COMMISSION_VIEW_PERMISSION,
} from '../commission-settings/types.ts';
import {
  LAW_RULES_HREF,
  LAW_RULES_MANAGE_PERMISSION,
  LAW_RULES_VIEW_PERMISSION,
} from '../tax/law-rules-types.ts';
import {
  ANSWERS_HREF,
  ANSWERS_MANAGE_PERMISSION,
  ANSWERS_VIEW_PERMISSION,
} from '../tax/answers-types.ts';
import { TAX_MANAGE_PERMISSION, TAX_RATES_HREF, TAX_VIEW_PERMISSION } from '../tax/types.ts';
import {
  REFUND_LIMITS_MANAGE_PERMISSION,
  REFUND_LIMITS_VIEW_PERMISSION,
} from '../refund-limits/types.ts';
import {
  PAYMENT_WINDOW_MANAGE_PERMISSION,
  PAYMENT_WINDOW_VIEW_PERMISSION,
} from '../payment-window/types.ts';
import {
  SHIP_TO_RETENTION_MANAGE_PERMISSION,
  SHIP_TO_RETENTION_VIEW_PERMISSION,
} from '../ship-to-retention/types.ts';
import { AI_MANAGE_PERMISSION, AI_VIEW_PERMISSION } from '../ai-settings/types.ts';
import { MODELS_MANAGE_PERMISSION, MODELS_VIEW_PERMISSION } from '../ai-models/types.ts';
import { GATEWAY_MANAGE_PERMISSION, GATEWAY_VIEW_PERMISSION } from '../ai-gateway/types.ts';
import { POLICY_MANAGE_PERMISSION, POLICY_VIEW_PERMISSION } from '../system-requests/types.ts';
import {
  OFFER_REVIEW_MANAGE_PERMISSION,
  OFFER_REVIEW_VIEW_PERMISSION,
} from '../offer-review-settings/types.ts';
import { MENU_PUBLISH_PERMISSION, MENU_READ_PERMISSION } from '../content/mega-menus/menu-types.ts';
import {
  FOOD_DATA_MANAGE_PERMISSION,
  FOOD_DATA_VIEW_PERMISSION,
} from '../food-data-settings/types.ts';
import {
  BUYER_SIGN_IN_HREF,
  SIGN_IN_METHODS_MANAGE_PERMISSION,
  SIGN_IN_METHODS_VIEW_PERMISSION,
} from '../buyer-sign-in/types.ts';
import {
  EMERGENCY_STOP_HREF,
  EMERGENCY_STOP_PERMISSION,
} from '../offer-review-emergency-stop/types.ts';
import { PHOTO_CUTOUT_PERMISSION, PHOTO_STUDIO_HREF } from '../photo-cutout/types.ts';
import {
  ORDER_ACCEPTANCE_MANAGE_PERMISSION,
  ORDER_ACCEPTANCE_VIEW_PERMISSION,
} from '../order-acceptance/types.ts';
import {
  ADMIN_ALERTS_HREF,
  ADMIN_ALERTS_MANAGE_PERMISSION,
  ADMIN_ALERTS_VIEW_PERMISSION,
  ORDER_ALERTS_HREF,
  ORDER_ALERTS_MANAGE_PERMISSION,
  ORDER_ALERTS_VIEW_PERMISSION,
} from '../alerts-settings/types.ts';
import {
  REVIEWS_SETTINGS_HREF,
  REVIEWS_SETTINGS_MANAGE_PERMISSION,
  REVIEWS_SETTINGS_VIEW_PERMISSION,
} from '../reviews-settings/types.ts';
import {
  BLOCKED_WORDS_HREF,
  CONTENT_MANAGE_PERMISSION,
  CONTENT_VIEW_PERMISSION,
} from '../blocked-words/types.ts';
import {
  SEARCH_SETTINGS_MANAGE_PERMISSION,
  SEARCH_SETTINGS_VIEW_PERMISSION,
  SITE_SEARCH_HREF,
} from '../site-search/types.ts';
import {
  SOCIAL_MEDIA_MANAGE_PERMISSION,
  SOCIAL_MEDIA_VIEW_PERMISSION,
} from '../social-media/types.ts';
import { LISTING_MANAGE_PERMISSION, LISTING_VIEW_PERMISSION } from '../storefront-listing/types.ts';
import { APPEARANCE_MANAGE_PERMISSION, APPEARANCE_VIEW_PERMISSION } from '../appearance/types.ts';
import {
  SELLER_SIGN_UP_HREF,
  SELLER_SIGN_UP_MANAGE_PERMISSION,
  SELLER_SIGN_UP_VIEW_PERMISSION,
} from '../seller-sign-up-setting/types.ts';
import {
  EMAIL_TEXTS_EDIT,
  EMAIL_TEXTS_PUBLISH,
  EMAIL_TEXTS_VIEW,
  EMAILS_HREF,
} from '../mail-texts/types.ts';
import { SEO_EDIT_PERMISSION, SEO_VIEW_PERMISSION } from '../seo/types.ts';
import { SUPPORT_MANAGE_PERMISSION, SUPPORT_VIEW_PERMISSION } from './types.ts';
import {
  CONNECTIONS_HREF,
  CONNECTIONS_MANAGE_PERMISSION,
  CONNECTIONS_VIEW_PERMISSION,
} from '../connections/types.ts';
import { EMAIL_SENDING_CODE, EMAIL_SENDING_HREF } from '../email-sending/types.ts';
import {
  BUSINESS_DETAILS_HREF,
  BUSINESS_DETAILS_MANAGE_PERMISSION,
  BUSINESS_DETAILS_VIEW_PERMISSION,
} from '../business-details/types.ts';

// The one map of the admin Settings pages (settings UX design, hub and roles sections). The hub,
// the settings sub-navigation and the sidebar's single Settings item all read it, so they can
// never disagree; the search of a later package reads it too. Pages of a phase that has not shipped
// are absent, not disabled. Filtering is presentation only: the server authorises every route.
// Groups follow the settings navigation design (21 Nov 2026, option A): small task groups, most
// used first, team and access last. A group holds at most five pages; a sixth splits the group.

export interface SettingsLink {
  readonly id: string;
  /** Message key of the link's label (also its entry in the sub-navigation). */
  readonly labelKey: string;
  /**
   * Message key of extra comma-separated search words for the page itself, such as its former
   * name ("Review policy" still finds "Approval rules").
   */
  readonly keywordsKey?: string;
  /** Message key of the one-line description under the link on the hub. */
  readonly descriptionKey?: string;
  readonly href: string;
  /** The page shows with any one of these. */
  readonly view: readonly string[];
  /** Holding a view key but none of these makes the page "View only". */
  readonly manage: readonly string[];
}

export interface SettingsGroup {
  readonly id: string;
  readonly labelKey: string;
  readonly icon: IconName;
  readonly links: readonly SettingsLink[];
}

export const settingsGroups: readonly SettingsGroup[] = [
  {
    id: 'general',
    labelKey: 'settings.hub.group.general',
    icon: 'sliders',
    links: [
      {
        id: 'support',
        labelKey: 'settings.hub.link.support',
        descriptionKey: 'settings.hub.about.support',
        href: '/settings/support',
        view: [SUPPORT_VIEW_PERMISSION],
        manage: [SUPPORT_MANAGE_PERMISSION],
      },
      {
        id: 'service-areas',
        labelKey: 'settings.hub.link.service-areas',
        descriptionKey: 'settings.hub.about.service-areas',
        href: '/settings/service-areas',
        view: [AREAS_VIEW_PERMISSION],
        manage: [AREAS_EDIT_PERMISSION],
      },
      {
        id: 'languages',
        labelKey: 'settings.hub.link.languages',
        descriptionKey: 'settings.hub.about.languages',
        keywordsKey: 'settings.hub.words.languages',
        href: '/settings/languages',
        view: [LANGUAGES_VIEW_PERMISSION],
        manage: [LANGUAGES_MANAGE_PERMISSION],
      },
      {
        id: 'lists',
        labelKey: 'settings.hub.link.lists',
        descriptionKey: 'settings.hub.about.lists',
        keywordsKey: 'settings.hub.words.lists',
        href: '/settings/lists',
        view: [LISTS_VIEW_PERMISSION],
        manage: [LISTS_MANAGE_PERMISSION],
      },
      {
        // Footer management phase 4 (owner decision Q4): the one source of the company details.
        id: 'business-details',
        labelKey: 'settings.hub.link.business-details',
        descriptionKey: 'settings.hub.about.business-details',
        keywordsKey: 'settings.hub.words.business-details',
        href: BUSINESS_DETAILS_HREF,
        view: [BUSINESS_DETAILS_VIEW_PERMISSION],
        manage: [BUSINESS_DETAILS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'sellers',
    labelKey: 'settings.hub.group.sellers',
    icon: 'store',
    links: [
      {
        id: 'seller-sign-up',
        labelKey: 'settings.hub.link.seller-sign-up',
        descriptionKey: 'settings.hub.about.seller-sign-up',
        keywordsKey: 'settings.hub.words.seller-sign-up',
        href: SELLER_SIGN_UP_HREF,
        view: [SELLER_SIGN_UP_VIEW_PERMISSION],
        manage: [SELLER_SIGN_UP_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'orders',
    labelKey: 'settings.hub.group.orders',
    icon: 'receipt',
    links: [
      {
        id: 'order-acceptance',
        labelKey: 'settings.hub.link.order-acceptance',
        descriptionKey: 'settings.hub.about.order-acceptance',
        keywordsKey: 'settings.hub.words.order-acceptance',
        href: '/settings/order-acceptance',
        view: [ORDER_ACCEPTANCE_VIEW_PERMISSION],
        manage: [ORDER_ACCEPTANCE_MANAGE_PERMISSION],
      },
      {
        id: 'payment-window',
        labelKey: 'settings.hub.link.payment-window',
        descriptionKey: 'settings.hub.about.payment-window',
        keywordsKey: 'settings.hub.words.payment-window',
        href: '/settings/payment-window',
        view: [PAYMENT_WINDOW_VIEW_PERMISSION],
        manage: [PAYMENT_WINDOW_MANAGE_PERMISSION],
      },
      {
        id: 'order-alerts',
        labelKey: 'settings.hub.link.order-alerts',
        descriptionKey: 'settings.hub.about.order-alerts',
        keywordsKey: 'settings.hub.words.order-alerts',
        href: ORDER_ALERTS_HREF,
        view: [ORDER_ALERTS_VIEW_PERMISSION],
        manage: [ORDER_ALERTS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'delivery',
    labelKey: 'settings.hub.group.delivery',
    icon: 'package',
    links: [
      {
        id: 'delivery',
        labelKey: 'settings.hub.link.delivery',
        descriptionKey: 'settings.hub.about.delivery',
        href: '/settings/delivery',
        view: [DELIVERY_VIEW_PERMISSION],
        manage: [DELIVERY_MANAGE_PERMISSION],
      },
      {
        id: 'fleets',
        labelKey: 'settings.hub.link.fleets',
        descriptionKey: 'settings.hub.about.fleets',
        href: '/settings/fleets',
        view: [FLEET_VIEW_PERMISSION],
        manage: [FLEET_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'catalogue',
    labelKey: 'settings.hub.group.catalogue',
    icon: 'list-checks',
    links: [
      {
        id: 'offer-review',
        labelKey: 'settings.hub.link.offer-review',
        descriptionKey: 'settings.hub.about.offer-review',
        keywordsKey: 'settings.hub.words.offer-review',
        href: '/settings/offer-review',
        view: [OFFER_REVIEW_VIEW_PERMISSION],
        manage: [OFFER_REVIEW_MANAGE_PERMISSION],
      },
      {
        id: 'emergency-stop',
        labelKey: 'settings.hub.link.emergency-stop',
        descriptionKey: 'settings.hub.about.emergency-stop',
        keywordsKey: 'settings.hub.words.emergency-stop',
        href: EMERGENCY_STOP_HREF,
        view: [OFFER_REVIEW_VIEW_PERMISSION, EMERGENCY_STOP_PERMISSION],
        manage: [EMERGENCY_STOP_PERMISSION],
      },
      {
        id: 'reviews',
        labelKey: 'settings.hub.link.reviews',
        descriptionKey: 'settings.hub.about.reviews',
        keywordsKey: 'settings.hub.words.reviews',
        href: REVIEWS_SETTINGS_HREF,
        view: [REVIEWS_SETTINGS_VIEW_PERMISSION],
        manage: [REVIEWS_SETTINGS_MANAGE_PERMISSION],
      },
      {
        id: 'blocked-words',
        labelKey: 'settings.hub.link.blocked-words',
        descriptionKey: 'settings.hub.about.blocked-words',
        keywordsKey: 'settings.hub.words.blocked-words',
        href: BLOCKED_WORDS_HREF,
        view: [CONTENT_VIEW_PERMISSION],
        manage: [CONTENT_MANAGE_PERMISSION],
      },
      {
        id: 'photo-studio',
        labelKey: 'settings.hub.link.photo-studio',
        descriptionKey: 'settings.hub.about.photo-studio',
        keywordsKey: 'settings.hub.words.photo-studio',
        href: PHOTO_STUDIO_HREF,
        view: [PHOTO_CUTOUT_PERMISSION],
        manage: [PHOTO_CUTOUT_PERMISSION],
      },
    ],
  },
  {
    id: 'food',
    labelKey: 'settings.hub.group.food',
    icon: 'clipboard',
    links: [
      {
        id: 'food-data',
        labelKey: 'settings.hub.link.food-data',
        descriptionKey: 'settings.hub.about.food-data',
        keywordsKey: 'settings.hub.words.food-data',
        href: '/settings/food-data',
        view: [FOOD_DATA_VIEW_PERMISSION],
        manage: [FOOD_DATA_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'storefront',
    labelKey: 'settings.hub.group.storefront',
    icon: 'store',
    links: [
      {
        id: 'appearance',
        labelKey: 'settings.hub.link.appearance',
        descriptionKey: 'settings.hub.about.appearance',
        keywordsKey: 'settings.hub.words.appearance',
        href: '/settings/storefront/appearance',
        view: [APPEARANCE_VIEW_PERMISSION, LISTING_VIEW_PERMISSION],
        manage: [APPEARANCE_MANAGE_PERMISSION, LISTING_MANAGE_PERMISSION],
      },
      {
        id: 'seo',
        labelKey: 'settings.hub.link.seo',
        descriptionKey: 'settings.hub.about.seo',
        keywordsKey: 'settings.hub.words.seo',
        href: '/settings/storefront/seo',
        view: [SEO_VIEW_PERMISSION],
        manage: [SEO_EDIT_PERMISSION],
      },
      {
        id: 'mega-menu',
        labelKey: 'settings.hub.link.mega-menu',
        descriptionKey: 'settings.hub.about.mega-menu',
        keywordsKey: 'settings.hub.words.mega-menu',
        href: '/settings/storefront/mega-menu',
        view: [MENU_READ_PERMISSION],
        manage: [MENU_PUBLISH_PERMISSION],
      },
      {
        id: 'social-media',
        labelKey: 'settings.hub.link.social-media',
        descriptionKey: 'settings.hub.about.social-media',
        keywordsKey: 'settings.hub.words.social-media',
        href: '/settings/storefront/social-media',
        view: [SOCIAL_MEDIA_VIEW_PERMISSION],
        manage: [SOCIAL_MEDIA_MANAGE_PERMISSION],
      },
      {
        id: 'site-search',
        labelKey: 'settings.hub.link.site-search',
        descriptionKey: 'settings.hub.about.site-search',
        keywordsKey: 'settings.hub.words.site-search',
        href: SITE_SEARCH_HREF,
        view: [SEARCH_SETTINGS_VIEW_PERMISSION],
        manage: [SEARCH_SETTINGS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'buyers',
    labelKey: 'settings.hub.group.buyers',
    icon: 'user',
    links: [
      {
        id: 'buyer-sign-in',
        labelKey: 'settings.hub.link.buyer-sign-in',
        descriptionKey: 'settings.hub.about.buyer-sign-in',
        keywordsKey: 'settings.hub.words.buyer-sign-in',
        href: BUYER_SIGN_IN_HREF,
        view: [SIGN_IN_METHODS_VIEW_PERMISSION],
        manage: [SIGN_IN_METHODS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'money',
    labelKey: 'settings.hub.group.money',
    icon: 'wallet',
    links: [
      {
        id: 'commission-payouts',
        labelKey: 'settings.hub.link.commission-payouts',
        descriptionKey: 'settings.hub.about.commission-payouts',
        keywordsKey: 'settings.hub.words.commission-payouts',
        href: COMMISSION_HREF,
        view: [COMMISSION_VIEW_PERMISSION],
        manage: [COMMISSION_MANAGE_PERMISSION],
      },
      {
        id: 'wallet',
        labelKey: 'settings.hub.link.wallet',
        descriptionKey: 'settings.hub.about.wallet',
        keywordsKey: 'settings.hub.words.wallet',
        href: '/settings/wallet',
        view: [SETTINGS_VIEW],
        manage: [SETTINGS_MANAGE],
      },
      {
        id: 'refund-limits',
        labelKey: 'settings.hub.link.refund-limits',
        descriptionKey: 'settings.hub.about.refund-limits',
        keywordsKey: 'settings.hub.words.refund-limits',
        href: '/settings/refund-limits',
        view: [REFUND_LIMITS_VIEW_PERMISSION],
        manage: [REFUND_LIMITS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'law',
    labelKey: 'settings.hub.group.law',
    icon: 'file',
    links: [
      {
        id: 'tax-settings',
        labelKey: 'settings.hub.link.tax-settings',
        descriptionKey: 'settings.hub.about.tax-settings',
        keywordsKey: 'settings.hub.words.tax-settings',
        href: TAX_SETTINGS_HREF,
        view: [TAX_SETTINGS_VIEW_PERMISSION],
        manage: [TAX_SETTINGS_MANAGE_PERMISSION],
      },
      {
        id: 'tax-rates',
        labelKey: 'settings.hub.link.tax-rates',
        descriptionKey: 'settings.hub.about.tax-rates',
        keywordsKey: 'settings.hub.words.tax-rates',
        href: TAX_RATES_HREF,
        view: [TAX_VIEW_PERMISSION],
        manage: [TAX_MANAGE_PERMISSION],
      },
      {
        id: 'law-rules',
        labelKey: 'settings.hub.link.law-rules',
        descriptionKey: 'settings.hub.about.law-rules',
        keywordsKey: 'settings.hub.words.law-rules',
        href: LAW_RULES_HREF,
        view: [LAW_RULES_VIEW_PERMISSION],
        manage: [LAW_RULES_MANAGE_PERMISSION],
      },
      {
        id: 'tax-answers',
        labelKey: 'settings.hub.link.tax-answers',
        descriptionKey: 'settings.hub.about.tax-answers',
        keywordsKey: 'settings.hub.words.tax-answers',
        href: ANSWERS_HREF,
        view: [ANSWERS_VIEW_PERMISSION],
        manage: [ANSWERS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'marketing',
    labelKey: 'settings.hub.group.marketing',
    icon: 'tag',
    links: [
      {
        id: 'promotions',
        labelKey: 'settings.hub.link.promotions',
        descriptionKey: 'settings.hub.about.promotions',
        keywordsKey: 'settings.hub.words.promotions',
        href: '/settings/promotions',
        view: [PROMOTIONS_SETTINGS_VIEW],
        manage: [PROMOTIONS_SETTINGS_MANAGE],
      },
      {
        id: 'free-delivery-areas',
        labelKey: 'settings.hub.link.free-delivery-areas',
        descriptionKey: 'settings.hub.about.free-delivery-areas',
        keywordsKey: 'settings.hub.words.free-delivery-areas',
        href: OWN_AMOUNTS_HREF.areas,
        view: [PROMOTIONS_MANAGE],
        manage: [PROMOTIONS_MANAGE],
      },
    ],
  },
  {
    id: 'messages',
    labelKey: 'settings.hub.group.messages',
    icon: 'mail',
    links: [
      {
        id: 'emails',
        labelKey: 'settings.hub.link.emails',
        descriptionKey: 'settings.hub.about.emails',
        keywordsKey: 'settings.hub.words.emails',
        href: EMAILS_HREF,
        view: [EMAIL_TEXTS_VIEW],
        manage: [EMAIL_TEXTS_EDIT, EMAIL_TEXTS_PUBLISH],
      },
    ],
  },
  {
    id: 'ai',
    labelKey: 'settings.hub.group.ai',
    icon: 'zap',
    links: [
      {
        id: 'assistant',
        labelKey: 'settings.hub.link.assistant',
        descriptionKey: 'settings.hub.about.assistant',
        keywordsKey: 'settings.hub.words.assistant',
        href: '/settings/assistant',
        view: [ASSISTANT_VIEW_PERMISSION],
        manage: [ASSISTANT_MANAGE_PERMISSION],
      },
      {
        id: 'seller-assistant',
        labelKey: 'settings.hub.link.seller-assistant',
        descriptionKey: 'settings.hub.about.seller-assistant',
        keywordsKey: 'settings.hub.words.seller-assistant',
        href: '/settings/seller-assistant',
        view: [ASSISTANT_VIEW_PERMISSION],
        manage: [ASSISTANT_MANAGE_PERMISSION],
      },
      {
        id: 'ai',
        labelKey: 'settings.hub.link.ai',
        descriptionKey: 'settings.hub.about.ai',
        keywordsKey: 'settings.hub.words.ai',
        href: '/settings/ai',
        view: [AI_VIEW_PERMISSION],
        manage: [AI_MANAGE_PERMISSION],
      },
      {
        id: 'ai-gateway',
        labelKey: 'settings.hub.link.ai-gateway',
        descriptionKey: 'settings.hub.about.ai-gateway',
        keywordsKey: 'settings.hub.words.ai-gateway',
        href: '/settings/ai-gateway',
        view: [GATEWAY_VIEW_PERMISSION],
        manage: [GATEWAY_MANAGE_PERMISSION],
      },
      {
        id: 'ai-models',
        labelKey: 'settings.hub.link.ai-models',
        descriptionKey: 'settings.hub.about.ai-models',
        keywordsKey: 'settings.hub.words.ai-models',
        href: '/settings/ai-models',
        view: [MODELS_VIEW_PERMISSION],
        manage: [MODELS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'integrations',
    labelKey: 'settings.hub.group.integrations',
    icon: 'link',
    links: [
      {
        id: 'connections',
        labelKey: 'settings.hub.link.connections',
        descriptionKey: 'settings.hub.about.connections',
        keywordsKey: 'settings.hub.words.connections',
        href: CONNECTIONS_HREF,
        view: [CONNECTIONS_VIEW_PERMISSION],
        manage: [CONNECTIONS_MANAGE_PERMISSION],
      },
      {
        id: 'email-sending',
        labelKey: 'settings.hub.link.email-sending',
        descriptionKey: 'settings.hub.about.email-sending',
        keywordsKey: 'settings.hub.words.email-sending',
        href: EMAIL_SENDING_HREF,
        view: [CONNECTIONS_VIEW_PERMISSION],
        manage: [CONNECTIONS_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'privacy',
    labelKey: 'settings.hub.group.privacy',
    icon: 'shield-check',
    links: [
      {
        id: 'account-deletion',
        labelKey: 'settings.hub.link.account-deletion',
        descriptionKey: 'settings.hub.about.account-deletion',
        href: '/settings/account-deletion',
        view: [DELETION_VIEW_PERMISSION],
        manage: [DELETION_MANAGE_PERMISSION],
      },
      {
        id: 'ship-to-retention',
        labelKey: 'settings.hub.link.ship-to-retention',
        descriptionKey: 'settings.hub.about.ship-to-retention',
        keywordsKey: 'settings.hub.words.ship-to-retention',
        href: '/settings/ship-to-retention',
        view: [SHIP_TO_RETENTION_VIEW_PERMISSION],
        manage: [SHIP_TO_RETENTION_MANAGE_PERMISSION],
      },
    ],
  },
  {
    id: 'people',
    labelKey: 'settings.hub.group.people',
    icon: 'users',
    links: [
      {
        id: 'admins',
        labelKey: 'settings.hub.link.admins',
        descriptionKey: 'settings.hub.about.admins',
        href: '/settings/admins',
        view: ['identity.admin-account.view'],
        manage: [
          'identity.admin-account.invite',
          'identity.admin-account.disable',
          'identity.admin-account.reset-second-factor',
          'identity.platform-role.assign',
        ],
      },
      {
        id: 'roles',
        labelKey: 'settings.hub.link.roles',
        descriptionKey: 'settings.hub.about.roles',
        href: '/settings/roles',
        view: ['identity.platform-role.view'],
        manage: [
          'identity.platform-role.create',
          'identity.platform-role.edit',
          'identity.platform-role.manage',
        ],
      },
      {
        id: 'review-policy',
        labelKey: 'settings.hub.link.review-policy',
        descriptionKey: 'settings.hub.about.review-policy',
        keywordsKey: 'settings.hub.words.review-policy',
        href: '/settings/review-policy',
        view: [POLICY_VIEW_PERMISSION],
        manage: [POLICY_MANAGE_PERMISSION],
      },
      {
        id: 'admin-alerts',
        labelKey: 'settings.hub.link.admin-alerts',
        descriptionKey: 'settings.hub.about.admin-alerts',
        keywordsKey: 'settings.hub.words.admin-alerts',
        href: ADMIN_ALERTS_HREF,
        view: [ADMIN_ALERTS_VIEW_PERMISSION],
        manage: [ADMIN_ALERTS_MANAGE_PERMISSION],
      },
    ],
  },
];

/** Every view key of every settings page: holding any one of them shows the sidebar's Settings. */
export const settingsViewKeys: readonly string[] = settingsGroups.flatMap((group) =>
  group.links.flatMap((link) => link.view),
);

export interface VisibleSettingsLink {
  readonly link: SettingsLink;
  /** The caller may open the page but change nothing on it. */
  readonly viewOnly: boolean;
}

export interface VisibleSettingsGroup {
  readonly group: SettingsGroup;
  readonly links: readonly VisibleSettingsLink[];
}

/** The groups and links the caller may open, in config order; a group without a link is left out. */
export function visibleSettings(keys: readonly string[]): readonly VisibleSettingsGroup[] {
  const held = new Set(keys);
  return settingsGroups.flatMap((group) => {
    const links = group.links
      .filter((link) => link.view.some((key) => held.has(key)))
      .map((link) => ({ link, viewOnly: !link.manage.some((key) => held.has(key)) }));
    return links.length === 0 ? [] : [{ group, links }];
  });
}

/** A link and the group it sits in, by link id. */
export function settingsLink(
  id: string,
): { readonly group: SettingsGroup; readonly link: SettingsLink } | undefined {
  for (const group of settingsGroups) {
    const link = group.links.find((candidate) => candidate.id === id);
    if (link !== undefined) return { group, link };
  }
  return undefined;
}

/**
 * The settings registry (command palette, package S5): one entry per findable setting, on a page
 * of the map above. An entry opens its page at `#setting-<id>`, and the page's `SettingRow` with
 * the same `settingId` scrolls to it, takes focus and is highlighted. An entry shows only when its
 * page does. A page that has not tagged the row yet still opens; only the highlight is missing.
 * Labels and search words live in the app's messages under `palette.setting`.
 */
export const settingEntries: readonly PaletteSettingSpec[] = [
  {
    id: 'food-buyer-display',
    pageId: 'food-data',
    labelKey: 'palette.setting.food-buyer-display',
    keywordsKey: 'palette.setting.food-buyer-display-words',
  },
  {
    id: 'buyer-sign-in-google',
    pageId: 'buyer-sign-in',
    labelKey: 'palette.setting.buyer-sign-in-google',
    keywordsKey: 'palette.setting.buyer-sign-in-google-words',
  },
  {
    id: 'buyer-sign-in-facebook',
    pageId: 'buyer-sign-in',
    labelKey: 'palette.setting.buyer-sign-in-facebook',
    keywordsKey: 'palette.setting.buyer-sign-in-facebook-words',
  },
  {
    id: 'seller-register-lookup',
    pageId: 'seller-sign-up',
    labelKey: 'palette.setting.seller-register-lookup',
    keywordsKey: 'palette.setting.seller-register-lookup-words',
  },
  {
    id: 'seller-application-reminders',
    pageId: 'seller-sign-up',
    labelKey: 'palette.setting.seller-application-reminders',
    keywordsKey: 'palette.setting.seller-application-reminders-words',
  },
  {
    id: EMAIL_SENDING_CODE,
    pageId: 'email-sending',
    labelKey: 'palette.setting.mail-sending-ses',
    keywordsKey: 'palette.setting.mail-sending-ses-words',
  },
  {
    id: 'support-email',
    pageId: 'support',
    labelKey: 'palette.setting.support-email',
    keywordsKey: 'palette.setting.support-email-words',
  },
  {
    id: 'assistant-enabled',
    pageId: 'assistant',
    labelKey: 'palette.setting.assistant-enabled',
    keywordsKey: 'palette.setting.assistant-enabled-words',
  },
  {
    id: 'assistant-audience',
    pageId: 'assistant',
    labelKey: 'palette.setting.assistant-audience',
    keywordsKey: 'palette.setting.assistant-audience-words',
  },
  {
    id: 'assistant-welcome',
    pageId: 'assistant',
    labelKey: 'palette.setting.assistant-welcome',
    keywordsKey: 'palette.setting.assistant-welcome-words',
  },
  {
    id: 'mega-menu-enabled',
    pageId: 'mega-menu',
    labelKey: 'palette.setting.mega-menu-enabled',
    keywordsKey: 'palette.setting.mega-menu-enabled-words',
  },
  {
    id: 'mega-menu-default',
    pageId: 'mega-menu',
    labelKey: 'palette.setting.mega-menu-default',
  },
  { id: 'delivery-methods', pageId: 'delivery', labelKey: 'palette.setting.delivery-methods' },
  { id: 'delivery-cutoff', pageId: 'delivery', labelKey: 'palette.setting.delivery-cutoff' },
  {
    id: 'delivery-margin',
    pageId: 'delivery',
    labelKey: 'palette.setting.delivery-margin',
    keywordsKey: 'palette.setting.delivery-margin-words',
  },
  {
    id: 'wallet-state',
    pageId: 'wallet',
    labelKey: 'palette.setting.wallet-state',
    keywordsKey: 'palette.setting.wallet-state-words',
  },
  {
    id: 'promotions-switch',
    pageId: 'promotions',
    labelKey: 'palette.setting.promotions-switch',
    keywordsKey: 'palette.setting.promotions-switch-words',
  },
  {
    id: 'type-approval-rule',
    pageId: 'review-policy',
    labelKey: 'palette.setting.type-approval-rule',
    keywordsKey: 'palette.setting.type-approval-rule-words',
  },
  { id: 'two-step', pageId: 'account-security', labelKey: 'palette.setting.two-step' },
];
