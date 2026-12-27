import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SendLinkMail } from '../src/modules/identity/application/use-cases/send-link-mail.use-case';
import { OrderAlertsRead } from '../src/modules/sellers/application/use-cases/order-alerts-read.use-case';
import { OrderAlertsSave } from '../src/modules/sellers/application/use-cases/order-alerts-save.use-case';
import { StoreHoursRead } from '../src/modules/sellers/application/use-cases/store-hours-read.use-case';
import { StoreHoursSave } from '../src/modules/sellers/application/use-cases/store-hours-save.use-case';
import { StoreClosingPreview } from '../src/modules/sellers/application/use-cases/store-closing-preview.use-case';
import { StoreClosingSave } from '../src/modules/sellers/application/use-cases/store-closing-save.use-case';
import { StoreStatusEnd } from '../src/modules/sellers/application/use-cases/store-status-end.use-case';
import { StoreStatusRead } from '../src/modules/sellers/application/use-cases/store-status-read.use-case';
import { StoreStatusSetShort } from '../src/modules/sellers/application/use-cases/store-status-set.use-case';
import { StoreSettingsMinimumOrderHistory } from '../src/modules/sellers/application/use-cases/store-settings-minimum-order-history.use-case';
import { StoreSettingsRead } from '../src/modules/sellers/application/use-cases/store-settings-read.use-case';
import { StoreSettingsSaveMinimumOrder } from '../src/modules/sellers/application/use-cases/store-settings-save-minimum-order.use-case';
import { StoreSettingsSaveHandledAllergens } from '../src/modules/sellers/application/use-cases/store-settings-save-handled-allergens.use-case';
import { IdentityFakes } from './support/identity-fakes';
import { SharedTestApps } from './support/shared-test-app';
import { noApplicationSent } from './support/no-application-sent';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller's store settings over HTTP (sellers design 18; CRT-05): the real guards, the real
// controller and a real seller session (identity's database ports as in-memory fakes). The two
// use cases are recording stubs for the mapping tests (their behaviour is in their spec); one
// test keeps the real use cases to prove the wiring and the gate: a seller whose file is not
// approved is refused, a visitor is 401. The approved path on PostgreSQL is in
// test/db/sellers-minimum-order.db-spec.ts.

const PASSWORD = 'correct horse battery staple';
const EMAIL = 'Owner@Example.com';
const NAME = 'Amina Rahman';
const fakes = new IdentityFakes();

type Failure = { code: string; [key: string]: unknown };

/** A use case that records its calls and answers the result a test chose. */
class Stub {
  calls: { context: CallContext; input: unknown }[] = [];
  next: Result<unknown, Failure> = { ok: true, value: {} };
  execute(context: CallContext, input: unknown): Promise<Result<unknown, Failure>> {
    this.calls.push({ context, input });
    return Promise.resolve(this.next);
  }
}

const cookieOf = (setCookie: unknown): string => {
  const [line] = Array.isArray(setCookie) ? (setCookie as string[]) : [String(setCookie)];
  return line!.split(';', 1)[0]!;
};

describe('the seller store settings over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  const stubs = {
    read: new Stub(),
    save: new Stub(),
    history: new Stub(),
    allergens: new Stub(),
    alertsRead: new Stub(),
    alertsSave: new Stub(),
    hoursRead: new Stub(),
    hoursSave: new Stub(),
    statusRead: new Stub(),
    statusSet: new Stub(),
    statusEnd: new Stub(),
    closingPreview: new Stub(),
    closingSave: new Stub(),
  };
  const http = () => request(app.getHttpServer());

  async function boot(stubbed: boolean) {
    ({ app } = await apps.get(stubbed ? 'stubbed' : 'real', {
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) => {
        const faked = fakes.override(builder);
        return stubbed
          ? faked
              .overrideProvider(StoreSettingsRead)
              .useValue(stubs.read)
              .overrideProvider(StoreSettingsSaveMinimumOrder)
              .useValue(stubs.save)
              .overrideProvider(StoreSettingsMinimumOrderHistory)
              .useValue(stubs.history)
              .overrideProvider(StoreSettingsSaveHandledAllergens)
              .useValue(stubs.allergens)
              .overrideProvider(OrderAlertsRead)
              .useValue(stubs.alertsRead)
              .overrideProvider(OrderAlertsSave)
              .useValue(stubs.alertsSave)
              .overrideProvider(StoreHoursRead)
              .useValue(stubs.hoursRead)
              .overrideProvider(StoreHoursSave)
              .useValue(stubs.hoursSave)
              .overrideProvider(StoreStatusRead)
              .useValue(stubs.statusRead)
              .overrideProvider(StoreStatusSetShort)
              .useValue(stubs.statusSet)
              .overrideProvider(StoreStatusEnd)
              .useValue(stubs.statusEnd)
              .overrideProvider(StoreClosingPreview)
              .useValue(stubs.closingPreview)
              .overrideProvider(StoreClosingSave)
              .useValue(stubs.closingSave)
          : faked;
      },
    }));
  }

  const systemOf = (code: string) =>
    testCallContext(testMarketContext(code, PLATFORM_TENANT_ID), 'system', 'my-file-e2e-0001');

  /** Signs a seller up, confirms the email, and answers the session cookie and CSRF token. */
  async function signedIn(code: string) {
    await app.get(SeedRoles).execute(systemOf(code), {});
    const headers = { 'x-market-id': code, ...panelHeaders(code, 'seller') };
    await http()
      .post('/identity/seller/sign-up')
      .set(headers)
      .send({ displayName: NAME, email: EMAIL, password: PASSWORD })
      .expect(202);
    const event = fakes.events
      .filter((e) => e.type === 'identity.one-time-link-requested.v1')
      .at(-1)!;
    const payload = event.payload as { linkId: Id; accountId: Id };
    await app.get(SendLinkMail).execute(systemOf(code), {
      delivery: {
        eventId:
          `0199dddd-0000-7000-8000-${String(fakes.mails.length + 1).padStart(12, '0')}` as Id<'event'>,
        subscriber: 'identity.link-mail',
        attempt: 1,
      },
      linkId: payload.linkId,
      accountId: payload.accountId,
      purpose: 'verify-email',
      aggregateVersion: event.aggregateVersion,
    });
    const token = /#(ml1_[A-Za-z0-9_-]{43})/.exec(fakes.mails.at(-1)!.text)![1]!;
    const confirmed = await http()
      .post('/identity/seller/confirm-email')
      .set(headers)
      .send({ token, password: PASSWORD })
      .expect(200);
    return {
      code,
      headers: {
        ...headers,
        cookie: cookieOf(confirmed.headers['set-cookie']),
        'x-csrf-token': (confirmed.body as { csrfToken: string }).csrfToken,
      },
    };
  }

  beforeEach(() => {
    fakes.reset();
    for (const stub of Object.values(stubs)) {
      stub.calls = [];
      stub.next = { ok: true, value: {} };
    }
  });
  afterAll(() => apps.close());

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const currency = code === 'AU' ? 'AUD' : 'JPY';
    const view = {
      version: 3,
      minimumOrder: { amount: 2500n, currency },
      currency,
      maximumAmount: 100000n,
      handledAllergens: ['milk', 'sesame'],
    };
    const answer = {
      version: 3,
      minimumOrder: { amount: 2500, currency },
      currency,
      maximumAmount: 100000,
      handledAllergens: ['milk', 'sesame'],
    };
    const put = (headers: Record<string, string>, body: unknown) =>
      http()
        .put('/sellers/store-settings/minimum-order')
        .set(headers)
        .send(body as object);

    it('reads the settings with the seller of the session, no-store, numbers as numbers', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.read.next = {
        ok: true,
        value: { ...view, minimumOrder: { amount: 2500n, currency: view.currency } },
      };

      const response = await http().get('/sellers/store-settings').set(session.headers);

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual(answer);
      expect(stubs.read.calls[0]!.context.market.marketId).toBe(code);
      expect(stubs.read.calls[0]!.context.actor).toMatchObject({ population: 'seller' });
    });

    it('answers a null minimum as null', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.read.next = { ok: true, value: { ...view, minimumOrder: null } };

      const response = await http().get('/sellers/store-settings').set(session.headers);

      expect(response.body).toEqual({ ...answer, minimumOrder: null });
    });

    it('sets the minimum: forwards only the two named fields, CSRF required, no-store', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.save.next = { ok: true, value: view };
      const body = { expectedVersion: 2, minimumOrder: { amount: 2500, currency } };

      const noToken = await put({ ...session.headers, 'x-csrf-token': '' }, body);
      const saved = await put(session.headers, body);

      expect(noToken.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual(answer);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(stubs.save.calls).toHaveLength(1);
      expect(stubs.save.calls[0]!.input).toEqual(body);
    });

    it('clears the minimum with null', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.save.next = { ok: true, value: { ...view, minimumOrder: null } };

      const cleared = await put(session.headers, { expectedVersion: 3, minimumOrder: null });

      expect(cleared.status).toBe(200);
      expect(cleared.body).toEqual({ ...answer, minimumOrder: null });
      expect(stubs.save.calls[0]!.input).toEqual({ expectedVersion: 3, minimumOrder: null });
    });

    it.each([
      [
        'a seller id',
        { expectedVersion: 1, minimumOrder: null, sellerId: 'x' },
        'sellerId',
        'unknown-field',
      ],
      ['no expected version', { minimumOrder: null }, 'expectedVersion', 'required'],
      ['no minimumOrder', { expectedVersion: 1 }, 'minimumOrder', 'required'],
      ['a string version', { expectedVersion: '1', minimumOrder: null }, 'expectedVersion', 'type'],
      [
        'a string amount',
        { expectedVersion: 1, minimumOrder: { amount: '2500', currency: 'AUD' } },
        'minimumOrder.amount',
        'type',
      ],
      [
        'a missing currency',
        { expectedVersion: 1, minimumOrder: { amount: 2500 } },
        'minimumOrder.currency',
        'required',
      ],
      [
        'an unknown money field',
        { expectedVersion: 1, minimumOrder: { amount: 1, currency: 'AUD', extra: 1 } },
        'minimumOrder.extra',
        'unknown-field',
      ],
      ['an array body', [], '', 'type'],
    ])(
      'refuses %s as validation.failed without calling the use case',
      async (_n, body, path, fieldCode) => {
        await boot(true);
        const session = await signedIn(code);

        const response = await put(session.headers, body);

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: expect.arrayContaining([{ path, code: fieldCode }]) as unknown },
        });
        expect(stubs.save.calls).toHaveLength(0);
      },
    );

    describe('the allergens handled on site (diet and allergen plan, DA1)', () => {
      const putAllergens = (headers: Record<string, string>, body: unknown) =>
        http()
          .put('/sellers/store-settings/handled-allergens')
          .set(headers)
          .send(body as object);

      it('saves the list: forwards only the two named fields, CSRF required, no-store', async () => {
        await boot(true);
        const session = await signedIn(code);
        stubs.allergens.next = { ok: true, value: view };
        const body = { expectedVersion: 3, handledAllergens: ['sesame', 'milk'] };

        const noToken = await putAllergens({ ...session.headers, 'x-csrf-token': '' }, body);
        const saved = await putAllergens(session.headers, body);

        expect(noToken.body).toEqual({ statusCode: 403, code: 'request.csrf' });
        expect(saved.status).toBe(200);
        expect(saved.body).toEqual(answer);
        expect(saved.headers['cache-control']).toBe('no-store');
        expect(stubs.allergens.calls).toHaveLength(1);
        expect(stubs.allergens.calls[0]!.input).toEqual(body);
        expect(stubs.allergens.calls[0]!.context.actor).toMatchObject({ population: 'seller' });
      });

      it.each([
        [
          'a seller id',
          { expectedVersion: 1, handledAllergens: [], sellerId: 'x' },
          'sellerId',
          'unknown-field',
        ],
        ['no expected version', { handledAllergens: [] }, 'expectedVersion', 'required'],
        ['no list', { expectedVersion: 1 }, 'handledAllergens', 'required'],
        [
          'a string list',
          { expectedVersion: 1, handledAllergens: 'milk' },
          'handledAllergens',
          'type',
        ],
        ['an array body', [], '', 'type'],
      ])(
        'refuses %s as validation.failed without calling the use case',
        async (_n, body, path, fieldCode) => {
          await boot(true);
          const session = await signedIn(code);

          const response = await putAllergens(session.headers, body);

          expect(response.status).toBe(400);
          expect(response.body).toMatchObject({
            code: 'validation.failed',
            details: { fields: expect.arrayContaining([{ path, code: fieldCode }]) as unknown },
          });
          expect(stubs.allergens.calls).toHaveLength(0);
        },
      );

      it('answers an unknown code from the use case as 400 and a stale version as 409', async () => {
        await boot(true);
        const session = await signedIn(code);
        stubs.allergens.next = {
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'handledAllergens.0', code: 'unknown' }],
          },
        };
        const unknown = await putAllergens(session.headers, {
          expectedVersion: 1,
          handledAllergens: ['peanut-butter'],
        });
        stubs.allergens.next = { ok: false, error: { code: 'conflict.stale' } };
        const stale = await putAllergens(session.headers, {
          expectedVersion: 1,
          handledAllergens: [],
        });

        expect(unknown.status).toBe(400);
        expect(stale.status).toBe(409);
      });

      describe('the opening hours of the store (ADR-0064)', () => {
        const PATH = '/sellers/store-hours';
        const week = [{ startDay: 1, startMinute: 540, lengthMinutes: 480 }];
        const special = { date: '2027-03-20', periods: [], label: 'Eid' };
        const choice = { expectedVersion: 2, week, specialDays: [special] };
        const limits = {
          periodsPerDayMax: 4,
          specialDaysMax: 60,
          daysAheadMax: 400,
          pauseMaxMinutes: 4320,
          busyStepsMinutes: [15, 30],
          closedDaysMax: 30,
        };
        const holiday = { date: '2027-01-11', name: 'Harbour Day', note: null };
        const calendar = { holidays: [holiday], occasions: ['Ramadan'] };
        const hours = {
          enabled: true,
          version: 3,
          zone: 'Asia/Tokyo',
          week,
          marketWeek: week,
          limits,
          calendar,
        };
        const putHours = (headers: Record<string, string>, body: unknown) =>
          http()
            .put(PATH)
            .set(headers)
            .send(body as object);

        it('reads and saves for the seller of the session: CSRF required, no-store', async () => {
          await boot(true);
          const session = await signedIn(code);
          const next = {
            ok: true as const,
            value: {
              ...hours,
              specialDays: [{ ...special, date: Temporal.PlainDate.from(special.date) }],
              calendar: {
                ...calendar,
                holidays: [{ ...holiday, date: Temporal.PlainDate.from(holiday.date) }],
              },
            },
          };
          stubs.hoursRead.next = next;
          stubs.hoursSave.next = next;

          const read = await http().get(PATH).set(session.headers);
          const noToken = await putHours({ ...session.headers, 'x-csrf-token': '' }, choice);
          const saved = await putHours(session.headers, choice);

          for (const answer of [read, saved]) {
            expect(answer.status).toBe(200);
            expect(answer.body).toEqual({ ...hours, specialDays: [special] });
            expect(answer.headers['cache-control']).toBe('no-store');
          }
          expect(noToken.body).toEqual({ statusCode: 403, code: 'request.csrf' });
          expect(stubs.hoursSave.calls.map((call) => call.input)).toEqual([choice]);
          expect(stubs.hoursSave.calls[0]!.context.market.marketId).toBe(code);
        });

        it.each([
          ['a seller id', { ...choice, sellerId: 'x' }, 'sellerId', 'unknown-field'],
          ['no week at all', { expectedVersion: 2, specialDays: [] }, 'week', 'required'],
          ['an array body', [], '', 'type'],
        ])('refuses %s without calling the use case', async (_n, body, path, fieldCode) => {
          await boot(true);
          const session = await signedIn(code);

          const response = await putHours(session.headers, body);

          expect(response.status).toBe(400);
          expect(response.body).toMatchObject({
            code: 'validation.failed',
            details: { fields: expect.arrayContaining([{ path, code: fieldCode }]) as unknown },
          });
          expect(stubs.hoursSave.calls).toHaveLength(0);
        });

        it('refuses a visitor with 401 and a seller waiting for approval with 403 (real use cases)', async () => {
          await boot(false);
          const session = await signedIn(code);
          const visitor = { 'x-market-id': code, ...panelHeaders(code, 'seller') };
          const all = async (headers: Record<string, string>) => [
            (await http().get(PATH).set(headers)).status,
            (await putHours(headers, choice)).status,
          ];

          expect(await all(visitor)).toEqual([401, 401]);
          // ZZ approves at once, so its seller passes the gate; see the last test of this file.
          const undo = code === 'AU' ? noApplicationSent(app) : () => undefined;
          const seller = await all(session.headers);
          undo();
          if (code === 'AU') expect(seller).toEqual([403, 403]);
          else for (const status of seller) expect([401, 403]).not.toContain(status);
        });
      });

      describe('the status of the store (ADR-0064)', () => {
        const PATH = '/sellers/store-status';
        const at = (time: string) => Temporal.Instant.from(`2027-01-04T${time}:00Z`);
        const date = (text: string) => Temporal.PlainDate.from(text);
        const id = '0199dddd-0000-7000-8000-00000000aaaa';
        const limits = {
          periodsPerDayMax: 4,
          specialDaysMax: 60,
          daysAheadMax: 400,
          pauseMaxMinutes: 4320,
          busyStepsMinutes: [15, 30],
          closedDaysMax: 30,
        };
        const closedDays = {
          id,
          firstDate: '2027-01-08',
          lastDate: '2027-01-09',
          message: 'Back soon',
        };
        const view = {
          enabled: true,
          zone: 'Asia/Tokyo',
          state: { status: 'paused', openNow: false, changesAt: at('02:30') },
          shortStatus: {
            id,
            kind: 'paused',
            startsAt: at('02:00'),
            until: at('02:30'),
            reason: 'equipment',
          },
          closedDays: {
            ...closedDays,
            firstDate: date(closedDays.firstDate),
            lastDate: date(closedDays.lastDate),
            startsAt: null,
          },
          latestShortEnd: at('23:00'),
          openTimes: [{ start: at('00:00'), end: at('08:00') }],
          limits,
        };
        const body = {
          enabled: true,
          zone: 'Asia/Tokyo',
          status: 'paused',
          openNow: false,
          changesAt: '2027-01-04T02:30:00Z',
          shortStatus: {
            id,
            kind: 'paused',
            startsAt: '2027-01-04T02:00:00Z',
            until: '2027-01-04T02:30:00Z',
            extraMinutes: null,
            reason: 'equipment',
          },
          closedDays,
          latestShortEnd: '2027-01-04T23:00:00Z',
          openTimes: [{ start: '2027-01-04T00:00:00Z', end: '2027-01-04T08:00:00Z' }],
          limits,
        };
        const dates = { firstDate: '2027-01-08', lastDate: '2027-01-09' };
        const closing = { ...dates, message: null, confirmation: 'x' };
        const post = (path: string, headers: Record<string, string>, sent: unknown) =>
          http()
            .post(`${PATH}/${path}`)
            .set(headers)
            .send(sent as object);

        it('reads, and maps each change to its use case: CSRF required, no-store', async () => {
          await boot(true);
          const session = await signedIn(code);
          const busy = { minutes: 30, extraMinutes: 15 };
          const pause = { minutes: null, reason: 'equipment' };
          const answer = { ok: true as const, value: view };
          const { statusRead, statusSet, statusEnd, closingSave } = stubs;
          for (const stub of [statusRead, statusSet, statusEnd, closingSave]) stub.next = answer;

          const noToken = { ...session.headers, 'x-csrf-token': '' };
          expect((await post('pause', noToken, pause)).body).toEqual({
            statusCode: 403,
            code: 'request.csrf',
          });
          for (const response of [
            await http().get(PATH).set(session.headers),
            await post('busy', session.headers, busy),
            await post('pause', session.headers, pause),
            await post('end', session.headers, { id }),
            await post('closing', session.headers, closing),
          ]) {
            expect(response.status).toBe(200);
            expect(response.body).toEqual(body);
            expect(response.headers['cache-control']).toBe('no-store');
          }

          expect(statusSet.calls.map((call) => call.input)).toEqual([
            { ...busy, kind: 'busy' },
            { ...pause, kind: 'paused' },
          ]);
          expect(statusEnd.calls.map((call) => call.input)).toEqual([{ id }]);
          expect(closingSave.calls.map((call) => call.input)).toEqual([closing]);
        });

        it('lists at most 100 orders of a preview and counts all of them', async () => {
          await boot(true);
          const session = await signedIn(code);
          const order = {
            reference: 'MP-AAAA-BBBB-1',
            deliveryMethod: 'scheduled',
            deliveryWindow: { start: at('01:00'), end: at('03:00') },
            accepted: true,
            ready: false,
          };
          stubs.closingPreview.next = {
            ok: true,
            value: {
              closing: view.closedDays,
              orders: Array.from({ length: 101 }, () => order),
              more: false,
              confirmation: 'x',
            },
          };

          const response = await post('closing/preview', session.headers, dates);

          expect(response.status).toBe(200);
          expect(response.body).toMatchObject({
            ...dates,
            total: 101,
            more: false,
            confirmation: 'x',
          });
          const { orders } = response.body as { orders: unknown[] };
          expect(orders).toHaveLength(100);
          expect(orders[0]).toEqual({
            ...order,
            deliveryWindow: { start: '2027-01-04T01:00:00Z', end: '2027-01-04T03:00:00Z' },
          });
        });

        it.each([
          ['busy', { minutes: 30, extraMinutes: 15, sellerId: 'x' }, 'sellerId', 'unknown-field'],
          // The kind is the route's, never the body's.
          ['pause', { minutes: 30, reason: 'other', kind: 'busy' }, 'kind', 'unknown-field'],
          ['pause', { reason: 'other' }, 'minutes', 'required'],
          ['closing', { ...dates, message: null }, 'confirmation', 'required'],
          ['end', [], '', 'type'],
        ])('refuses %s with %j', async (path, sent, field, fieldCode) => {
          await boot(true);
          const session = await signedIn(code);

          const response = await post(path, session.headers, sent);

          expect(response.status).toBe(400);
          expect(response.body).toMatchObject({
            code: 'validation.failed',
            details: { fields: [{ path: field, code: fieldCode }] },
          });
          const { statusSet, statusEnd, closingSave } = stubs;
          for (const stub of [statusSet, statusEnd, closingSave]) expect(stub.calls).toEqual([]);
        });

        it('answers a changed order list and a closed store as 409', async () => {
          await boot(true);
          const session = await signedIn(code);
          const refused = (failure: string) => ({
            ok: false as const,
            error: { code: failure },
          });
          stubs.closingSave.next = refused('store-status.orders-changed');
          stubs.statusSet.next = refused('store-status.closed-now');

          const changed = await post('closing', session.headers, closing);
          const closed = await post('pause', session.headers, { minutes: 30, reason: 'other' });

          expect([changed.status, closed.status]).toEqual([409, 409]);
          expect(changed.body).toMatchObject({ code: 'store-status.orders-changed' });
          expect(closed.body).toMatchObject({ code: 'store-status.closed-now' });
        });

        it('refuses a visitor with 401 and a seller waiting for approval with 403 (real use cases)', async () => {
          await boot(false);
          const session = await signedIn(code);
          const visitor = { 'x-market-id': code, ...panelHeaders(code, 'seller') };
          const all = async (headers: Record<string, string>) => [
            (await http().get(PATH).set(headers)).status,
            (await post('busy', headers, { minutes: 30, extraMinutes: 15 })).status,
            (await post('pause', headers, { minutes: 30, reason: 'other' })).status,
            (await post('end', headers, { id })).status,
            (await post('closing/preview', headers, dates)).status,
            (await post('closing', headers, closing)).status,
          ];

          expect(await all(visitor)).toEqual([401, 401, 401, 401, 401, 401]);
          // ZZ approves at once, so its seller passes the gate; see the last test of this file.
          const seller = await all(session.headers);
          if (code === 'AU') expect(seller).toEqual([403, 403, 403, 403, 403, 403]);
          else for (const status of seller) expect([401, 403]).not.toContain(status);
        });
      });

      it('refuses a body that is not JSON with 415', async () => {
        await boot(true);
        const session = await signedIn(code);

        const response = await http()
          .put('/sellers/store-settings/handled-allergens')
          .set(session.headers)
          .set('content-type', 'text/plain')
          .send('expectedVersion=1');

        expect(response.status).toBe(415);
        expect(stubs.allergens.calls).toHaveLength(0);
      });
    });

    describe('the order alerts of the shop (panel sound, phase 1)', () => {
      const PATH = '/sellers/store-settings/order-alerts';
      const shop = { tone: 'bell', volume: null, repeat: false, phoneNotifications: false };
      const choice = { expectedVersion: 2, ...shop };
      const platform = {
        tone: 'rising',
        volume: 'maximum',
        repeat: true,
        firstSeconds: 10,
        laterSeconds: 30,
        silenceMinutes: 5,
        sellerMayTurnOff: true,
        counterScreen: true,
        phoneNotifications: true,
      };
      const alerts = {
        version: 3,
        shop,
        platform,
        inForce: { ...platform, tone: 'bell', repeat: false, phoneNotifications: false },
      };
      const putAlerts = (headers: Record<string, string>, body: unknown) =>
        http()
          .put(PATH)
          .set(headers)
          .send(body as object);

      it('reads and saves for the seller of the session: CSRF required, no-store', async () => {
        await boot(true);
        const session = await signedIn(code);
        stubs.alertsRead.next = { ok: true, value: alerts };
        stubs.alertsSave.next = { ok: true, value: alerts };

        const read = await http().get(PATH).set(session.headers);
        const noToken = await putAlerts({ ...session.headers, 'x-csrf-token': '' }, choice);
        const saved = await putAlerts(session.headers, choice);

        for (const answer of [read, saved]) {
          expect(answer.status).toBe(200);
          expect(answer.body).toEqual(alerts);
          expect(answer.headers['cache-control']).toBe('no-store');
        }
        expect(noToken.body).toEqual({ statusCode: 403, code: 'request.csrf' });
        expect(stubs.alertsSave.calls.map((call) => call.input)).toEqual([choice]);
        expect(stubs.alertsSave.calls[0]!.context.market.marketId).toBe(code);
      });

      it.each([
        ['a seller id', { ...choice, sellerId: 'x' }, 'sellerId', 'unknown-field'],
        [
          'a missing choice',
          { expectedVersion: 2, tone: null, volume: null, repeat: null },
          'phoneNotifications',
          'required',
        ],
        ['an array body', [], '', 'type'],
      ])('refuses %s without calling the use case', async (_n, body, path, fieldCode) => {
        await boot(true);
        const session = await signedIn(code);

        const response = await putAlerts(session.headers, body);

        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: expect.arrayContaining([{ path, code: fieldCode }]) as unknown },
        });
        expect(stubs.alertsSave.calls).toHaveLength(0);
      });

      it('answers a stale version with 409', async () => {
        await boot(true);
        const session = await signedIn(code);
        stubs.alertsSave.next = { ok: false, error: { code: 'conflict.stale' } };

        expect((await putAlerts(session.headers, choice)).status).toBe(409);
      });

      it('refuses a visitor with 401 and a seller waiting for approval with 403 (real use cases)', async () => {
        await boot(false);
        const session = await signedIn(code);
        const visitor = { 'x-market-id': code, ...panelHeaders(code, 'seller') };
        const all = async (headers: Record<string, string>) => [
          (await http().get(PATH).set(headers)).status,
          (await putAlerts(headers, choice)).status,
          (await http().get(`${PATH}/history`).set(headers)).status,
        ];

        expect(await all(visitor)).toEqual([401, 401, 401]);
        // ZZ approves at once, so its seller passes the gate; see the last test of this file.
        const seller = await all(session.headers);
        if (code === 'AU') expect(seller).toEqual([403, 403, 403]);
        else for (const status of seller) expect([401, 403]).not.toContain(status);
      });
    });

    it('refuses a body that is not JSON with 415', async () => {
      await boot(true);
      const session = await signedIn(code);

      const response = await http()
        .put('/sellers/store-settings/minimum-order')
        .set(session.headers)
        .set('content-type', 'text/plain')
        .send('expectedVersion=1');

      expect(response.status).toBe(415);
      expect(stubs.save.calls).toHaveLength(0);
    });

    it.each([
      ['minimum-order.amount', 400],
      ['minimum-order.currency', 400],
      ['conflict.stale', 409],
      ['file.not-found', 404],
      ['access.denied', 403],
      ['sellers.unavailable', 503],
      ['access.unavailable', 503],
    ])('maps %s to %i', async (errorCode, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.save.next = { ok: false, error: { code: errorCode } };

      const response = await put(session.headers, { expectedVersion: 1, minimumOrder: null });

      expect(response.status).toBe(status);
      expect((response.body as { code: string }).code).toBe(errorCode);
    });

    it('answers a throttled save with 429 and Retry-After', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.save.next = { ok: false, error: { code: 'request.throttled', retryAfterSeconds: 7 } };

      const response = await put(session.headers, { expectedVersion: 1, minimumOrder: null });

      expect(response.status).toBe(429);
      expect(response.headers['retry-after']).toBe('7');
      expect(response.body).toMatchObject({ details: { retryAfterSeconds: 7 } });
    });

    const history = (headers: Record<string, string>, query = '') =>
      http().get(`/sellers/store-settings/minimum-order/history${query}`).set(headers);

    it('reads the minimum-order history: newest first, numbers as numbers, the ISO instant, no-store', async () => {
      await boot(true);
      const session = await signedIn(code);
      const changedBy = {
        displayName: NAME,
        role: { kind: 'system', seedCode: 'seller-owner', name: null },
      };
      stubs.history.next = {
        ok: true,
        value: {
          items: [
            {
              changedAt: Temporal.Instant.from('2026-10-20T03:00:00Z'),
              changedBy,
              before: { amount: 2500n, currency },
              after: null,
            },
            {
              changedAt: Temporal.Instant.from('2026-10-19T03:00:00Z'),
              changedBy: null,
              before: null,
              after: { amount: 2500n, currency },
            },
          ],
          next: '01990000-0000-7000-8000-000000000001',
        },
      };

      const response = await history(
        session.headers,
        '?after=01990000-0000-7000-8000-000000000009&limit=2',
      );

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        items: [
          {
            changedAt: '2026-10-20T03:00:00Z',
            changedBy,
            before: { amount: 2500, currency },
            after: null,
          },
          {
            changedAt: '2026-10-19T03:00:00Z',
            changedBy: null,
            before: null,
            after: { amount: 2500, currency },
          },
        ],
        next: '01990000-0000-7000-8000-000000000001',
      });
      expect(stubs.history.calls[0]!.input).toEqual({
        after: '01990000-0000-7000-8000-000000000009',
        limit: 2,
      });
      expect(stubs.history.calls[0]!.context.actor).toMatchObject({ population: 'seller' });
    });

    it('passes no page to the use case when the query names none, and a non-numeric limit as invalid', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.history.next = { ok: true, value: { items: [], next: null } };

      await history(session.headers).expect(200, { items: [], next: null });
      await history(session.headers, '?limit=ten');

      expect(stubs.history.calls.map((call) => call.input)).toEqual([
        { after: null, limit: undefined },
        { after: null, limit: 'invalid' },
      ]);
    });

    it.each([
      ['validation.failed', 400],
      ['file.not-found', 404],
      ['access.denied', 403],
      ['sellers.unavailable', 503],
    ])('maps a history %s to %i', async (errorCode, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.history.next = {
        ok: false,
        error:
          errorCode === 'validation.failed'
            ? { code: errorCode, fields: [{ path: 'after', code: 'unknown' }] }
            : { code: errorCode },
      };

      const response = await history(session.headers);

      expect(response.status).toBe(status);
      expect((response.body as { code: string }).code).toBe(errorCode);
    });

    it('refuses a visitor with 401; the gate holds back a pending seller and admits an approved one (real use cases)', async () => {
      await boot(false);
      const session = await signedIn(code);
      const body = { expectedVersion: 1, minimumOrder: null };

      const visitor = await put({ 'x-market-id': code, ...panelHeaders(code, 'seller') }, body);
      const visitorRead = await http()
        .get('/sellers/store-settings')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') });
      const save = await put(session.headers, body);
      const read = await http().get('/sellers/store-settings').set(session.headers);
      const visitorHistory = await history({
        'x-market-id': code,
        ...panelHeaders(code, 'seller'),
      });
      const read2 = await history(session.headers);

      expect(visitor.status).toBe(401);
      expect(visitorRead.status).toBe(401);
      expect(visitorHistory.status).toBe(401);
      // AU requires approval, so a just-registered seller is pending and the gate refuses it
      // (403) before the use case reads anything. ZZ approves at once: the gate admits it and the
      // use case runs; sellers' repositories have no database here, so only "not refused" is
      // asserted (the admitted path is in test/db/sellers-minimum-order.db-spec.ts).
      for (const answer of [save, read, read2]) {
        if (code === 'AU') expect(answer.status).toBe(403);
        else expect([401, 403]).not.toContain(answer.status);
      }
    });
  });
});
