import 'server-only';
import { LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { startAdminKpis } from '../dashboard/kpi-load.ts';
import type { CardProps } from '../dashboard/kpi-parts.tsx';
import { marketToday, selectionOf, type KpiSelection } from '../dashboard/kpi-range.ts';
import {
  DEFAULT_KPI_PERIOD,
  allowedOf,
  type KpiAllowed,
  type KpiPeriod,
  type KpiSectionName,
} from '../dashboard/kpi-types.ts';
import { AdminShell } from '../server/admin-shell.tsx';
import { requireSession, type AdminSession } from '../server/session.ts';
import { localZone } from '../shared/format.ts';
import { AnalyticsFrame } from './analytics-frame.tsx';
import {
  analyticsHref,
  analyticsNavId,
  maySeeAnalyticsPage,
  type AnalyticsPageId,
} from './pages.ts';

export type AnalyticsSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** The browser tab says where the page is: "Analytics / Sales", not one more "Sales". */
export async function analyticsMetadata(pageId: AnalyticsPageId) {
  const t = await getTranslations();
  return { title: t('analytics.page-name', { page: t(`nav.analytics.${pageId}`) }) };
}

/** What a page of the section draws with: the session, and the period its address asks for. */
export interface AnalyticsPageContext {
  readonly session: AdminSession;
  readonly title: string;
  readonly selection: KpiSelection;
  /** The Market's day now (never the viewer's): a range may end today at the latest. */
  readonly today: string;
  readonly zone: string;
}

/**
 * What every page of the Analytics section does on the server: who may open it (the menu's own
 * rule), its place in the shell, and the period in the address.
 */
export async function renderAnalyticsShell({
  pageId,
  searchParams,
  defaultPeriod = DEFAULT_KPI_PERIOD,
  sub,
  children,
}: {
  readonly pageId: AnalyticsPageId;
  readonly searchParams: AnalyticsSearchParams;
  readonly defaultPeriod?: KpiPeriod;
  /** The name of a page under this one: the page itself is then the crumb before it. */
  readonly sub?: string;
  readonly children: (page: AnalyticsPageContext) => ReactNode;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const pageName = t(`nav.analytics.${pageId}`);
  const title = sub ?? pageName;
  const shell = {
    session,
    activeId: analyticsNavId(pageId),
    title,
    trail: [
      { label: t('nav.group.analytics') },
      ...(sub === undefined ? [] : [{ label: pageName, href: analyticsHref(pageId) }]),
    ],
  };
  if (!maySeeAnalyticsPage(pageId, session.permissionKeys)) {
    return (
      <AdminShell {...shell}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('analytics.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('analytics.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }
  const selection = selectionOf(await searchParams, defaultPeriod);
  return (
    <AdminShell {...shell}>
      {children({
        session,
        title,
        selection,
        today: marketToday(session.marketTimezone),
        zone: localZone(session.timezone, session.marketTimezone),
      })}
    </AdminShell>
  );
}

/**
 * One page of the Analytics section made of KPI cards: the one KPI read with only the sections the
 * page shows, and the frame around its cards. The read is not awaited, so each card streams in.
 */
export function renderAnalyticsPage({
  pageId,
  searchParams,
  sections,
  mayExport,
  children,
}: {
  readonly pageId: AnalyticsPageId;
  readonly searchParams: AnalyticsSearchParams;
  /** The names to read; what the session may see decides them when a card has two forms. */
  readonly sections:
    readonly KpiSectionName[] | ((allowed: KpiAllowed) => readonly KpiSectionName[]);
  /** Whether this session may download the page's file; left out for a page without one. */
  readonly mayExport?: (permissionKeys: readonly string[]) => boolean;
  readonly children: (cards: CardProps, session: AdminSession) => ReactNode;
}) {
  return renderAnalyticsShell({
    pageId,
    searchParams,
    children: ({ session, selection, today, zone }) => {
      const keys = session.permissionKeys;
      const allowed = allowedOf(keys);
      const names = typeof sections === 'function' ? sections(allowed) : sections;
      const source = startAdminKpis(session, selection, today, names);
      return (
        <AnalyticsFrame
          pageId={pageId}
          source={source}
          selection={selection}
          today={today}
          zone={zone}
          canExport={mayExport?.(keys) ?? false}
        >
          {children({ source, allowed, period: selection.id }, session)}
        </AnalyticsFrame>
      );
    },
  });
}
