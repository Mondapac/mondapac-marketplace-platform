import type { MarketId } from '@mondapac/shared-kernel';
import type { MailFamily, MarketingTopic } from './layout/email-tokens';
import type { MailDocument } from './layout/mail-document';
import type { MailId } from './texts/mail-registry';

export type { MailFamily } from './layout/email-tokens';

/**
 * The mail transport of identity design 9 (decided by Ali, 14.1-5): a port and its adapters
 * only, in `platform/mail/`. A message arrives fully rendered; the transport knows no template,
 * no locale and no business rule. `sellers` will use the same port before `notifications`
 * exists (Phase 6).
 *
 * Every message is laid out by the Mondapac email standard v1.0 (docs/design/email-standard.md)
 * before an adapter sends it: the transport behind {@link MAIL_TRANSPORT} wraps the text in the
 * standard's plain-text frame and, where the Market sends one, adds the HTML part. A sender
 * therefore names the mail's family and Market and never builds a frame or markup itself.
 *
 * A message holds personal data (the address) and, for a link mail, a one-time token in its
 * body. Neither is ever logged, put in an error or an event: an adapter's error carries a
 * fixed code only (platform persistence 12.3; identity design 6.6, AC 12).
 */
export interface MailMessage {
  /** Which mail this is, from the registry of all mails: a mail that is not in it cannot be sent. */
  readonly mail: MailId;
  /** The one recipient's address. */
  readonly to: string;
  /** The sender, from the Market's configuration. */
  readonly from: { readonly address: string; readonly name: string };
  readonly subject: string;
  /**
   * The composed plain text: heading, paragraphs, "Label: value" lines, the action line and the
   * small print (standard section 5). No markup: the layout escapes every value it puts in HTML.
   */
  readonly text: string;
  /**
   * The mail as typed parts (`texts/compose-mail.ts`): the layout then shows these and never reads
   * `text` for them. Its `body` is `text` without a footer. Absent for a mail without parts yet.
   */
  readonly document?: MailDocument;
  /** The standard's family (section 3): the pill of the HTML part. Seller and admin: `account`. */
  readonly family: MailFamily;
  /** The Market whose frame (footer, logo host, HTML switch) the mail gets. */
  readonly marketId: MarketId;
  /**
   * The one-click unsubscribe URL of a marketing mail (https, RFC 8058): sent as the
   * `List-Unsubscribe` header with `List-Unsubscribe-Post: List-Unsubscribe=One-Click`. Absent on
   * every other mail. It holds a signed token; never logged.
   */
  readonly listUnsubscribe?: string;
  /** A marketing mail's topic, the label of its pill (`cart` when absent). */
  readonly marketingTopic?: MarketingTopic;
  /** The language of the text when it is not the Market's: `lang` and direction of the HTML part. */
  readonly language?: string;
  /**
   * `fail`: a send to a blocked address throws `mail.recipient-blocked`, because the sender says so to
   * somebody who waits (a test, the contact form). Marketing always does. Absent: the mail is left out
   * and the send resolves, so nothing is tried again.
   */
  readonly whenBlocked?: 'fail';
  /** Only the admin's test of Amazon SES: it goes that way also while the switch is off. */
  readonly route?: 'amazon-ses';
}

/**
 * Why a send failed: a code, never a server message or a value. `unconfigured`, `unreachable` and
 * `refused` mean that the mail was not accepted, so a caller may count it as not sent (the weekly
 * limit of marketing mail does). A provider adapter answers `timeout` whenever the mail may have
 * been accepted: a connection lost after the request was written, a 502 or a 504 of a gateway.
 */
export type MailSendFailure =
  | 'mail.transport-unconfigured'
  | 'mail.transport-unreachable'
  | 'mail.transport-timeout'
  | 'mail.transport-refused'
  /** The address bounced or complained (`mail-blocks.ts`): nothing was sent. */
  | 'mail.recipient-blocked';

/** A failed send. The event dispatcher retries the delivery after its back-off (P 6.4). */
export class MailSendError extends Error {
  override readonly name = 'MailSendError';
  constructor(readonly code: MailSendFailure) {
    super(`The mail was not sent: ${code}`);
  }
}

/** What an adapter sends: the laid-out mail. */
export interface OutgoingMail extends Pick<
  MailMessage,
  'mail' | 'marketId' | 'family' | 'whenBlocked' | 'route'
> {
  readonly to: string;
  readonly from: { readonly address: string; readonly name: string };
  readonly subject: string;
  /** The plain-text part, in the standard's frame (section 7). Always sent. */
  readonly text: string;
  /** The HTML part (multipart/alternative), every slot escaped; absent when the Market sends none. */
  readonly html?: string;
  readonly listUnsubscribe?: string;
}

/** A provider adapter: sends a laid-out mail. Only `platform/mail` uses adapters. */
export interface MailAdapter {
  /** As {@link MailTransport.send}: resolves when accepted, throws {@link MailSendError}. */
  send(mail: OutgoingMail): Promise<void>;
}

export interface MailTransport {
  /**
   * Resolves when the transport accepted the message; throws {@link MailSendError} otherwise.
   *
   * An adapter ends a request on its own timeout, at most 5 seconds: the reviewer notice
   * (identity design 8.7) stops waiting for a send after `REVIEWER_NOTICE_SEND_TIMEOUT_MS` (5 s)
   * and cannot cancel it, so a longer adapter timeout would leave a send running after the call
   * returned (Hassan I-3). The Mailpit adapter's `MAIL_SEND_TIMEOUT_MS` is 5 s.
   */
  send(message: MailMessage): Promise<void>;
}

/** Nest token of the {@link MailTransport}. */
export const MAIL_TRANSPORT = Symbol('MAIL_TRANSPORT');

/** A mail before it is laid out: who gets it and who sends it change nothing of what it looks like. */
export type LaidOutMessage = Omit<MailMessage, 'to' | 'from'>;

export interface LaidOutMail {
  readonly text: string;
  /** Null when the Market sends no HTML part. */
  readonly html: string | null;
}

/** Shows a mail as it would be sent, and sends nothing (email texts plan PR 1.5). */
export interface MailPreviewer {
  layOut(message: LaidOutMessage): Promise<LaidOutMail>;
}

/** Nest token of the {@link MailPreviewer}, exported by the global `MailModule`. */
export const MAIL_PREVIEWER = Symbol('MAIL_PREVIEWER');
