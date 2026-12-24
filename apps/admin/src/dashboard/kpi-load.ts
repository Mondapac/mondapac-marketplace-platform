import 'server-only';
import { redirect } from 'next/navigation';
import { serverGet } from '../server/server-fetch.ts';
import type { AdminSession } from '../server/session.ts';
import {
  allowedOf,
  wantsKpis,
  type AdminKpis,
  type AdminKpiSource,
  type KpiSectionName,
} from './kpi-types.ts';
import { periodQuery, validateRange, type KpiSelection } from './kpi-range.ts';

/**
 * Starts the KPI read of a page: every section, or only those in `sections` (an empty list reads
 * nothing). Not asked for without a key of any KPI section; a refusal after all hides the strip,
 * any other failure is an in-place error. A rejected session sends the page to sign-in. The page
 * streams it, like every card of the dashboard.
 */
export function startAdminKpis(
  session: AdminSession,
  selection: KpiSelection,
  today: string,
  sections?: readonly KpiSectionName[],
): AdminKpiSource {
  if (!wantsKpis(allowedOf(session.permissionKeys)) || sections?.length === 0) return null;
  if (selection.id === 'custom') {
    // Refused here with the API's own codes, so a bad address never costs a call.
    const fields = validateRange({ from: selection.from, to: selection.to, today });
    if (fields.length > 0) return { kind: 'invalid', fields };
  }
  const query = periodQuery(selection);
  if (sections !== undefined) query.set('sections', sections.join(','));
  const answer = serverGet<AdminKpis>(`dashboard/admin/kpis?${query.toString()}`).then((result) => {
    if (result.kind === 'invalid') return { kind: 'invalid' as const, fields: result.fields };
    if (result.kind === 'ok') return { kind: 'ok' as const, value: result.body };
    if (result.kind === 'signed-out') redirect('/session-ended');
    if (result.kind === 'forbidden') return null;
    return { kind: 'error' as const };
  });
  answer.catch(() => undefined);
  return answer;
}
