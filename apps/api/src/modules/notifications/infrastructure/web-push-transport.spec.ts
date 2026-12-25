import { Logger } from '@nestjs/common';
import {
  FakeBrowser,
  FakePushService,
  vapidClaimsOf,
  vapidForTest,
} from '../../../../test/support/fake-push-service';
import type { PushMessage } from '../domain/push-device';
import { outcomeOf, WebPushTransport } from './web-push-transport';

// The Web Push requests against a push service on this machine: what arrives is decrypted and its
// VAPID signature verified independently of the library that made them.

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/secret-device-address';
const MESSAGE: PushMessage = { v: 1, kind: 'new-order', waiting: 3 };

describe('WebPushTransport', () => {
  const service = new FakePushService();
  const vapid = vapidForTest();
  const browser = new FakeBrowser(ENDPOINT);
  const transport = new WebPushTransport(vapid, service.fetch);
  let logged: unknown[];

  beforeAll(() => service.start());
  afterAll(() => service.stop());
  beforeEach(() => {
    service.received.length = 0;
    service.answer = () => 201;
    logged = [];
    for (const level of ['log', 'warn', 'error'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation((...[line]: unknown[]) => {
        logged.push(line);
      });
    }
  });
  afterEach(() => jest.restoreAllMocks());

  it('sends an encrypted message only this browser can read, signed by the platform', async () => {
    await expect(transport.send(browser.subscription, MESSAGE)).resolves.toBe('sent');
    expect(service.received).toHaveLength(1);
    const [{ endpoint, headers, body }] = service.received as [(typeof service.received)[0]];
    expect(endpoint).toBe(ENDPOINT);
    expect(headers).toMatchObject({
      'content-encoding': 'aes128gcm',
      'content-length': String(body.length),
      ttl: '1800',
      urgency: 'high',
      topic: 'orders',
    });
    expect(body.toString('latin1')).not.toContain('new-order');
    expect(browser.decrypt(body)).toEqual(MESSAGE);
    expect(() => new FakeBrowser(ENDPOINT).decrypt(body)).toThrow();

    const { key, claims } = vapidClaimsOf(headers.authorization!);
    expect(key).toBe(vapid.publicKey);
    expect(claims).toEqual({
      aud: 'https://fcm.googleapis.com',
      sub: vapid.subject,
      exp: expect.any(Number) as number,
    });
    const { exp } = claims as { exp: number };
    expect(exp).toBeGreaterThan(Date.now() / 1000);
    expect(exp).toBeLessThanOrEqual(Date.now() / 1000 + 24 * 3600);
    expect(logged).toEqual([]);
  });

  it('keeps and replaces a campaign notification as it is told', async () => {
    const message = {
      v: 1,
      kind: 'campaign',
      title: 'Fresh dates',
      body: 'From shops near you.',
      path: '/go/fresh-dates',
      language: 'en',
    } as const;
    const topic = '0'.repeat(32);
    const delivery = { ttlSeconds: 600, topic, urgency: 'normal' } as const;
    await expect(transport.send(browser.subscription, message, delivery)).resolves.toBe('sent');
    const [{ headers, body }] = service.received as [(typeof service.received)[0]];
    expect(headers).toMatchObject({ ttl: '600', urgency: 'normal', topic });
    expect(browser.decrypt(body)).toEqual(message);
  });

  it.each([
    [200, 'sent'],
    [202, 'sent'],
    [404, 'gone'],
    [410, 'gone'],
    [429, 'failed'],
    [500, 'failed'],
    [503, 'failed'],
    [400, 'refused'],
    [401, 'refused'],
    [403, 'refused'],
    [413, 'refused'],
  ] as const)('answers status %i as %s', async (status, outcome) => {
    service.answer = () => status;
    await expect(transport.send(browser.subscription, MESSAGE)).resolves.toBe(outcome);
    expect(outcomeOf(status)).toBe(outcome);
  });

  it('never follows a redirect', async () => {
    service.answer = () => 307;
    await expect(transport.send(browser.subscription, MESSAGE)).resolves.toBe('refused');
    expect(service.received).toHaveLength(1);
  });

  it('gives up on a service that does not answer', async () => {
    service.answer = () => 'hang';
    const impatient = new WebPushTransport(vapid, service.fetch, 50);
    await expect(impatient.send(browser.subscription, MESSAGE)).resolves.toBe('failed');
  });

  it.each([
    'https://169.254.169.254/latest/meta-data',
    'https://evil.example/fcm.googleapis.com',
    'http://fcm.googleapis.com/x',
  ])('calls nothing for the stored address %s', async (endpoint) => {
    const stored = { ...browser.subscription, endpoint };
    await expect(transport.send(stored, MESSAGE)).resolves.toBe('gone');
    expect(service.received).toEqual([]);
  });

  it('calls nothing for a key that is no point of the curve', async () => {
    const stored = { ...browser.subscription, p256dh: `B${'a'.repeat(86)}` };
    await expect(transport.send(stored, MESSAGE)).resolves.toBe('gone');
    expect(service.received).toEqual([]);
  });

  it('is off without a VAPID pair', async () => {
    const off = new WebPushTransport(null, service.fetch);
    expect(off.publicKey).toBeNull();
    await expect(off.send(browser.subscription, MESSAGE)).resolves.toBe('refused');
    expect(service.received).toEqual([]);
  });

  it('logs the host and a code, never the address, a key or the message', async () => {
    const { p256dh, auth } = browser.subscription;
    service.answer = () => 410;
    await transport.send(browser.subscription, MESSAGE);
    await new WebPushTransport(vapid, () =>
      Promise.reject(new Error(`connect ${ENDPOINT} ${auth}`)),
    ).send(browser.subscription, MESSAGE);
    await transport.send({ ...browser.subscription, p256dh: `B${'a'.repeat(86)}` }, MESSAGE);
    expect(logged).toHaveLength(3);
    const text = JSON.stringify(logged);
    for (const secret of ['secret-device-address', p256dh, auth, vapid.privateKey, 'waiting']) {
      expect(text).not.toContain(secret);
    }
  });
});
