import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import request from 'supertest';
import { isMailEventsPath } from '../src/configure-app';
import {
  MAIL_BLOCK_REPOSITORY,
  type MailBlockEvent,
} from '../src/modules/notifications/application/ports/mail-block.repository';
import { MAIL_EVENT_SOURCE } from '../src/modules/notifications/application/ports/mail-event-source';
import { SnsMailEventSource } from '../src/modules/notifications/infrastructure/sns-mail-event-source';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { SES_SERVER, sesEvent, signingPair, snsMessage } from './support/sns-fakes';
import { createTestApp, type LogLine } from './support/test-app';

// The bounces and complaints of Amazon SES over HTTP (Connections PR 9): the real raw-body parser,
// guards, controller, gate, use case and signature check; Amazon is a stand-in and the store is in
// memory. The Market is the path's, no session is needed, and an answer says nothing but its code.

const HOUR = 60 * 60 * 1000;
const NOW = new Date();
const amazon = signingPair(new Date(NOW.getTime() - HOUR), new Date(NOW.getTime() + 24 * HOUR));
const ENV = {
  MAIL_SES_EVENTS_TOPIC_ARN: SES_SERVER.eventsTopicArn,
  MAIL_SES_CONFIGURATION_SET: SES_SERVER.configurationSet,
  MAIL_BLOCK_HMAC_KEY_K1: Buffer.alloc(32, 7).toString('base64'),
};
const path = (market: string) => `/notifications/mail-events/ses/${market}`;

describe('the mail events of Amazon SES over HTTP', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let recorded: { market: string; event: MailBlockEvent }[];
  let storeDown: boolean;
  let amazonDown: boolean;

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({
      env: ENV,
      override: (builder) =>
        builder
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(MAIL_BLOCK_REPOSITORY)
          .useValue({
            record: (market: { marketId: string }, event: MailBlockEvent) => {
              if (storeDown) return Promise.reject(new Error('down'));
              recorded.push({ market: market.marketId, event });
              return Promise.resolve(true);
            },
          })
          .overrideProvider(MAIL_EVENT_SOURCE)
          .useFactory({
            factory: () =>
              new SnsMailEventSource(SES_SERVER, () =>
                amazonDown
                  ? Promise.reject(new Error('down'))
                  : Promise.resolve(new Response(amazon.pem)),
              ),
          }),
    }));
  });
  afterAll(() => app.close());
  beforeEach(() => {
    recorded = [];
    storeDown = false;
    amazonDown = false;
    logLines.length = 0;
  });

  const eventOf = (market: string, change: Parameters<typeof sesEvent>[1] = {}) =>
    sesEvent(market, { to: ['someone.canary@example.test'], ...change });
  const post = (market: string, body: Buffer, type = 'text/plain; charset=UTF-8') =>
    request(app.getHttpServer())
      .post(path(market))
      .set('Content-Type', type)
      .set('x-amz-sns-message-type', 'Notification')
      .send(body.toString('utf8'));
  const signed = (Message: string, after = {}) =>
    snsMessage(amazon.privateKey, NOW, { Message }, after);
  const codeOf = (res: request.Response) => (res.body as { code?: string }).code;

  it('asks Amazon to try again while its certificate cannot be read', async () => {
    amazonDown = true;
    const res = await post('AU', signed(eventOf('AU')));
    expect([res.status, codeOf(res)]).toEqual([503, 'notifications.mail-event-unavailable']);
    expect(recorded).toEqual([]);
  });

  describe('once it can', () => {
    beforeAll(async () => {
      // The failed read of the test above is not asked again within a minute: a clean source.
      await app.close();
      ({ app, logLines } = await createTestApp({
        env: ENV,
        override: (builder) =>
          builder
            .overrideProvider(UNIT_OF_WORK)
            .useValue(new FakeUnitOfWork())
            .overrideProvider(MAIL_BLOCK_REPOSITORY)
            .useValue({
              record: (market: { marketId: string }, event: MailBlockEvent) => {
                if (storeDown) return Promise.reject(new Error('down'));
                recorded.push({ market: market.marketId, event });
                return Promise.resolve(true);
              },
            })
            .overrideProvider(MAIL_EVENT_SOURCE)
            .useValue(
              new SnsMailEventSource(SES_SERVER, () => Promise.resolve(new Response(amazon.pem))),
            ),
      }));
    });

    it.each(['AU', 'ZZ'])(
      'takes a bounce of market %s as text/plain, without a session',
      async (m) => {
        const res = await post(m, signed(eventOf(m)));
        expect([res.status, res.body]).toEqual([200, { received: true }]);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(recorded).toHaveLength(1);
        expect(recorded[0]!.market).toBe(m);
        const at = recorded[0]!.event.eventAt;
        expect(Temporal.Instant.compare(at, Temporal.Instant.from(NOW.toISOString()))).toBe(0);
        expect((await post(m, signed(eventOf(m)), 'application/json')).status).toBe(200);
      },
    );

    it('accepts and drops an event of a mail of another Market', async () => {
      expect((await post('ZZ', signed(eventOf('AU')))).status).toBe(200);
      expect(recorded).toEqual([]);
    });

    it('refuses a changed message, another body type and an unknown Market', async () => {
      const changed = await post(
        'AU',
        signed(eventOf('AU'), { Message: eventOf('AU', { to: [] }) }),
      );
      expect([changed.status, codeOf(changed)]).toEqual([403, 'notifications.mail-event-invalid']);
      const xml = await post('AU', signed(eventOf('AU')), 'application/xml');
      expect([xml.status, codeOf(xml)]).toEqual([415, 'request.body-unsupported']);
      expect((await post('QQ', signed(eventOf('AU')))).status).toBeGreaterThanOrEqual(400);
      const long = await post('AU', Buffer.alloc(70 * 1024, 'a'));
      expect(long.status).toBe(413);
      expect(recorded).toEqual([]);
    });

    it('does not say "received" when it could not be stored', async () => {
      storeDown = true;
      expect((await post('AU', signed(eventOf('AU')))).status).toBeGreaterThanOrEqual(500);
    });

    it('has no address and no message in any log line', () => {
      expect(JSON.stringify(logLines)).not.toContain('canary');
    });
  });
});

it('knows its own path only', () => {
  expect(isMailEventsPath('/notifications/mail-events/ses/AU?x=1')).toBe(true);
  for (const url of [
    undefined,
    '/notifications/mail-events/ses/',
    '/notifications/mail-events/ses/AU/x',
    '/x',
  ]) {
    expect(isMailEventsPath(url)).toBe(false);
  }
});
