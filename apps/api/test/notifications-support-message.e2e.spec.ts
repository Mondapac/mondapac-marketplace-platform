import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok } from '@mondapac/shared-kernel';
import request from 'supertest';
import { SendSupportMessage } from '../src/modules/notifications/application/use-cases/send-support-message.use-case';
import { MailSendError } from '../src/platform/mail/mail-transport';
import { IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';

// The storefront contact form route over HTTP (footer pages phase 2): the real guards and
// controller with a stub use case, so this proves the storefront origin, the closed JSON body,
// the 202 answer, the status of each refusal and `no-store`. The use case has its own spec.

const KEY = Buffer.alloc(32, 0x3c).toString('base64');
const BFF_ENV = {
  TRUSTED_BFF_CIDRS: '127.0.0.1/32,::1/128',
  CLIENT_ADDRESS_KEYS: `storefront:127.0.0.1/32,::1/128:${KEY}`,
};
/** test/fixtures/markets/ZZ.json: `allowedOrigins.customer`. */
const STOREFRONT = 'https://storefront.zz.test';
const PATH = '/notifications/support-messages';
const BODY = {
  name: 'Sara',
  email: 'sara@example.com',
  orderReference: 'MP-7K3D-9QXA',
  topic: 'order-problem',
  message: 'One jar arrived broken.',
};
let clients = 0;

function proof(): string {
  clients += 1;
  const client = `198.19.0.${clients}`;
  const t = String(Math.floor(Date.now() / 1000));
  const s = createHmac('sha256', Buffer.from(KEY, 'base64'))
    .update(`v1\nstorefront\n${t}\n${client}\nZZ`, 'utf8')
    .digest('base64url');
  return `v1;k=storefront;t=${t};a=${client};s=${s}`;
}

const fromStorefront = (origin = STOREFRONT) => ({
  'x-market-id': 'ZZ',
  'x-client-address': proof(),
  origin,
  'sec-fetch-site': 'same-origin',
});

describe('the contact form route', () => {
  let app: NestExpressApplication;
  let next: unknown;
  let calls: { actor: string; input: unknown }[];
  const post = (headers: Record<string, string>, body: unknown = BODY) =>
    request(app.getHttpServer())
      .post(PATH)
      .set(headers)
      .send(body as object);

  beforeAll(async () => {
    ({ app } = await createTestApp({
      env: BFF_ENV,
      panelOrigins: true,
      override: (builder) =>
        new IdentityFakes()
          .override(builder)
          .overrideProvider(SendSupportMessage)
          .useValue({
            execute: (context: { actor: { kind: string } }, input: unknown) => {
              calls.push({ actor: context.actor.kind, input });
              return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
            },
          }),
    }));
  });
  afterAll(() => app.close());
  beforeEach(() => {
    calls = [];
    next = ok({ sent: true });
  });

  it('takes the form from the storefront as an anonymous call and answers 202', async () => {
    const response = await post(fromStorefront());
    expect(response.status).toBe(202);
    expect(response.body).toEqual({ sent: true });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ actor: 'anonymous', input: BODY }]);
  });

  it('refuses another origin', async () => {
    const response = await post(fromStorefront('https://evil.example'));
    expect(response.status).toBe(403);
    expect(response.body).toMatchObject({ code: 'request.csrf' });
    expect(calls).toEqual([]);
  });

  it('refuses an unknown field and a body that is not JSON', async () => {
    const extra = await post(fromStorefront(), { ...BODY, bcc: 'x@y.z' });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'bcc', code: 'unknown-field' }] },
    });
    const form = await request(app.getHttpServer())
      .post(PATH)
      .set(fromStorefront())
      .type('form')
      .send('name=Sara');
    expect(form.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('answers each refusal with its status', async () => {
    next = err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
    expect((await post(fromStorefront())).status).toBe(400);
    next = err({ code: 'notifications.support-unavailable' });
    const none = await post(fromStorefront());
    expect(none.status).toBe(503);
    expect(none.body).toMatchObject({ code: 'notifications.support-unavailable' });
    next = new MailSendError('mail.transport-unreachable');
    const down = await post(fromStorefront());
    expect(down.status).toBe(503);
    expect(down.body).toMatchObject({ code: 'notifications.mail-unavailable' });
  });
});
