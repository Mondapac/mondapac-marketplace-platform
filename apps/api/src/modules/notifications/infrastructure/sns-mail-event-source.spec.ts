import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import type { Temporal } from '@mondapac/shared-kernel';
import {
  CERTIFICATE_URL,
  SES_SERVER,
  signingPair,
  SNS_HOST,
  snsMessage,
} from '../../../../test/support/sns-fakes';
import { SnsMailEventSource } from './sns-mail-event-source';

// The proof that a message comes from Amazon SNS (Connections PR 9). Certificates and signatures are
// made in this run; nothing reaches a network.

const NOW = new Date('2027-01-10T02:00:00Z');
const DAY = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(NOW.getTime() + days * DAY);
const amazon = signingPair(inDays(-1), inDays(300));
const stranger = signingPair(inDays(-1), inDays(300));

describe('SnsMailEventSource', () => {
  let now: number;
  let asked: string[];
  let answer: (url: string) => Response | Promise<Response>;
  let logged: string;
  let source: SnsMailEventSource;

  beforeEach(() => {
    now = NOW.getTime();
    asked = [];
    logged = '';
    answer = () => new Response(amazon.pem);
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void (logged += inspect(line, { depth: 9 })));
    }
    source = new SnsMailEventSource(
      SES_SERVER,
      async (url, init) => {
        expect(init.redirect).toBe('error');
        asked.push(url);
        return answer(url);
      },
      () => now,
    );
  });
  afterEach(() => jest.restoreAllMocks());

  const message = (signed: object = {}, after: object = {}) =>
    snsMessage(amazon.privateKey, NOW, { ...signed }, { ...after });

  it('takes a signed message of our topic, with and without a subject', async () => {
    for (const more of [{}, { Subject: 'Amazon SES' }]) {
      const read = await source.verify(message({ Message: 'the event', ...more }));
      expect(read).toMatchObject({ type: 'Notification', text: 'the event' });
      expect(String((read as { at: Temporal.Instant }).at)).toBe('2027-01-10T02:00:00Z');
    }
    expect(asked).toEqual([CERTIFICATE_URL]);
  });

  it.each<[string, Buffer]>([
    ['another topic', message({ TopicArn: `${SES_SERVER.eventsTopicArn}-2` })],
    [
      'another account',
      message({ TopicArn: 'arn:aws:sns:ap-southeast-2:999999999999:mail-events' }),
    ],
    ['signature version 1', message({}, { SignatureVersion: '1' })],
    ['another type', message({}, { Type: 'Else' })],
    ['a type of the object itself', message({}, { Type: 'constructor' })],
    ['a missing field', message({}, { MessageId: undefined })],
    ['a time of three hours ago', message({ Timestamp: '2027-01-09T23:00:00.000Z' })],
    ['a time ahead of us', message({ Timestamp: '2027-01-10T02:10:00.000Z' })],
    ['no JSON', Buffer.from('hello')],
    ['a list', Buffer.from('[]')],
    ['bytes that are no UTF-8', Buffer.from([0x22, 0xff, 0x22])],
    ...[
      'http://sns.ap-southeast-2.amazonaws.com/SimpleNotificationService-',
      'https://sns.ap-southeast-2.amazonaws.com.evil.test/SimpleNotificationService-',
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-',
      'https://sns-ap-southeast-2.amazonaws.com/SimpleNotificationService-',
      'https://user@sns.ap-southeast-2.amazonaws.com/SimpleNotificationService-',
      'https://bucket.s3.ap-southeast-2.amazonaws.com/SimpleNotificationService-',
      'https://sns.ap-southeast-2.amazonaws.com/x/../SimpleNotificationService-',
    ].map((start): [string, Buffer] => [
      `a certificate at ${start}`,
      message({}, { SigningCertURL: `${start}${'0a'.repeat(16)}.pem` }),
    ]),
    ['a query on the certificate', message({}, { SigningCertURL: `${CERTIFICATE_URL}?a=b` })],
  ])('refuses %s without a request to anybody', async (_case, body) => {
    expect(await source.verify(body)).toBe('invalid');
    expect(asked).toEqual([]);
  });

  it.each<[string, Buffer]>([
    ['a stranger’s signature', snsMessage(stranger.privateKey, NOW)],
    ['a changed text', message({ Message: 'one' }, { Message: 'two' })],
    ['a changed time', message({}, { Timestamp: '2027-01-10T01:59:59.000Z' })],
    ['a subject added later', message({}, { Subject: 'new' })],
  ])('refuses %s', async (_case, body) => {
    expect(await source.verify(body)).toBe('invalid');
  });

  it.each<[string, () => Response | Promise<Response>]>([
    ['is not reached', () => Promise.reject(new Error('down'))],
    ['answers an error', () => new Response('', { status: 503 })],
    ['is too long', () => new Response(amazon.pem + ' '.repeat(20_000))],
    ['is no certificate', () => new Response('<html>')],
    ['has ended', () => new Response(signingPair(inDays(-9), inDays(-1)).pem)],
    ['has a short key', () => new Response(signingPair(inDays(-1), inDays(9), 1024).pem)],
  ])('asks Amazon to try again when the certificate %s', async (_case, broken) => {
    answer = broken;
    expect(await source.verify(message())).toBe('unavailable');
    // Not asked again within the minute, then it is.
    answer = () => new Response(amazon.pem);
    expect(await source.verify(message())).toBe('unavailable');
    expect(asked).toHaveLength(1);
    now += 61_000;
    expect(await source.verify(message())).toMatchObject({ type: 'Notification' });
  });

  it('asks for few certificates, whatever addresses are sent, and keeps the good one', async () => {
    expect(await source.verify(message())).toMatchObject({ type: 'Notification' });
    answer = () => new Response('', { status: 404 });
    for (let n = 0; n < 20; n += 1) {
      const url = CERTIFICATE_URL.replace(/0a0a\.pem$/, `${(0x1000 + n).toString(16)}.pem`);
      expect(await source.verify(message({}, { SigningCertURL: url }))).toBe('unavailable');
    }
    expect(asked).toHaveLength(4);
    expect(await source.verify(message())).toMatchObject({ type: 'Notification' });
  });

  it('renews a key in use while it serves, also while invented addresses use up the fetches', async () => {
    const at = (hours: number) => {
      now = NOW.getTime() + hours * 3_600_000;
      return source.verify(snsMessage(amazon.privateKey, new Date(now), {}, {}));
    };
    await at(0);
    asked = [];
    await at(11);
    expect(asked).toEqual([]);
    now += 2 * 3_600_000;
    answer = (url) =>
      url === CERTIFICATE_URL ? new Response(amazon.pem) : new Response('', { status: 404 });
    for (let n = 0; n < 9; n += 1) {
      const url = CERTIFICATE_URL.replace(/0a0a\.pem$/, `${(0x1000 + n).toString(16)}.pem`);
      await source.verify(
        snsMessage(amazon.privateKey, new Date(now), {}, { SigningCertURL: url }),
      );
    }
    asked = [];
    expect(await at(13)).toMatchObject({ type: 'Notification' });
    expect(asked).toEqual([CERTIFICATE_URL]);
    // Renewed at 13 hours, so it still serves after its first day.
    answer = () => new Response('', { status: 500 });
    expect(await at(25)).toMatchObject({ type: 'Notification' });
  });

  it('confirms a subscription at our own address, not at the one in the message', async () => {
    const read = await source.verify(
      message({ Type: 'SubscriptionConfirmation', SubscribeURL: 'https://evil.test/' }),
    );
    expect(read).toEqual({ type: 'SubscriptionConfirmation', token: 'token-canary' });
    asked = [];
    answer = () => new Response('<ConfirmSubscriptionResponse/>');
    expect(await source.confirm('token-canary&Action=DeleteTopic')).toBe(true);
    expect(asked).toEqual([
      `${SNS_HOST}/?Action=ConfirmSubscription&TopicArn=${encodeURIComponent(SES_SERVER.eventsTopicArn)}` +
        '&Token=token-canary%26Action%3DDeleteTopic&Version=2010-03-31',
    ]);
    answer = () => new Response('', { status: 500 });
    expect(await source.confirm('token-canary')).toBe(false);
  });

  it('says when somebody stopped the messages', async () => {
    expect(await source.verify(message({ Type: 'UnsubscribeConfirmation' }))).toMatchObject({
      type: 'UnsubscribeConfirmation',
    });
  });

  it('checks nothing on a server that is not set up', async () => {
    expect(await new SnsMailEventSource(null).verify(message())).toBe('unavailable');
    expect(await new SnsMailEventSource(null).confirm('token')).toBe(false);
  });

  it('logs why, never the message or its token', async () => {
    const secret = { Type: 'SubscriptionConfirmation', Message: 'body-canary' };
    await source.verify(message(secret, { Token: 'changed-canary' }));
    answer = () => new Response('', { status: 500 });
    await source.confirm('token-canary');
    expect(logged).toContain('signature');
    expect(logged).not.toContain('canary');
  });
});
