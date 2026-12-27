import type { Temporal } from '@mondapac/shared-kernel';

/** A message of Amazon SNS whose signature, topic and age were checked. */
export type VerifiedMailMessage =
  | {
      readonly type: 'Notification' | 'UnsubscribeConfirmation';
      readonly text: string;
      /** When Amazon signed it. */
      readonly at: Temporal.Instant;
    }
  | { readonly type: 'SubscriptionConfirmation'; readonly token: string };

export type MailMessageRefusal =
  /** Proven not to be a message of our topic. */
  | 'invalid'
  /** It could not be checked now (Amazon's certificate, or this server's own set-up): try again. */
  | 'unavailable';

/** Amazon SNS, which brings the bounces and complaints of Amazon SES. */
export interface MailEventSource {
  /** Checks the raw body of a request that says it comes from Amazon. */
  verify(body: Uint8Array): Promise<VerifiedMailMessage | MailMessageRefusal>;
  /** Tells Amazon that this address takes the topic's messages; false: it did not accept that now. */
  confirm(token: string): Promise<boolean>;
}

export const MAIL_EVENT_SOURCE = Symbol('MAIL_EVENT_SOURCE');
