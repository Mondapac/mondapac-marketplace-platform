// Answers of GET sellers/own-tax-registration and POST .../report (apps/api
// own-tax-registration.controller.ts): the GST status in force, whether the business register agrees,
// and the newest report the seller sent. A report changes nothing until the register shows the same
// status or an admin has checked a document (ADR-0073 decision 2.6).

export const GST_STATUS_HREF = '/settings/gst';
export const GST_STATUS_PATH = 'sellers/own-tax-registration';
export const GST_REPORT_PATH = 'sellers/own-tax-registration/report';
export const GST_REPORT_WITHDRAW_PATH = 'sellers/own-tax-registration/report/withdraw';
/** Seller Owner only, like the business details of the application. */
export const GST_STATUS_PERMISSION = 'sellers.business-identity.edit';

const STATES = ['settled', 'differs', 'not-checked'] as const;
const REPORT_STATUSES = ['open', 'matched', 'recorded', 'turned-down', 'withdrawn'] as const;
const REFUSALS = ['no-document', 'document-unclear', 'other-status'] as const;

export interface GstAnswer {
  readonly registered: boolean;
  /** `YYYY-MM-DD` on the seller's own clock. */
  readonly from: string;
  readonly state: (typeof STATES)[number];
  /** Set while the register shows another status. */
  readonly settleBy: string | null;
}

export interface GstReport {
  readonly id: string;
  readonly version: number;
  readonly registered: boolean;
  readonly effectiveFrom: string | null;
  readonly createdAt: string;
  readonly status: (typeof REPORT_STATUSES)[number];
  readonly refusal: (typeof REFUSALS)[number] | null;
  readonly closedAt: string | null;
}

export interface GstStatusView {
  /** The seller's own IANA zone. */
  readonly zone: string;
  readonly answer: GstAnswer | null;
  readonly report: GstReport | null;
}

const isOneOf = (list: readonly string[], value: unknown): boolean =>
  typeof value === 'string' && list.includes(value);

/** Null for an answer this page does not know: it is then shown as a failed read. */
export function gstStatusOf(body: unknown): GstStatusView | null {
  if (typeof body !== 'object' || body === null) return null;
  const view = body as GstStatusView;
  const { zone, answer, report } = view;
  if (typeof zone !== 'string' || answer === undefined || report === undefined) return null;
  if (answer !== null && !isOneOf(STATES, answer.state)) return null;
  if (report !== null && !isOneOf(REPORT_STATUSES, report.status)) return null;
  if (report?.status === 'turned-down' && !isOneOf(REFUSALS, report.refusal)) return null;
  return view;
}
