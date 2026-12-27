import type { IconName, PaletteSettingSpec } from '@mondapac/ui';
import {
  CERTIFICATE_MANAGE_PERMISSION,
  CERTIFICATE_VIEW_PERMISSION,
  CERTIFICATES_PATH,
} from '../certificates/types.ts';
import { GST_STATUS_HREF, GST_STATUS_PERMISSION } from '../gst-status/types.ts';
import {
  ORDER_ALERTS_DEVICE_PERMISSION,
  ORDER_ALERTS_EDIT_PERMISSION,
  ORDER_ALERTS_HREF,
} from '../order-alerts/types.ts';
import { SELLER_TERMS_HREF, TERMS_ACCEPT_PERMISSION } from '../seller-terms/types.ts';
import {
  STORE_HOURS_HREF,
  STORE_HOURS_MANAGE_PERMISSION,
  STORE_HOURS_VIEW_PERMISSION,
} from '../store-hours/types.ts';
import { SOURCE_EDIT_PERMISSION, STOCK_VIEW_PERMISSION } from '../stock/types.ts';
import {
  STORE_PROFILE_EDIT_PERMISSION,
  STORE_PROFILE_VIEW_PERMISSION,
} from '../store-profile/types.ts';
import {
  TEAM_ASSIGN_PERMISSION,
  TEAM_INVITE_PERMISSION,
  TEAM_VIEW_PERMISSION,
} from '../team/types.ts';

// The one map of the seller Settings pages (settings UX design, hub section). The hub, the
// settings sub-navigation and the sidebar's single Settings item all read it, so they can never
// disagree. Pages of a phase that has not shipped are absent, not disabled (Delivery,
// Roles). Personal account pages (profile, two-step sign-in, sessions) are not
// settings cards: they live only in the account menu. Payout account is under Accounting in the
// main menu (menu design v2), Invite customers and Exclusive perks under Marketing (seller panel
// upgrade, john, 24 Dec 2026). Filtering is presentation only: the server authorises every route.

export interface SettingsLink {
  readonly id: string;
  /** Message key of the link's label (also its entry in the sub-navigation). */
  readonly labelKey: string;
  readonly href: string;
  /** The page shows with any one of these. */
  readonly view: readonly string[];
  /** Holding a view key but none of these makes the page "View only". */
  readonly manage: readonly string[];
  /**
   * The page also opens before the seller is approved (every other settings page sends such a
   * seller to the account setup). Certificates: a seller may send one with the application (FL1).
   */
  readonly beforeApproval?: boolean;
}

export interface SettingsGroup {
  readonly id: string;
  readonly labelKey: string;
  readonly icon: IconName;
  readonly links: readonly SettingsLink[];
}

export const settingsGroups: readonly SettingsGroup[] = [
  {
    id: 'store',
    labelKey: 'settings.hub.group.store',
    icon: 'store',
    links: [
      {
        id: 'store-profile',
        labelKey: 'settings.hub.link.store-profile',
        href: '/settings/store-profile',
        view: [STORE_PROFILE_VIEW_PERMISSION],
        manage: [STORE_PROFILE_EDIT_PERMISSION],
      },
      {
        // Absent while the Market's switch is off: the session then lacks both keys (R18).
        id: 'store-hours',
        labelKey: 'settings.hub.link.store-hours',
        href: STORE_HOURS_HREF,
        view: [STORE_HOURS_VIEW_PERMISSION],
        manage: [STORE_HOURS_MANAGE_PERMISSION],
      },
      {
        id: 'stock-locations',
        labelKey: 'settings.hub.link.stock-locations',
        href: '/settings/stock-locations',
        view: [STOCK_VIEW_PERMISSION],
        manage: [SOURCE_EDIT_PERMISSION],
      },
      {
        // Never "View only": who sees orders sets the sound of the device in front of them.
        id: 'order-alerts',
        labelKey: 'settings.hub.link.order-alerts',
        href: ORDER_ALERTS_HREF,
        view: [ORDER_ALERTS_DEVICE_PERMISSION, ORDER_ALERTS_EDIT_PERMISSION],
        manage: [ORDER_ALERTS_DEVICE_PERMISSION, ORDER_ALERTS_EDIT_PERMISSION],
      },
      {
        // Set once a year, so under Settings (seller certificates design section 3, Q1).
        id: 'certificates',
        labelKey: 'settings.hub.link.certificates',
        href: CERTIFICATES_PATH,
        view: [CERTIFICATE_VIEW_PERMISSION],
        manage: [CERTIFICATE_MANAGE_PERMISSION],
        beforeApproval: true,
      },
      {
        // The owner's own key: nobody else has the page (Home tells them whom to ask).
        id: 'seller-terms',
        labelKey: 'settings.hub.link.seller-terms',
        href: SELLER_TERMS_HREF,
        view: [TERMS_ACCEPT_PERMISSION],
        manage: [TERMS_ACCEPT_PERMISSION],
      },
      {
        // The owner reports a change; before the approval the answer is part of the application.
        id: 'gst-status',
        labelKey: 'settings.hub.link.gst-status',
        href: GST_STATUS_HREF,
        view: [GST_STATUS_PERMISSION],
        manage: [GST_STATUS_PERMISSION],
      },
    ],
  },
  {
    id: 'team',
    labelKey: 'settings.hub.group.team',
    icon: 'users',
    links: [
      {
        id: 'team',
        labelKey: 'settings.hub.link.team',
        href: '/settings/team',
        view: [TEAM_VIEW_PERMISSION],
        manage: [TEAM_INVITE_PERMISSION, TEAM_ASSIGN_PERMISSION],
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
  { id: 'store-name', pageId: 'store-profile', labelKey: 'palette.setting.store-name' },
  { id: 'store-logo', pageId: 'store-profile', labelKey: 'palette.setting.store-logo' },
  { id: 'store-banner', pageId: 'store-profile', labelKey: 'palette.setting.store-banner' },
  {
    id: 'store-hours-own',
    pageId: 'store-hours',
    labelKey: 'palette.setting.store-hours-own',
    keywordsKey: 'palette.setting.store-hours-own-words',
  },
  {
    id: 'stock-locations',
    pageId: 'stock-locations',
    labelKey: 'palette.setting.stock-locations',
    keywordsKey: 'palette.setting.stock-locations-words',
  },
  {
    id: 'order-alerts-repeat',
    pageId: 'order-alerts',
    labelKey: 'palette.setting.order-alerts-repeat',
    keywordsKey: 'palette.setting.order-alerts-repeat-words',
  },
  {
    id: 'order-alerts-device',
    pageId: 'order-alerts',
    labelKey: 'palette.setting.order-alerts-device',
    keywordsKey: 'palette.setting.order-alerts-device-words',
  },
  { id: 'team-members', pageId: 'team', labelKey: 'palette.setting.team-members' },
  {
    id: 'certificates',
    pageId: 'certificates',
    labelKey: 'palette.setting.certificates',
    keywordsKey: 'palette.setting.certificates-words',
  },
  {
    id: 'seller-terms',
    pageId: 'seller-terms',
    labelKey: 'palette.setting.seller-terms',
    keywordsKey: 'palette.setting.seller-terms-words',
  },
  {
    id: 'gst-status',
    pageId: 'gst-status',
    labelKey: 'palette.setting.gst-status',
    keywordsKey: 'palette.setting.gst-status-words',
  },
];
