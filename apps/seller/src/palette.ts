import {
  buildPaletteEntries,
  type GoShortcut,
  type PaletteActionSpec,
  type PaletteEntry,
  type PaletteSettingsPage,
} from '@mondapac/ui';
import { sellerNav, sellerNavItems, type OpenBeforeApproval } from './nav.ts';
import { settingEntries, settingsGroups } from './settings/settings-nav.ts';
import { SOURCE_EDIT_PERMISSION } from './stock/types.ts';
import { TEAM_INVITE_PERMISSION } from './team/types.ts';

// The seller panel's command palette: what it can find, which pages a role starts with pinned and
// the "go to" shortcuts. Everything is filtered by the same permission rule as the menu and the
// settings hub (`permits`), so the three always agree; the server authorises every route.

/** Personal account pages: always allowed (own resources), found under "Account". */
const accountPages: readonly PaletteSettingsPage[] = [
  {
    id: 'account-profile',
    labelKey: 'account-menu.profile',
    href: '/account/profile',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
  {
    id: 'account-security',
    labelKey: 'account-menu.security',
    href: '/account/security',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
  {
    id: 'account-sessions',
    labelKey: 'account-menu.sessions',
    href: '/account/sessions',
    groupLabelKey: 'palette.group.account',
    groupIcon: 'user',
  },
];

/** A rejected seller is not offered Security, a waiting one is (as in the account menu). */
const rejectedAccountPages = accountPages.filter((page) => page.id !== 'account-security');

const settingsPages: readonly PaletteSettingsPage[] = [
  ...settingsGroups.flatMap((group) =>
    group.links.map((link) => ({
      id: link.id,
      labelKey: link.labelKey,
      href: link.href,
      view: link.view,
      groupLabelKey: group.labelKey,
      groupIcon: group.icon,
      rootLabelKey: 'nav.settings',
    })),
  ),
  ...accountPages,
];

export const sellerActions: readonly PaletteActionSpec[] = [
  {
    id: 'invite-member',
    labelKey: 'palette.action.invite-member',
    href: '/settings/team',
    icon: 'users',
    anyOf: [TEAM_INVITE_PERMISSION],
  },
  {
    id: 'add-stock-location',
    labelKey: 'palette.action.add-stock-location',
    href: '/settings/stock-locations',
    icon: 'map-pin',
    anyOf: [SOURCE_EDIT_PERMISSION],
  },
  {
    id: 'add-product',
    labelKey: 'palette.action.add-product',
    href: '/products/new',
    icon: 'package',
    anyOf: ['catalog.own-product.edit'],
  },
];

/**
 * Every page, setting and action the keys allow. Before approval the palette holds
 * the pages of the menu (`open`: what a waiting seller may prepare) and the account pages.
 */
export function sellerPaletteEntries(
  accessState: 'pending' | 'approved' | 'rejected',
  permissionKeys: readonly string[],
  label: (key: string) => string,
  open?: OpenBeforeApproval,
): readonly PaletteEntry[] {
  const approved = accessState === 'approved';
  return buildPaletteEntries({
    label,
    permissionKeys,
    navItems: sellerNavItems(accessState, permissionKeys, open),
    settingsPages: approved
      ? settingsPages
      : accessState === 'rejected'
        ? rejectedAccountPages
        : accountPages,
    settings: approved ? settingEntries : [],
    actions: approved ? sellerActions : [],
    groupLabelKeys: Object.fromEntries((sellerNav.groups ?? []).map((g) => [g.id, g.labelKey])),
  });
}

/** G then S opens Settings, G then O opens Orders; each only when the account may open it. */
export function sellerGoShortcuts(
  entries: readonly PaletteEntry[],
  label: (key: string) => string,
): readonly GoShortcut[] {
  const href = (id: string) => entries.find((entry) => entry.id === id)?.href;
  const shortcuts: GoShortcut[] = [];
  const settings = href('page:s_settings');
  if (settings !== undefined) {
    shortcuts.push({
      id: 'go-settings',
      keys: ['g', 's'],
      href: settings,
      label: label('palette.shortcuts.go-settings'),
    });
  }
  const orders = href('page:s_orders');
  if (orders !== undefined) {
    shortcuts.push({
      id: 'go-orders',
      keys: ['g', 'o'],
      href: orders,
      label: label('palette.shortcuts.go-orders'),
    });
  }
  return shortcuts;
}
