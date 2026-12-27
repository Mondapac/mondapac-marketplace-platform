import { inspect } from 'node:util';
import { Logger } from '@nestjs/common';
import { SES_SERVER } from '../../../../test/support/sns-fakes';
import { testMarketId } from '../../../../test/support/test-config';
import { MailSendError, type OutgoingMail } from '../mail-transport';
import { isPlainAddress, senderHeader } from './mail-headers';
import { sesFailure, SesMailAdapter, type SesFetch } from './ses-mail-adapter';

// The adapter for Amazon SES against written answers (Connections PR 9). Nothing reaches a network; the
// key is Amazon's published example.

const KEY = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};
const SERVER = { ...SES_SERVER, blockKeys: { keys: { 1: 'k'.repeat(43) }, currentVersion: 1 } };
const MAIL: OutgoingMail = {
  mail: 'notifications.order-confirmation',
  marketId: testMarketId('AU'),
  family: 'account',
  to: 'someone@example.test',
  from: { address: 'no-reply@au.mondapac.test', name: 'Mondapac' },
  subject: 'Your order',
  text: 'text-canary',
  html: '<p>html-canary</p>',
};

describe('SesMailAdapter', () => {
  let calls: Parameters<SesFetch>[];
  let answer: () => Response | Promise<Response>;
  let logged: string;
  beforeEach(() => {
    calls = [];
    logged = '';
    answer = () => new Response('{"MessageId":"1"}');
    for (const level of ['log', 'warn', 'error'] as const) {
      jest
        .spyOn(Logger.prototype, level)
        .mockImplementation((...line: unknown[]) => void (logged += inspect(line, { depth: 9 })));
    }
  });
  afterEach(() => jest.restoreAllMocks());

  const adapter = (key: typeof KEY | null = KEY, server: typeof SERVER | null = SERVER) =>
    new SesMailAdapter(
      server,
      () => key,
      async (...call) => {
        calls.push(call);
        return answer();
      },
      () => new Date('2027-01-10T02:00:00Z'),
      200,
    );
  const failureOf = async (sent: Promise<void>) => {
    const error: unknown = await sent.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(MailSendError);
    return (error as MailSendError).code;
  };

  it('sends one signed request, to one recipient, with both parts and our tags', async () => {
    await adapter().send(MAIL);
    expect(calls).toHaveLength(1);
    const [url, init] = calls[0]!;
    expect(url).toBe('https://email.ap-southeast-2.amazonaws.com/v2/email/outbound-emails');
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(init.headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20270110\/ap-southeast-2\/ses\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[0-9a-f]{64}$/,
    );
    expect(JSON.parse(init.body)).toEqual({
      FromEmailAddress: '"Mondapac" <no-reply@au.mondapac.test>',
      Destination: { ToAddresses: ['someone@example.test'] },
      Content: {
        Simple: {
          Subject: { Data: 'Your order', Charset: 'UTF-8' },
          Body: {
            Text: { Data: 'text-canary', Charset: 'UTF-8' },
            Html: { Data: '<p>html-canary</p>', Charset: 'UTF-8' },
          },
        },
      },
      ConfigurationSetName: 'mondapac',
      EmailTags: [
        { Name: 'market', Value: 'AU' },
        { Name: 'recipient', Value: 'customer' },
      ],
    });
  });

  it('adds the one-click unsubscribe of a marketing mail (RFC 8058)', async () => {
    const listUnsubscribe = 'https://api.example.test/notifications/unsubscribe/AU?token=u1.abc';
    await adapter().send({ ...MAIL, listUnsubscribe });
    const body = JSON.parse(calls[0]![1].body) as { Content: { Simple: { Headers: unknown } } };
    expect(body.Content.Simple.Headers).toEqual([
      { Name: 'List-Unsubscribe', Value: `<${listUnsubscribe}>` },
      { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
    ]);
  });

  it('sends nothing without a key or the server’s own set-up', async () => {
    expect(await failureOf(adapter(null).send(MAIL))).toBe('mail.transport-unconfigured');
    expect(await failureOf(adapter(KEY, null).send(MAIL))).toBe('mail.transport-unconfigured');
    expect(calls).toEqual([]);
  });

  it.each<[string, Partial<OutgoingMail>]>([
    ['two recipients', { to: 'a@example.test,b@example.test' }],
    ['a name beside the address', { to: 'A <a@example.test>' }],
    ['a line break in the address', { to: 'a@example.test\r\nBcc: b@example.test' }],
    ['a line break in the subject', { subject: 'Hello\r\nBcc: b@example.test' }],
    ['a line break in the sender', { from: { address: 'a@example.test', name: 'A\nB' } }],
    ['a sender that is no address', { from: { address: 'a@example.test>', name: 'A' } }],
    ['a line break in the unsubscribe link', { listUnsubscribe: 'https://a.test/\r\nX: 1' }],
  ])('refuses %s before a request leaves', async (_case, change) => {
    expect(await failureOf(adapter().send({ ...MAIL, ...change }))).toBe('mail.transport-refused');
    expect(calls).toEqual([]);
  });

  it('says "may have been sent" unless the connection never stood', async () => {
    const down = (code: string) => () =>
      Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code } }));
    for (const [broken, code] of [
      [down('ECONNREFUSED'), 'mail.transport-unreachable'],
      [down('ENOTFOUND'), 'mail.transport-unreachable'],
      [down('ECONNRESET'), 'mail.transport-timeout'],
      [() => Promise.reject(new Error('timed out')), 'mail.transport-timeout'],
    ] as const) {
      answer = broken;
      expect(await failureOf(adapter().send(MAIL))).toBe(code);
    }
    expect(calls).toHaveLength(4);
  });

  it('never logs the address, the texts, the key or what Amazon says about them', async () => {
    answer = () =>
      new Response('{"message":"someone@example.test is not verified"}', {
        status: 400,
        headers: { 'x-amzn-errortype': 'MessageRejected:http://internal/' },
      });
    expect(await failureOf(adapter().send(MAIL))).toBe('mail.transport-refused');
    expect(logged).toContain('MessageRejected');
    expect(logged).not.toMatch(/someone|canary|AKIA|wJalr|not verified/);
  });
});

it.each([
  [400, 'MessageRejected', 'mail.transport-refused'],
  [400, 'BadRequestException', 'mail.transport-refused'],
  [400, 'AccountSuspendedException', 'mail.transport-unconfigured'],
  [400, 'SendingPausedException', 'mail.transport-unconfigured'],
  [400, 'LimitExceededException', 'mail.transport-unconfigured'],
  [403, 'AccessDeniedException', 'mail.transport-unconfigured'],
  [404, 'NotFoundException', 'mail.transport-unconfigured'],
  [429, 'TooManyRequestsException', 'mail.transport-unreachable'],
  [400, 'ThrottlingException', 'mail.transport-unreachable'],
  [503, 'ServiceUnavailable', 'mail.transport-unreachable'],
  [503, null, 'mail.transport-timeout'],
  [500, 'InternalFailure', 'mail.transport-timeout'],
  [408, null, 'mail.transport-timeout'],
  [302, null, 'mail.transport-timeout'],
] as const)('reads %i %s as %s', (status, type, code) => {
  expect(sesFailure(status, type)).toBe(code);
});

it('writes a sender name safely, and one that is not ASCII as encoded words', () => {
  expect(senderHeader('A "b" \\', 'a@example.test')).toBe('"A \\"b\\" \\\\" <a@example.test>');
  expect(senderHeader(' ', 'a@example.test')).toBe('a@example.test');
  const long = 'مونداپک بازار استرالیا و دوستان خوب ما در بریزبن';
  const header = senderHeader(long, 'a@example.test')!;
  const words = header.slice(0, header.lastIndexOf(' <')).split(' ');
  expect(words.every((word) => word.length <= 75)).toBe(true);
  expect(
    words.map((word) => Buffer.from(word.slice(10, -2), 'base64').toString('utf8')).join(''),
  ).toBe(long);
  expect(senderHeader('\ud800', 'a@example.test')).toBeNull();
  expect(isPlainAddress('jürgen@example.test')).toBe(false);
});
