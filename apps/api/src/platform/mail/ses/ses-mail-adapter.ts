import { Logger } from '@nestjs/common';
import type { MarketId } from '@mondapac/shared-kernel';
import { SystemClock } from '../../clock/system-clock';
import { signedAwsHeaders, type AwsAccessKey } from '../../aws/signed-request';
import type { MailSesConfig } from '../../config/app-config';
import {
  MailSendError,
  type MailAdapter,
  type MailSendFailure,
  type OutgoingMail,
} from '../mail-transport';
import { mailRecipientOf } from '../texts/mail-registry';
import { SES_MARKET_TAG, SES_RECIPIENT_TAG } from './ses-tags';
import { isHeaderValue, isPlainAddress, senderHeader } from './mail-headers';

/**
 * How long Amazon SES may take. With the look at the blocked addresses before it (0.5 s) a send stays
 * within the 5 seconds of {@link MailTransport.send}.
 */
export const SES_SEND_TIMEOUT_MS = 4_000;
const PATH = '/v2/email/outbound-emails';

/** `fetch`, narrowed to what the adapter sends, so tests pass a stand-in and never reach a network. */
export type SesFetch = (
  url: string,
  init: {
    readonly method: 'POST';
    readonly headers: Readonly<Record<string, string>>;
    readonly body: string;
    readonly redirect: 'error';
    readonly signal: AbortSignal;
  },
) => Promise<Response>;

/** Our own mistake or set-up: the account, its key, its sender domain or its limits. */
const SET_UP_ERRORS: readonly string[] = [
  'AccountSuspendedException',
  'IncompleteSignature',
  'LimitExceededException',
  'MailFromDomainNotVerifiedException',
  'SendingPausedException',
];
/** The request was refused at the door; nothing was accepted. */
const BUSY_ERRORS: readonly string[] = ['ServiceUnavailable', 'ServiceUnavailableException'];
const THROTTLED = 'ThrottlingException';
/** The connection never stood, so nothing was sent. */
const NOT_CONNECTED: readonly string[] = [
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT',
];

/** Amazon's name of an error, from its header; never its message, which can quote the address. */
const errorTypeOf = (response: Response): string | null =>
  /^[A-Za-z]{1,80}/.exec(response.headers.get('x-amzn-errortype') ?? '')?.[0] ?? null;

/** `timeout` is the answer whenever the mail may have been accepted. */
export function sesFailure(status: number, type: string | null): MailSendFailure {
  if (status === 403 || status === 404) return 'mail.transport-unconfigured';
  if (type !== null && SET_UP_ERRORS.includes(type)) return 'mail.transport-unconfigured';
  if (status === 429 || type === THROTTLED) return 'mail.transport-unreachable';
  if (status === 503 && type !== null && BUSY_ERRORS.includes(type)) {
    return 'mail.transport-unreachable';
  }
  // MessageRejected, BadRequestException and the like: this mail is not accepted.
  if (status >= 400 && status < 500 && status !== 408) return 'mail.transport-refused';
  return 'mail.transport-timeout';
}

/**
 * Sends a mail through Amazon SES (API v2, `SendEmail`), one recipient, once: no retry and no
 * redirect. The key is asked for on every mail, so a removed one stops the next mail. The log holds
 * the Market, the mail's id and Amazon's error name: never an address, a text or a key.
 */
export class SesMailAdapter implements MailAdapter {
  readonly #logger = new Logger('SesMailAdapter');

  constructor(
    private readonly server: MailSesConfig | null,
    private readonly keyOf: (marketId: MarketId) => AwsAccessKey | null,
    private readonly fetchImpl: SesFetch = (url, init) => fetch(url, init),
    private readonly now: () => Date = () => new Date(new SystemClock().now().epochMilliseconds),
    private readonly timeoutMs: number = SES_SEND_TIMEOUT_MS,
  ) {}

  /** Whether this server could send for the Market right now. */
  isReady(marketId: MarketId): boolean {
    return this.server !== null && this.keyOf(marketId) !== null;
  }

  async send(mail: OutgoingMail): Promise<void> {
    const { server } = this;
    const key = this.keyOf(mail.marketId);
    if (server === null || key === null)
      throw this.#failed(mail, 'mail.transport-unconfigured', 'no-key');
    const body = requestOf(mail, server.configurationSet);
    if (body === null) throw this.#failed(mail, 'mail.transport-refused', 'not-a-plain-mail');
    const host = `email.${server.region}.amazonaws.com`;
    const headers = await signedAwsHeaders(
      {
        host,
        path: PATH,
        region: server.region,
        service: 'ses',
        contentType: 'application/json',
        body,
      },
      key,
      this.now(),
    );
    let response: Response;
    try {
      response = await this.fetchImpl(`https://${host}${PATH}`, {
        ...{ method: 'POST', headers, body, redirect: 'error' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const cause = error instanceof Error ? (error.cause as { code?: unknown } | undefined) : null;
      const code = typeof cause?.code === 'string' ? cause.code : null;
      throw code !== null && NOT_CONNECTED.includes(code)
        ? this.#failed(mail, 'mail.transport-unreachable', code)
        : this.#failed(mail, 'mail.transport-timeout', 'no-answer');
    }
    // The answer holds nothing we need; a body left open would keep the connection.
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 200) return;
    const type = errorTypeOf(response);
    throw this.#failed(mail, sesFailure(response.status, type), type ?? `http-${response.status}`);
  }

  #failed({ mail, marketId }: OutgoingMail, code: MailSendFailure, reason: string): MailSendError {
    this.#logger.warn({ msg: 'mail.ses.not-sent', mail, marketId, code, reason });
    return new MailSendError(code);
  }
}

const utf8 = (Data: string) => ({ Data, Charset: 'UTF-8' });

/** The request's body, or null when a value may not stand in a header. */
function requestOf(mail: OutgoingMail, configurationSet: string): string | null {
  const from = senderHeader(mail.from.name, mail.from.address);
  const unsubscribe = mail.listUnsubscribe === undefined ? null : `<${mail.listUnsubscribe}>`;
  if (
    from === null ||
    !isPlainAddress(mail.to) ||
    /[\r\n\0]/.test(mail.subject) ||
    (unsubscribe !== null && !isHeaderValue(unsubscribe))
  ) {
    return null;
  }
  return JSON.stringify({
    FromEmailAddress: from,
    Destination: { ToAddresses: [mail.to] },
    Content: {
      Simple: {
        Subject: utf8(mail.subject),
        Body: {
          Text: utf8(mail.text),
          ...(mail.html === undefined ? {} : { Html: utf8(mail.html) }),
        },
        ...(unsubscribe === null
          ? {}
          : {
              Headers: [
                { Name: 'List-Unsubscribe', Value: unsubscribe },
                { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
              ],
            }),
      },
    },
    ConfigurationSetName: configurationSet,
    EmailTags: [
      { Name: SES_MARKET_TAG, Value: mail.marketId },
      { Name: SES_RECIPIENT_TAG, Value: mailRecipientOf(mail.mail) },
    ],
  });
}
