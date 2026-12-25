import { highlightPages } from '../analytics/pages.ts';
import { allowedOf, netRevenueSections, type KpiSectionName } from './kpi-types.ts';

/**
 * What the dashboard reads of the KPI answer, by name: the figures of its own cards and one light
 * figure for each highlight, only those the session may see. Empty for a session with none of them:
 * then nothing is read and the page has no period.
 */
export function dashboardSections(permissionKeys: readonly string[]): readonly KpiSectionName[] {
  const allowed = allowedOf(permissionKeys);
  return [
    ...(allowed.orders ? (['operations'] as const) : []),
    ...(allowed.money ? (['finance'] as const) : []),
    ...netRevenueSections(allowed),
    ...(allowed.target ? (['market-target'] as const) : []),
    ...highlightPages(permissionKeys).map((page) => `highlight-${page.id}` as const),
  ];
}
