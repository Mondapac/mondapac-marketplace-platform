import 'server-only';
import {
  AppShell,
  PaletteSearchButton,
  ShortcutsButton,
  PanelTools,
  PinButton,
  NAV_OPEN_COOKIE,
  NavBadgeProvider,
  SIDEBAR_COOKIE,
  Sidebar,
  buildSettingsMenuGroups,
  type SettingsMenu,
  type Crumb,
  THEME_COOKIE,
  navOpenGroups,
  navTrail,
  Topbar,
  panelToolsLabels,
  sidebarCollapsed,
  themeChoice,
  visibleNavItems,
} from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import { UserMenu } from '../auth/user-menu.tsx';
import { AdminHelpButton, AdminHelpPanel, AdminHelpProvider } from '../help/admin-help.tsx';
import { PanelKitWords } from '../i18n/kit-words.tsx';
import { languageChoice, readPanelLanguage } from '../i18n/panel-language.ts';
import { localZone } from '../shared/format.ts';
import { PanelZoneProvider } from '../shared/panel-zone.tsx';
import { adminNav } from '../nav.ts';
import { adminGoShortcuts, adminPaletteEntries } from '../palette.ts';
import { AdminNotifications } from '../notifications/admin-notifications.tsx';
import { CriticalAlertsBadge } from '../security-centre/critical-badge.tsx';
import { VIEW_PERMISSION as SECURITY_VIEW } from '../security-centre/types.ts';
import { showsNoticeBell } from '../notifications/types.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { InboxNavBadges } from '../inbox-badges/inbox-badges.tsx';
import { ISSUER_REQUESTS_PERMISSION } from '../inbox-badges/inbox-badges.ts';
import { ForgetKeptPostcode } from '../seller-map/leave-map.tsx';
import { mayHaveWorkQueue } from '../work-queue/queues.ts';
import { SystemRequestsNavBadge } from '../system-requests/nav-badge.tsx';
import { BlogNavBadge } from '../blog/nav-badge.tsx';
import { BLOG_READ_PERMISSION, BLOG_REVIEW_PERMISSION } from '../blog/types.ts';
import { VIEW_PERMISSION as SYSTEM_REQUESTS_VIEW } from '../system-requests/types.ts';
import { PanelNavigationProgress } from '../shared/navigation-progress.tsx';
import { EmergencyStopBanner } from '../offer-review-emergency-stop/emergency-stop-banner.tsx';
import { CutoutBanner } from '../photo-cutout/cutout-banner.tsx';
import { panelHostFor } from './bff.ts';
import { serverGet } from './server-fetch.ts';
import { settingEntries, visibleSettings } from '../settings/settings-nav.ts';
import {
  ADMIN_ALERTS_IN_FORCE_PATH,
  ADMIN_ALERTS_VIEW_PERMISSION,
  adminAlertsInForceOf,
} from '../alerts-settings/types.ts';
import { panelConfig } from './config.ts';
import type { AdminSession } from './session.ts';

/**
 * The page never waits longer for the alert settings (one small read, normally a few milliseconds).
 * It does wait: a bell that starts without them would first ring by the launch settings.
 */
const ALERTS_WAIT_MILLISECONDS = 500;

/**
 * The panel shell around a signed-in page: sidebar, and a topbar with the notifications bell and
 * the account menu. The bell is shown only to an admin who holds a permission behind one of the
 * approval notice kinds; the API lists each notice only to holders of its own permission.
 */
export async function AdminShell({
  session,
  activeId,
  title,
  trail,
  settingsLinkId,
  children,
}: {
  readonly session: AdminSession;
  readonly activeId: string;
  readonly title: string;
  /** The breadcrumb above the page when it is not the one the active menu item gives. */
  readonly trail?: readonly Crumb[];
  /** Id of the settings page being shown (the sidebar is the Settings menu under /settings). */
  readonly settingsLinkId?: string;
  readonly children: ReactNode;
}) {
  const t = await getTranslations();
  const settings: SettingsMenu | undefined =
    activeId === 'settings'
      ? {
          groups: buildSettingsMenuGroups(
            visibleSettings(session.permissionKeys),
            settingEntries,
            (key) => t(key),
          ),
          ...(settingsLinkId === undefined ? {} : { activeId: settingsLinkId }),
          backHref: '/',
          backLabel: t('settings.menu.back'),
          searchLabel: t('settings.menu.search'),
          emptyLabel: t('settings.menu.empty'),
          navLabel: t('settings.menu.label'),
        }
      : undefined;
  const jar = await cookies();
  const collapsed = sidebarCollapsed(jar.get(SIDEBAR_COOKIE)?.value);
  const openGroups = navOpenGroups(jar.get(NAV_OPEN_COOKIE)?.value);
  const items = visibleNavItems(adminNav, new Set(session.permissionKeys));
  const bell = showsNoticeBell(session.permissionKeys);
  // What rings; without an answer the bell keeps the launch settings.
  const inForce = bell
    ? await serverGet<unknown>(ADMIN_ALERTS_IN_FORCE_PATH, { timeoutMs: ALERTS_WAIT_MILLISECONDS })
    : null;
  const alerts = inForce?.kind === 'ok' ? adminAlertsInForceOf(inForce.body) : null;
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const zone = localZone(session.timezone, session.marketTimezone);
  // A preview shows its own language whatever is chosen here, so there is nothing to choose.
  const language = (await readPanelLanguage()).preview
    ? null
    : await languageChoice(session.locale);
  const entries = adminPaletteEntries(session.permissionKeys, (key) => t(key));
  const shell = (
    <PanelZoneProvider zone={zone}>
      <PanelTools
        panel="admin"
        market={marketId}
        accountId={session.accountId}
        entries={entries}
        goShortcuts={adminGoShortcuts(entries, (key) => t(key))}
        labels={panelToolsLabels((key) => t.raw(key) as string)}
      >
        <StepUpProvider>
          <AdminHelpProvider zone={zone}>
            <NavBadgeProvider>
              {/* No view permission, no call: the menu item is hidden and the count is never read. */}
              <SystemRequestsNavBadge
                enabled={session.permissionKeys.includes(SYSTEM_REQUESTS_VIEW)}
              />
              <BlogNavBadge
                enabled={
                  session.permissionKeys.includes(BLOG_READ_PERMISSION) &&
                  session.permissionKeys.includes(BLOG_REVIEW_PERMISSION)
                }
              />
              <InboxNavBadges
                workQueue={mayHaveWorkQueue(session.permissionKeys)}
                offerReviews={session.permissionKeys.includes('catalog.product.view')}
                issuerRequests={session.permissionKeys.includes(ISSUER_REQUESTS_PERMISSION)}
              />
              <PanelNavigationProgress />
              <ForgetKeptPostcode />
              <AppShell
                labels={{
                  menu: t('nav.menu'),
                  close: t('nav.close'),
                  more: t('nav.more'),
                  main: t('nav.main'),
                  collapse: t('nav.collapse'),
                  expand: t('nav.expand'),
                  toasts: { region: t('toast.region'), close: t('toast.close') },
                }}
                collapsed={collapsed}
                sidebar={
                  <Sidebar
                    panelName={t('panel.name')}
                    items={items}
                    groups={adminNav.groups}
                    activeId={activeId}
                    label={(key) => t(key)}
                    openGroups={openGroups}
                    settings={settings}
                  />
                }
                topbar={
                  <Topbar
                    pageTitle={title}
                    trail={
                      trail ?? navTrail(items, activeId, title, (key) => t(key), adminNav.groups)
                    }
                    trailLabel={t('nav.breadcrumb')}
                    hidePhoneTitle
                    actions={
                      <>
                        <span className="hidden md:inline-flex">
                          <PinButton />
                        </span>
                        <AdminHelpButton />
                        <ShortcutsButton />
                        <PaletteSearchButton />
                        {session.permissionKeys.includes(SECURITY_VIEW) ? (
                          <CriticalAlertsBadge />
                        ) : null}
                        {bell ? (
                          <AdminNotifications
                            csrfToken={session.csrfToken}
                            alerts={alerts ?? undefined}
                            opensSettings={session.permissionKeys.includes(
                              ADMIN_ALERTS_VIEW_PERMISSION,
                            )}
                          />
                        ) : null}
                        <UserMenu
                          name={session.displayName}
                          email={session.email}
                          theme={themeChoice(jar.get(THEME_COOKIE)?.value)}
                          language={language}
                          csrfToken={session.csrfToken}
                          zone={zone}
                        />
                      </>
                    }
                  />
                }
              >
                <EmergencyStopBanner
                  zone={zone}
                  canViewStops={session.permissionKeys.includes('catalog.product.view')}
                />
                <CutoutBanner />
                {children}
                <AdminHelpPanel zone={zone} />
              </AppShell>
            </NavBadgeProvider>
          </AdminHelpProvider>
        </StepUpProvider>
      </PanelTools>
    </PanelZoneProvider>
  );
  return <PanelKitWords>{shell}</PanelKitWords>;
}
