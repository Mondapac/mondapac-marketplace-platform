import type { LastChangedValue } from '@mondapac/ui';
import type { EmailRecipients } from './email-types.ts';

export const AUTOMATIC_EMAILS_PATH = 'notifications/admin/automatic-emails';
export const AUTOMATIC_EMAILS_HREF = '/automatic-emails';
export const AUTOMATIC_EMAILS_VIEW = 'notifications.automatic-mail.view';
export const AUTOMATIC_EMAILS_MANAGE = 'notifications.automatic-mail.manage';

export type AutomaticEmailName = 'welcome' | 'coupon-ending' | 'win-back';

export interface AutomaticEmail {
  readonly message: AutomaticEmailName;
  readonly isOn: boolean;
  readonly version: number;
  /** Null until it is switched for the first time. */
  readonly lastChanged: LastChangedValue | null;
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
