import 'server-only';
import { redirect } from 'next/navigation';
import { periodQuery, validateRange, type KpiSelection } from '../../../dashboard/kpi-range.ts';
import { serverGet } from '../../../server/server-fetch.ts';
import { REPORT_PATH, type DeliveryReport, type ReportResult } from './report-types.ts';

/**
 * Starts the report read; the page streams it. One read answers the whole report, so its cards
 * come, or fail, together. A rejected session sends the page to sign-in.
 */
export function startDeliveryReport(
  selection: KpiSelection,
  today: string,
): ReportResult | Promise<ReportResult> {
  if (selection.id === 'custom') {
    // Refused here with the API's own codes, so a bad address never costs a call.
    const fields = validateRange({ from: selection.from, to: selection.to, today });
    if (fields.length > 0) return { kind: 'invalid', fields };
  }
  const answer = serverGet<DeliveryReport>(
    `${REPORT_PATH}?${periodQuery(selection).toString()}`,
  ).then((result): ReportResult => {
    if (result.kind === 'ok') return { kind: 'ok', value: result.body };
    if (result.kind === 'invalid') return { kind: 'invalid', fields: result.fields };
    if (result.kind === 'signed-out') redirect('/session-ended');
    if (result.kind === 'forbidden') return null;
    return { kind: 'error' };
  });
  answer.catch(() => undefined);
  return answer;
}
