import 'server-only';
import { redirect } from 'next/navigation';
import { periodQuery, validateRange } from '../../dashboard/kpi-range.ts';
import { serverGet } from '../../server/server-fetch.ts';
import {
  TAX_REPORT_PATH,
  type TaxReport,
  type TaxReportResult,
  type TaxSelection,
} from './types.ts';

/** Reads the report of a period, or of the one the Tax settings name. */
export async function readTaxReport(
  selection: TaxSelection | null,
  today: string,
): Promise<TaxReportResult> {
  if (selection !== null && 'from' in selection) {
    // Refused here with the API's own codes, so a bad address never costs a call.
    const fields = validateRange({ from: selection.from, to: selection.to, today });
    if (fields.length > 0) return { kind: 'invalid', fields };
  }
  const query = selection === null ? '' : `?${periodQuery(selection).toString()}`;
  const answer = await serverGet<TaxReport>(`${TAX_REPORT_PATH}${query}`);
  if (answer.kind === 'ok') return { kind: 'ok', value: answer.body };
  if (answer.kind === 'invalid') return { kind: 'invalid', fields: answer.fields };
  if (answer.kind === 'signed-out') redirect('/session-ended');
  return { kind: answer.kind === 'forbidden' ? 'denied' : 'error' };
}
