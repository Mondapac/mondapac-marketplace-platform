// Settings › Integrations › Email sending (apps/api settings and notifications modules, Connections PR
// 9): the switch that sends a Market's email through Amazon SES, a test, and the addresses that get no
// mail because they bounced or complained. No answer holds an address or a key.

export const EMAIL_SENDING_PATH = 'settings/admin/email-sending';
export const EMAIL_SENDING_HREF = '/settings/email-sending';
export const EMAIL_SENDING_CODE = 'mail-sending-ses';
export const EMAIL_SENDING_STEP_UP = 'settings.mail-sending.change';
export const EMAIL_TEST_PATH = 'notifications/admin/email-sending/test';
export const BLOCKED_ADDRESS_PATH = 'notifications/admin/email-sending/blocked-address';
export const RELEASE_ADDRESS_PATH = 'notifications/admin/email-sending/blocked-address/release';
/** Protected: look up a blocked address and let mail go to it again. */
export const MAIL_BLOCK_PERMISSION = 'notifications.mail-block.manage';

const GAPS = ['server', 'key', 'key-not-working'] as const;
/** What the switch still waits for before it can go on. */
export type EmailSendingGap = (typeof GAPS)[number];

export interface EmailSendingAnswer {
  readonly on: boolean;
  /** 0 until an admin changed it. */
  readonly version: number;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly reviewed: boolean;
  readonly missing: EmailSendingGap | null;
}

export type EmailTestOutcome =
  'sent' | 'not-set-up' | 'refused' | 'blocked' | 'not-reached' | 'unknown';

export interface AddressBlock {
  readonly reason: 'bounce' | 'complaint';
  readonly lastEventAt: string;
}

interface Row {
  readonly value?: unknown;
  readonly version?: unknown;
  readonly review?: { readonly reviewed?: unknown };
}

const rowOf = (value: unknown) => {
  const row = value as Row | null | undefined;
  return typeof row?.version === 'number' && (row.value === 'on' || row.value === 'off')
    ? { on: row.value === 'on', version: row.version, reviewed: row.review?.reviewed === true }
    : null;
};

/** The answer of the GET route; null when it does not say whether the switch is on. */
export function emailSendingOf(body: unknown): EmailSendingAnswer | null {
  const answer = body as { setting?: unknown; missing?: unknown } | null;
  const row = rowOf(answer?.setting);
  if (row === null) return null;
  return { ...row, missing: GAPS.find((gap) => gap === answer?.missing) ?? null };
}

/** The answer of the PUT route over what was saved before; it names only the setting. */
export function savedEmailSendingOf(
  body: unknown,
  before: EmailSendingAnswer,
): EmailSendingAnswer | null {
  const rows = (body as { settings?: unknown } | null)?.settings;
  const row = Array.isArray(rows) ? rowOf((rows as unknown[])[0]) : null;
  return row === null ? null : { ...before, on: row.on, version: row.version };
}
