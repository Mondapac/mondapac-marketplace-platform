import 'server-only';
import {
  NavBadgeProvider,
  AppShell,
  PageTitle,
  PaletteSearchButton,
  ShortcutsButton,
  PanelTools,
  PinButton,
  NAV_OPEN_COOKIE,
  SIDEBAR_COOKIE,
  Sidebar,
  buildSettingsMenuGroups,
  type SettingsMenu,
  type Crumb,
  navOpenGroups,
  navTrail,
  Topbar,
  panelToolsLabels,
  sidebarCollapsed,
} from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { cookies, headers } from 'next/headers';
import type { ReactNode } from 'react';
import {
  ASSISTANT_MENU_IDS,
  ASSISTANT_PATH,
  offersAssistant,
  showsAssistantButton,
  type AssistantStatus,
} from '../assistant/assistant-logic.ts';
import {
  SellerAssistantButton,
  SellerAssistantPanel,
  SellerAssistantProvider,
} from '../assistant/seller-assistant.tsx';
import { UserMenu } from '../auth/user-menu.tsx';
import { SellerHelpButton, SellerHelpPanel, SellerHelpProvider } from '../help/seller-help.tsx';
import { PanelKitWords } from '../i18n/kit-words.tsx';
import { sellerNav, sellerNavItems } from '../nav.ts';
import { sellerGoShortcuts, sellerPaletteEntries } from '../palette.ts';
import { settingEntries, visibleSettings } from '../settings/settings-nav.ts';
import { ORDER_VIEW_PERMISSION } from '../orders/types.ts';
import { SellerNotifications } from '../notifications/seller-notifications.tsx';
import { showsNoticeBell } from '../notifications/types.ts';
import { STORE_STATUS_MANAGE_PERMISSION } from '../store-hours/closing/types.ts';
import { StoreStatus } from '../store-status/store-status.tsx';
import { TasksNavBadge } from '../work-queue/tasks-badge.tsx';
import { mayHaveTasks } from '../work-queue/queues.ts';
import { StepUpProvider } from '../step-up/step-up.tsx';
import { supportNotice } from '../support/support-notice.tsx';
import { PanelNavigationProgress } from '../shared/navigation-progress.tsx';
import { accountMenuOf } from './account-menu.ts';
import { panelHostFor } from './bff.ts';
import { panelConfig } from './config.ts';
import { openBeforeApproval } from './prepare-store.ts';
import { serverGet } from './server-fetch.ts';
import type { SellerSession } from './session.ts';
import { storeStatusShown } from './store-hours-switch.ts';

/**
 * The panel shell around a signed-in page: sidebar, topbar with the notifications bell and the
 * account menu. The bell is for an approved seller's members who may see orders, since order
 * notices are the only kind yet and the API refuses notices before approval.
 */
export async function SellerShell({
  session,
  activeId,
  title,
  trail,
  settingsLinkId,
  children,
}: {
  readonly session: SellerSession;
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
    activeId === 's_settings'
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
  const open = await openBeforeApproval(session);
  const items = sellerNavItems(session.sellerAccessState, session.permissionKeys, open);
  // Phone bottom bar (IA 4): Home and Catalogue, only when the caller may see both.
  const tabIds = ['s_home', 's_products'];
  const tabs = tabIds.map((id) => items.find((item) => item.id === id));
  // An admin who looks at the panel (SEL-08) has no notices, assistant or account pages here.
  const support = session.actingAs != null;
  const bell =
    !support && session.sellerAccessState === 'approved' && showsNoticeBell(session.permissionKeys);
  const bottomTabs = tabs.every((item) => item !== undefined)
    ? tabs.map((item) => ({
        id: item.id,
        href: item.href,
        label: t(item.labelKey),
        icon: item.icon,
        active: item.id === activeId,
      }))
    : undefined;
  // The assistant's button shows only where it can be used and only when it is not off: one
  // short read of its state on the Products and Offers pages, none elsewhere. A slow or failed
  // read leaves the button out; the page works as usual.
  const assistant =
    !support &&
    offersAssistant(session.sellerAccessState, session.permissionKeys) &&
    ASSISTANT_MENU_IDS.includes(activeId) &&
    (await assistantShown());
  const status = await storeStatusShown(session);
  const accountMenu = support ? null : await accountMenuOf(session);
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  const entries = sellerPaletteEntries(
    session.sellerAccessState,
    session.permissionKeys,
    (key) => t(key),
    open,
  );
  const shell = (
    <PanelTools
      panel="seller"
      market={marketId}
      accountId={session.accountId}
      entries={entries}
      goShortcuts={sellerGoShortcuts(entries, (key) => t(key))}
      labels={panelToolsLabels((key) => t.raw(key) as string)}
    >
      <PanelNavigationProgress />
      <NavBadgeProvider>
        <TasksNavBadge
          enabled={session.sellerAccessState === 'approved' && mayHaveTasks(session.permissionKeys)}
          background={support}
        />
        <SellerHelpProvider>
          <SellerAssistantProvider enabled={assistant}>
            <AppShell
              bottomTabs={bottomTabs}
              notice={await supportNotice(session)}
              moreActive={bottomTabs?.every((tab) => !tab.active)}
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
                  groups={sellerNav.groups}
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
                    trail ?? navTrail(items, activeId, title, (key) => t(key), sellerNav.groups)
                  }
                  trailLabel={t('nav.breadcrumb')}
                  phoneTitle={<PageTitle fallback={title} />}
                  titleAction={<PinButton />}
                  status={
                    status ? (
                      <StoreStatus
                        topbar
                        background={support}
                        sellerId={session.sellerId}
                        csrfToken={session.csrfToken}
                        canManage={session.permissionKeys.includes(STORE_STATUS_MANAGE_PERMISSION)}
                      />
                    ) : null
                  }
                  actions={
                    <>
                      <span className="hidden md:inline-flex">
                        <PinButton />
                      </span>
                      <SellerHelpButton />
                      <SellerAssistantButton />
                      <ShortcutsButton />
                      <PaletteSearchButton />
                      {bell ? (
                        <SellerNotifications
                          csrfToken={session.csrfToken}
                          seesOrders={session.permissionKeys.includes(ORDER_VIEW_PERMISSION)}
                        />
                      ) : null}
                      {accountMenu === null ? null : <UserMenu {...accountMenu} />}
                    </>
                  }
                />
              }
            >
              <StepUpProvider>{children}</StepUpProvider>
              <SellerHelpPanel />
              {assistant ? (
                <SellerAssistantPanel
                  csrfToken={session.csrfToken}
                  supportEmail={panelConfig().supportEmail}
                />
              ) : null}
            </AppShell>
          </SellerAssistantProvider>
        </SellerHelpProvider>
      </NavBadgeProvider>
    </PanelTools>
  );
  return <PanelKitWords>{shell}</PanelKitWords>;
}

async function assistantShown(): Promise<boolean> {
  const read = await serverGet<AssistantStatus>(ASSISTANT_PATH, { timeoutMs: 1500 });
  return showsAssistantButton(read.kind === 'ok' ? read.body : null);
}
