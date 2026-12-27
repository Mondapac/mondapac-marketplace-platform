import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto';

// Amazon SNS as a stand-in: certificates and signatures are made here, on each run, so no key is in the
// repository and nothing reaches a network. Account and names are the made-up ones of `.env.example`.

export const SES_SERVER = {
  region: 'ap-southeast-2',
  accountId: '111122223333',
  eventsTopicArn: 'arn:aws:sns:ap-southeast-2:111122223333:mail-events',
  configurationSet: 'mondapac',
} as const;
export const SNS_HOST = `https://sns.${SES_SERVER.region}.amazonaws.com`;
export const CERTIFICATE_URL = `${SNS_HOST}/SimpleNotificationService-${'0a'.repeat(16)}.pem`;

const der = (tag: number, ...content: readonly Uint8Array[]): Buffer => {
  const body = Buffer.concat(content);
  const size = body.length;
  const length = size < 128 ? [size] : size < 256 ? [0x81, size] : [0x82, size >> 8, size & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
};
/** sha256WithRSAEncryption */
const ALGORITHM = der(0x30, der(0x06, Buffer.from('2a864886f70d01010b', 'hex')), der(0x05));
const NAME = der(
  0x30,
  der(0x31, der(0x30, der(0x06, Buffer.from('550403', 'hex')), der(0x0c, Buffer.from('sns.test')))),
);
const time = (at: Date) =>
  der(
    0x18,
    Buffer.from(
      at
        .toISOString()
        .replace(/\.\d+Z$/, 'Z')
        .replace(/[-:T]/g, ''),
    ),
  );

export interface SigningPair {
  readonly pem: string;
  readonly privateKey: KeyObject;
}

/** A new key and its self-signed certificate. */
export function signingPair(from: Date, to: Date, modulusLength = 2048): SigningPair {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength });
  const body = der(
    0x30,
    der(0xa0, der(0x02, Buffer.from([2]))),
    der(0x02, Buffer.from([1])),
    ALGORITHM,
    NAME,
    der(0x30, time(from), time(to)),
    NAME,
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = der(0x03, Buffer.from([0]), sign('RSA-SHA256', body, privateKey));
  const base64 = der(0x30, body, ALGORITHM, signature).toString('base64');
  const lines = base64.match(/.{1,64}/g)!.join('\n');
  return { pem: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n`, privateKey };
}

type SnsType = 'Notification' | 'SubscriptionConfirmation' | 'UnsubscribeConfirmation';
const SIGNED: Readonly<Record<SnsType, readonly string[]>> = {
  Notification: ['Message', 'MessageId', 'Subject', 'Timestamp', 'TopicArn', 'Type'],
  SubscriptionConfirmation: [
    ...['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  ],
  UnsubscribeConfirmation: [
    ...['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'],
  ],
};

/** A message as Amazon SNS sends it; `signed` is covered by the signature, `after` is changed later. */
export function snsMessage(
  privateKey: KeyObject,
  at: Date,
  signed: Readonly<Record<string, unknown>> = {},
  after: Readonly<Record<string, unknown>> = {},
): Buffer {
  const type = (signed.Type ?? 'Notification') as SnsType;
  const message: Record<string, unknown> = {
    Type: type,
    MessageId: '22b80b92-fdea-4c2c-8f9d-bdfb0c7bf324',
    TopicArn: SES_SERVER.eventsTopicArn,
    Message: '{}',
    Timestamp: at.toISOString(),
    ...(type === 'Notification'
      ? {}
      : { Token: 'token-canary', SubscribeURL: `${SNS_HOST}/?Action=ConfirmSubscription` }),
    ...signed,
  };
  const text = SIGNED[type]
    .filter((name) => message[name] !== undefined)
    .map((name) => `${name}\n${String(message[name])}\n`)
    .join('');
  return Buffer.from(
    JSON.stringify({
      ...message,
      SignatureVersion: '2',
      Signature: sign('RSA-SHA256', Buffer.from(text), privateKey).toString('base64'),
      SigningCertURL: CERTIFICATE_URL,
      ...after,
    }),
  );
}

/** An event of Amazon SES about one mail of ours, as the text of an SNS message. */
export function sesEvent(
  marketId: string,
  change: {
    readonly type?: string;
    readonly to?: unknown;
    readonly recipient?: string;
    readonly sentAt?: string;
    readonly mail?: object;
    readonly tags?: object;
    readonly detail?: object;
  } = {},
): string {
  const { type = 'Bounce', to = ['someone@example.test'], recipient = 'buyer' } = change;
  const { sentAt = '2027-01-10T01:00:00.000Z' } = change;
  return JSON.stringify({
    eventType: type,
    mail: {
      timestamp: sentAt,
      sendingAccountId: SES_SERVER.accountId,
      destination: to,
      tags: {
        'ses:configuration-set': [SES_SERVER.configurationSet],
        market: [marketId],
        recipient: [recipient],
        ...change.tags,
      },
      ...change.mail,
    },
    ...(type === 'Bounce'
      ? {
          bounce: {
            ...{ bounceType: 'Permanent', bounceSubType: 'General' },
            // What a stranger's mail server wrote: never read.
            timestamp: '2099-01-01T00:00:00.000Z',
            bouncedRecipients: [{ emailAddress: 'victim@example.test' }],
            ...change.detail,
          },
        }
      : {
          complaint: {
            complaintFeedbackType: 'abuse',
            arrivalDate: '2099-01-01T00:00:00.000Z',
            complainedRecipients: [{ emailAddress: 'victim@example.test' }],
            ...change.detail,
          },
        }),
  });
}
