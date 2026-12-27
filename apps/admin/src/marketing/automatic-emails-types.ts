import type { LastChangedValue } from '@mondapac/ui';
import type { ApiFailure } from '../api/client.ts';
import type { EmailRecipients } from './email-types.ts';

export const AUTOMATIC_EMAILS_PATH = 'notifications/admin/automatic-emails';
export const AUTOMATIC_EMAILS_HREF = '/automatic-emails';
export const AUTOMATIC_EMAILS_VIEW = 'notifications.automatic-mail.view';
export const AUTOMATIC_EMAILS_MANAGE = 'notifications.automatic-mail.manage';

export type AutomaticEmailName = 'welcome' | 'coupon-ending' | 'win-back';

/** When an email goes out, in hours, with what an admin may set. */
export interface AutomaticEmailTimes {
  /** After the agreement or the last order, or before the coupon ends. */
  readonly startHours: number;
  /** Only for a coupon: closer to its end than this, no email goes out. */
  readonly stopHours: number | null;
  readonly version: number;
  /** Why it was changed last. */
  readonly reason: string | null;
  readonly lastChanged: LastChangedValue | null;
  readonly minHours: number;
  readonly maxHours: number;
}

export interface AutomaticEmail {
  readonly message: AutomaticEmailName;
  readonly isOn: boolean;
  readonly version: number;
  /** Null until it is switched for the first time. */
  readonly lastChanged: LastChangedValue | null;
  readonly times: AutomaticEmailTimes;
  readonly counts: EmailRecipients;
}

export interface AutomaticEmails {
  /** The setting of the Market: while it is not `live`, no customer gets one. */
  readonly mode: 'off' | 'test' | 'live';
  /** False while the sender details are incomplete: all marketing email is held then. */
  readonly senderReady: boolean;
  readonly holdOutBps: number;
  readonly days: number;
  readonly messages: readonly AutomaticEmail[];
}

/** What the two-step code is asked for: this email, at this version. */
export const switchProof = ({ message, version }: Pick<AutomaticEmail, 'message' | 'version'>) => ({
  actionKey: 'notifications.automatic-mail.switch-on',
  subject: `${message}:${version}`,
});

/** The code for new times is for exactly these hours of this email, over the version seen. */
export const timesProof = (
  message: AutomaticEmailName,
  { startHours, stopHours }: Pick<AutomaticEmailTimes, 'startHours' | 'stopHours'>,
  version: number,
) => ({
  actionKey: 'notifications.automatic-mail.change-times',
  subject: `${message}:${startHours}:${stopHours ?? '-'}:${version}`,
});

/** The message key (under `automatic-emails.problem`) of a refused change. */
export const problemOf = ({ code, status }: ApiFailure) =>
  code === 'notifications.conflict'
    ? 'changed'
    : code === 'network'
      ? 'network'
      : status === 403
        ? 'denied'
        : 'generic';
