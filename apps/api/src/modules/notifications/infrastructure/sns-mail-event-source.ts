import { verify } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { SystemClock } from '../../../platform/clock/system-clock';
import type { MailSesConfig } from '../../../platform/config/app-config';
import type {
  MailEventSource,
  MailMessageRefusal,
  VerifiedMailMessage,
} from '../application/ports/mail-event-source';
import { awsInstant } from '../application/mail-event';
import { boundedAnswer, SnsSigningCertificates, type SnsFetch } from './sns-signing-certificates';

/** How old a message may be; Amazon tries again for less than an hour, then keeps it in its queue. */
const MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** How far ahead of ours Amazon's clock may be. */
const MAX_AHEAD_MS = 5 * 60 * 1000;
const MAX_CONFIRM_BYTES = 16 * 1024;

/** The fields a signature covers, by type, in byte order; `Subject` only when the message has one. */
const NOTIFICATION = ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'];
const CONFIRMATION = [
  'Message',
  'MessageId',
  'SubscribeURL',
  'Timestamp',
  'Token',
  'TopicArn',
  'Type',
];
const SIGNED_FIELDS: Readonly<Record<string, readonly string[]>> = {
  Notification: NOTIFICATION,
  SubscriptionConfirmation: CONFIRMATION,
  UnsubscribeConfirmation: CONFIRMATION,
};

const BASE64 = /^(?:[A-Za-z0-9+/]{4})+(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TOKEN = /^[\x21-\x7E]{1,2048}$/;

/** The text that was signed, or null when a field it needs is missing or no text. */
function signedText(message: Readonly<Record<string, unknown>>, type: string): string | null {
  const names = Object.hasOwn(SIGNED_FIELDS, type) ? SIGNED_FIELDS[type]! : [];
  let text = '';
  for (const name of names) {
    const value = Object.hasOwn(message, name) ? message[name] : undefined;
    if (name === 'Subject' && (value === undefined || value === null)) continue;
    if (typeof value !== 'string') return null;
    text += `${name}\n${value}\n`;
  }
  return text === '' ? null : text;
}

/**
 * {@link MailEventSource} for Amazon SNS over HTTPS. A message counts only when it names our topic and
 * is signed (signature version 2, RSA with SHA-256) by the key of a certificate at Amazon's own address
 * in our region. The address in the message is never trusted: it must be exactly of that form. Nothing
 * is fetched for a message that names another topic. Logs hold a reason, never the body or the token.
 */
export class SnsMailEventSource implements MailEventSource {
  readonly #logger = new Logger('SnsMailEventSource');
  readonly #certificates: SnsSigningCertificates;
  readonly #certificateUrl: RegExp | null;

  constructor(
    private readonly server: Pick<MailSesConfig, 'region' | 'eventsTopicArn'> | null,
    private readonly fetchImpl: SnsFetch = (url, init) => fetch(url, init),
    private readonly now: () => number = () => new SystemClock().now().epochMilliseconds,
  ) {
    this.#certificates = new SnsSigningCertificates(fetchImpl, now);
    this.#certificateUrl =
      server === null
        ? null
        : new RegExp(
            `^https://sns\\.${server.region}\\.amazonaws\\.com/SimpleNotificationService-[0-9a-f]{32}\\.pem$`,
          );
  }

  async verify(body: Uint8Array): Promise<VerifiedMailMessage | MailMessageRefusal> {
    if (this.server === null || this.#certificateUrl === null) {
      return this.#refused('unavailable', 'server-not-ready');
    }
    let message: Readonly<Record<string, unknown>>;
    try {
      const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error();
      message = parsed as Record<string, unknown>;
    } catch {
      return this.#refused('invalid', 'not-json');
    }
    if (message.TopicArn !== this.server.eventsTopicArn) return this.#refused('invalid', 'topic');
    const { Type: type, Signature: signature, SigningCertURL: url } = message;
    const text = typeof type === 'string' ? signedText(message, type) : null;
    if (text === null) return this.#refused('invalid', 'shape');
    if (message.SignatureVersion !== '2') return this.#refused('invalid', 'signature-version');
    if (typeof signature !== 'string' || signature.length > 2048 || !BASE64.test(signature)) {
      return this.#refused('invalid', 'signature-shape');
    }
    const at = awsInstant(message.Timestamp);
    const age = at === null ? null : this.now() - at.epochMilliseconds;
    if (at === null || age === null || age > MAX_AGE_MS || age < -MAX_AHEAD_MS) {
      return this.#refused('invalid', 'time');
    }
    if (typeof url !== 'string' || !this.#certificateUrl.test(url)) {
      return this.#refused('invalid', 'certificate-address');
    }
    const key = await this.#certificates.keyAt(url);
    if (key === null) return this.#refused('unavailable', 'certificate');
    if (!verify('RSA-SHA256', Buffer.from(text), key, Buffer.from(signature, 'base64'))) {
      return this.#refused('invalid', 'signature');
    }
    if (type === 'SubscriptionConfirmation') {
      const token = message.Token as string;
      return TOKEN.test(token) ? { type, token } : this.#refused('invalid', 'token');
    }
    return {
      type: type === 'UnsubscribeConfirmation' ? type : 'Notification',
      text: message.Message as string,
      at,
    };
  }

  /** The address is built here, from our own topic; the one in the message is never opened. */
  async confirm(token: string): Promise<boolean> {
    if (this.server === null) return false;
    const { region, eventsTopicArn } = this.server;
    const query = [
      'Action=ConfirmSubscription',
      `TopicArn=${encodeURIComponent(eventsTopicArn)}`,
      `Token=${encodeURIComponent(token)}`,
      'Version=2010-03-31',
    ].join('&');
    const answer = await boundedAnswer(
      this.fetchImpl,
      `https://sns.${region}.amazonaws.com/?${query}`,
      MAX_CONFIRM_BYTES,
    );
    if (answer === null) this.#logger.warn({ msg: 'notifications.mail-events-not-confirmed' });
    return answer !== null;
  }

  #refused(refusal: MailMessageRefusal, reason: string): MailMessageRefusal {
    this.#logger.warn({ msg: 'notifications.mail-event-refused', refusal, reason });
    return refusal;
  }
}
