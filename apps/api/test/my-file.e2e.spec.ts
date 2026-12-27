import type { NestExpressApplication } from '@nestjs/platform-express';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { Temporal } from '@mondapac/shared-kernel';
import request from 'supertest';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SendLinkMail } from '../src/modules/identity/application/use-cases/send-link-mail.use-case';
import { FormDescriptorsRead } from '../src/modules/sellers/application/use-cases/form-descriptors-read.use-case';
import { MyFileCheckSlug } from '../src/modules/sellers/application/use-cases/my-file-check-slug.use-case';
import { MyFileConfirmRegisterName } from '../src/modules/sellers/application/use-cases/my-file-confirm-register-name.use-case';
import { MyFileRead } from '../src/modules/sellers/application/use-cases/my-file-read.use-case';
import { MyFileSaveAddress } from '../src/modules/sellers/application/use-cases/my-file-save-address.use-case';
import { MyFileSaveIdentifier } from '../src/modules/sellers/application/use-cases/my-file-save-identifier.use-case';
import { MyFileSaveSlug } from '../src/modules/sellers/application/use-cases/my-file-save-slug.use-case';
import { MyFileSaveTaxRegistration } from '../src/modules/sellers/application/use-cases/my-file-save-tax-registration.use-case';
import { ReviewRegisterCheckRead } from '../src/modules/sellers/application/use-cases/review-register-check-read.use-case';
import { MyFileValidateIdentifier } from '../src/modules/sellers/application/use-cases/my-file-validate-identifier.use-case';
import { MyFileSaveGeneral } from '../src/modules/sellers/application/use-cases/my-file-save-general.use-case';
import { MyFileDocumentsRead } from '../src/modules/sellers/application/use-cases/my-file-documents-read.use-case';
import { MyFileSubmit } from '../src/modules/sellers/application/use-cases/my-file-submit.use-case';
import { MyFileWithdraw } from '../src/modules/sellers/application/use-cases/my-file-withdraw.use-case';
import { IdentityFakes } from './support/identity-fakes';
import { SharedTestApps } from './support/shared-test-app';
import { completionLineOf, type LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';
import { AGREED } from './support/seller-agreement';

// The seller's draft routes over HTTP (sellers design 6.2, 8.3; slice 2): the real guards, the
// real controller and a real seller session (identity's database ports as in-memory fakes). The
// five use cases are replaced by recording stubs for the mapping tests: their own behaviour is
// covered by their specs. Two tests keep the real use cases to prove the wiring and the gate:
// since identity slice 8a-1 the Seller Owner holds `sellers.business-identity.edit` and passes
// the gate; a seller account without a role answers access.denied, a visitor
// access.unauthenticated.
// nestjs-pino captures the log lines of a file's first application only, so the logging test
// comes first.

const PASSWORD = 'correct horse battery staple';
const EMAIL = 'Owner@Example.com';
const NAME = 'Amina Rahman';
const CANARY = 'CANARY-PHONE-0412345678';
/** The origin the controller reads from the socket of a local test request. */
const ORIGIN = '127.0.0.1';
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

const detailsOf = (response: { body: unknown }): unknown =>
  (response.body as { details?: unknown }).details;

/** A no to the tax question, over the first version of the file. */
const TAX_NO = { registered: false, effectiveFrom: null, expectedVersion: 1 };

const SAVED = {
  version: 2,
  draftComplete: false,
  missing: ['address', 'timezone', 'slug'],
};

describe('the seller draft over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let logLines: LogLine[];
  const stubs = {
    read: new Stub(),
    general: new Stub(),
    address: new Stub(),
    slug: new Stub(),
    saveSlug: new Stub(),
    saveTax: new Stub(),
    saveIdentifier: new Stub(),
    validateIdentifier: new Stub(),
    confirmName: new Stub(),
    descriptors: new Stub(),
    review: new Stub(),
    documents: new Stub(),
    submit: new Stub(),
    withdraw: new Stub(),
  };
  const http = () => request(app.getHttpServer());

  async function boot(stubbed: boolean, env: Record<string, string> = {}) {
    ({ app, logLines } = await apps.get(JSON.stringify({ stubbed, env }), {
      env: { LOG_LEVEL: 'info', ...env },
      // Seller routes need the seller panel's origin on the list (identity design 6.4).
      panelOrigins: true,
      override: (builder) => {
        const faked = fakes.override(builder);
        return stubbed
          ? faked
              .overrideProvider(MyFileRead)
              .useValue(stubs.read)
              .overrideProvider(MyFileSaveGeneral)
              .useValue(stubs.general)
              .overrideProvider(MyFileSaveAddress)
              .useValue(stubs.address)
              .overrideProvider(MyFileSaveSlug)
              .useValue(stubs.saveSlug)
              .overrideProvider(MyFileSaveTaxRegistration)
              .useValue(stubs.saveTax)
              .overrideProvider(MyFileCheckSlug)
              .useValue(stubs.slug)
              .overrideProvider(MyFileSaveIdentifier)
              .useValue(stubs.saveIdentifier)
              .overrideProvider(MyFileValidateIdentifier)
              .useValue(stubs.validateIdentifier)
              .overrideProvider(MyFileConfirmRegisterName)
              .useValue(stubs.confirmName)
              .overrideProvider(FormDescriptorsRead)
              .useValue(stubs.descriptors)
              .overrideProvider(ReviewRegisterCheckRead)
              .useValue(stubs.review)
              .overrideProvider(MyFileDocumentsRead)
              .useValue(stubs.documents)
              .overrideProvider(MyFileSubmit)
              .useValue(stubs.submit)
              .overrideProvider(MyFileWithdraw)
              .useValue(stubs.withdraw)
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

  it('logs the outcome with the correlation id and never a request body', async () => {
    await boot(true);
    const session = await signedIn('AU');
    stubs.general.next = { ok: true, value: SAVED };

    const saved = await http()
      .put('/sellers/my-file/general')
      .set(session.headers)
      .send({ phone: CANARY, businessName: 'Secret Pty Ltd' });

    expect(saved.status).toBe(200);
    expect(logLines.find((l) => l.msg === 'sellers.my-file-save-general')).toMatchObject({
      outcome: 'saved',
      marketId: 'AU',
      correlationId: saved.headers['x-correlation-id'] as string,
    });
    const completion = completionLineOf(logLines, saved.headers['x-correlation-id'] as string);
    expect(JSON.stringify(completion)).not.toContain(CANARY);
    const all = JSON.stringify(logLines);
    expect(all).not.toContain(CANARY);
    expect(all).not.toContain('Secret Pty Ltd');
  });

  it('never puts a canary in a response or a log line, on the failure paths and the other routes', async () => {
    await boot(true);
    const session = await signedIn('AU');
    const canaryKey = `${CANARY}-KEY`;
    const responses: { body: unknown; text: string }[] = [];
    const keep = (r: { body: unknown; text: string }) => responses.push(r);

    stubs.general.next = { ok: false, error: { code: 'request.throttled', retryAfterSeconds: 5 } };
    stubs.slug.next = { ok: true, value: { code: 'slug.available', slug: 'x' } };
    stubs.address.next = { ok: true, value: SAVED };
    const put = (path: string) => http().put(path).set(session.headers);
    keep(await put('/sellers/my-file/general').send({ [canaryKey]: CANARY }));
    keep(
      await put('/sellers/my-file/general')
        .set('content-type', 'application/json')
        .send(`{"phone": "${CANARY}"`),
    );
    keep(
      await put('/sellers/my-file/general')
        .set('content-type', 'text/plain')
        .send(`phone=${CANARY}`),
    );
    keep(await put('/sellers/my-file/general').send({ phone: CANARY }));
    keep(await put('/sellers/my-file/address').send({ address: { [canaryKey]: 1 } }));
    keep(await put('/sellers/my-file/address').send({ address: { line1: CANARY } }));
    keep(
      await http()
        .post('/sellers/my-file/slug-check')
        .set(session.headers)
        .send({ slug: CANARY, [canaryKey]: CANARY }),
    );

    expect(responses.every((r) => r.text.length > 0)).toBe(true);
    // A top-level unknown field name is echoed to its own sender by design (bounded, sanitised,
    // design 8.3); a nested address key and every value never are, and no log line holds any.
    const echoed = responses.map((r) => r.text).join('\n');
    expect(echoed).not.toContain(`${CANARY}"`);
    expect(echoed).not.toContain('address.CANARY');
    expect(echoed.replaceAll(canaryKey, '')).not.toContain('CANARY-PHONE');
    expect(JSON.stringify(logLines)).not.toContain('CANARY-PHONE');
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('admits the Seller Owner, and refuses a visitor and a session without a role (real use cases, real gate)', async () => {
      await boot(false);
      const session = await signedIn(code);
      const routes = [
        ['get', '/sellers/my-file', {}],
        ['get', '/sellers/my-file/form-descriptors', {}],
        ['get', '/sellers/my-file/documents', {}],
        ['put', '/sellers/my-file/general', { phone: '0400' }],
        ['put', '/sellers/my-file/address', { address: { line1: 'x' } }],
        ['put', '/sellers/my-file/slug', { slug: 'a-shop' }],
        ['put', '/sellers/my-file/tax-registration', TAX_NO],
        ['post', '/sellers/my-file/slug-check', { slug: 'a-shop' }],
        ['put', '/sellers/my-file/identifier', { identifier: '1' }],
        ['post', '/sellers/my-file/identifier-check', { identifier: '1' }],
        ['post', '/sellers/my-file/register-name/confirm', { expectedVersion: 1 }],
        ['post', '/sellers/my-file/submit', AGREED],
        ['post', '/sellers/my-file/withdraw', {}],
      ] as const;

      // The Seller Owner holds every seller key, `sellers.business-identity.edit` included,
      // through the seller system role (identity slice 8a-1), so the real gate admits it and the
      // sellers use case runs. Only identity's ports are faked in this suite: sellers' own
      // repositories have no database here, so the use case's answer is not asserted, only that
      // the gate did not refuse it (neither 401 nor 403). The admitted path on PostgreSQL is in
      // test/db/role-seed.db-spec.ts (the gate) and test/db/sellers-files.db-spec.ts (the use cases).
      for (const [method, path, body] of routes) {
        const owner = await http()[method](path).set(session.headers).send(body);
        expect([method, path, [401, 403].includes(owner.status)]).toEqual([method, path, false]);
      }

      // Without its role assignment the same session holds no key: access.denied.
      fakes.assignments.clear();
      // A well-shaped body per route: the shape is checked before the gate, so a malformed body
      // would answer 400 to anyone who is signed in.
      for (const [method, path, body] of routes) {
        const visitor = await http()
          [method](path)
          .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
          .send(body);
        expect([method, path, visitor.status, visitor.body]).toEqual([
          method,
          path,
          401,
          {
            statusCode: 401,
            code: expect.stringMatching(/^(access\.unauthenticated|session\.invalid)$/) as unknown,
          },
        ]);
        const seller = await http()[method](path).set(session.headers).send(body);
        expect([method, path, seller.status, seller.body]).toEqual([
          method,
          path,
          403,
          { statusCode: 403, code: 'access.denied' },
        ]);
      }
    });

    it('reads the draft with the seller of the session, Cache-Control no-store', async () => {
      await boot(true);
      const session = await signedIn(code);
      const at = Temporal.Instant.from('2026-10-08T10:00:00Z');
      stubs.read.next = {
        ok: true,
        value: {
          version: 1,
          general: { phone: '0400' },
          taxRegistration: {
            registered: true,
            effectiveFrom: Temporal.PlainDate.from('2024-07-01'),
          },
          status: 'awaiting-review',
          submission: {
            revisionNo: 2,
            submittedAt: at,
            reviewDueAt: Temporal.Instant.from('2026-10-12T13:59:59Z'),
            reviewLate: false,
          },
          latestWithdrawal: { cause: 'edited', byKind: 'seller', at },
          mayApplyAgain: null,
          changesRequested: {
            requestedAt: at,
            changes: [
              { part: 'phone', reason: 'incorrect', note: 'Add the area code', changed: true },
            ],
          },
        },
      };

      const response = await http().get('/sellers/my-file').set(session.headers);

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      // Instants leave as ISO strings.
      expect(response.body).toEqual({
        version: 1,
        general: { phone: '0400' },
        // A calendar day, never an instant.
        taxRegistration: { registered: true, effectiveFrom: '2024-07-01' },
        status: 'awaiting-review',
        submission: {
          revisionNo: 2,
          submittedAt: '2026-10-08T10:00:00Z',
          reviewDueAt: '2026-10-12T13:59:59Z',
          reviewLate: false,
        },
        latestWithdrawal: { cause: 'edited', byKind: 'seller', at: '2026-10-08T10:00:00Z' },
        mayApplyAgain: null,
        changesRequested: {
          requestedAt: '2026-10-08T10:00:00Z',
          changes: [
            { part: 'phone', reason: 'incorrect', note: 'Add the area code', changed: true },
          ],
        },
      });
      const [call] = stubs.read.calls;
      expect(call!.input).toEqual({});
      expect(call!.context.market.marketId).toBe(code);
      expect(call!.context.actor).toMatchObject({ kind: 'authenticated', population: 'seller' });
    });

    it('reads the form descriptors', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.descriptors.next = { ok: true, value: { phone: { maxLength: 32 } } };

      const response = await http().get('/sellers/my-file/form-descriptors').set(session.headers);

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ phone: { maxLength: 32 } });
    });

    it('saves the tax answer: the date as sent, no-store, and refuses a body of another shape', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveTax.next = { ok: true, value: SAVED };
      const send = (body: object) =>
        http().put('/sellers/my-file/tax-registration').set(session.headers).send(body);
      const yes = { registered: true, effectiveFrom: '2024-07-01', expectedVersion: 1 };

      const saved = await send(yes);

      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toEqual(SAVED);
      expect(stubs.saveTax.calls.map((call) => call.input)).toEqual([yes]);
      expect((await send(TAX_NO)).status).toBe(200);
      for (const body of [
        {},
        { ...yes, registered: 'yes' },
        { ...yes, effectiveFrom: 20240701 },
        { ...yes, expectedVersion: 0 },
        { ...yes, expectedVersion: '1' },
        { registered: true, effectiveFrom: '2024-07-01' },
        { ...yes, sellerId: 'x' },
      ]) {
        expect([body, (await send(body)).status]).toEqual([body, 400]);
      }
      expect(stubs.saveTax.calls).toHaveLength(2);

      stubs.saveTax.next = { ok: false, error: { code: 'conflict.stale' } };
      expect((await send(yes)).status).toBe(409);
    });

    it('saves the General group: forwards only the named fields, no-store, CSRF required', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.general.next = { ok: true, value: SAVED };

      const noToken = await http()
        .put('/sellers/my-file/general')
        .set({ ...session.headers, 'x-csrf-token': '' })
        .send({ phone: '0400' });
      const saved = await http()
        .put('/sellers/my-file/general')
        .set(session.headers)
        .send({ storeName: 'Shop', phone: '0400', contactEmail: null });

      expect(noToken.body).toEqual({ statusCode: 403, code: 'request.csrf' });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual(SAVED);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(stubs.general.calls).toHaveLength(1);
      expect(stubs.general.calls[0]!.input).toEqual({
        storeName: 'Shop',
        phone: '0400',
        contactEmail: null,
      });
    });

    it('refuses unknown fields (a seller id, a state), wrong types and long values without calling the use case', async () => {
      await boot(true);
      const session = await signedIn(code);
      const put = (body: unknown) =>
        http()
          .put('/sellers/my-file/general')
          .set(session.headers)
          .send(body as object);

      const unknown = await put({ phone: '1', sellerId: 'x', marketId: 'AU', state: 'approved' });
      const wrongType = await put({ phone: 12 });
      const tooLong = await put({ businessName: 'x'.repeat(600) });
      const array = await put([]);

      expect(unknown.status).toBe(400);
      expect(unknown.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: {
          fields: [
            { path: 'marketId', code: 'unknown-field' },
            { path: 'sellerId', code: 'unknown-field' },
            { path: 'state', code: 'unknown-field' },
          ],
        },
      });
      expect(detailsOf(wrongType)).toEqual({ fields: [{ path: 'phone', code: 'type' }] });
      expect(detailsOf(tooLong)).toEqual({ fields: [{ path: 'businessName', code: 'length' }] });
      expect(detailsOf(array)).toEqual({ fields: [{ path: '', code: 'type' }] });
      expect(JSON.stringify([unknown.body, wrongType.body, tooLong.body])).not.toContain('xxxx');
      expect(stubs.general.calls).toHaveLength(0);
    });

    it('answers 415 to a body that is not JSON and 400 to malformed JSON', async () => {
      await boot(true);
      const session = await signedIn(code);

      const text = await http()
        .put('/sellers/my-file/general')
        .set(session.headers)
        .set('content-type', 'text/plain')
        .send('phone=1');
      const malformed = await http()
        .put('/sellers/my-file/general')
        .set(session.headers)
        .set('content-type', 'application/json')
        .send('{"phone": "SECRET-VALUE"');

      expect(text.status).toBe(415);
      expect(text.body).toEqual({ statusCode: 415, code: 'request.body-unsupported' });
      expect(malformed.status).toBe(400);
      expect(malformed.body).toEqual({ statusCode: 400, code: 'request.body-malformed' });
      expect(JSON.stringify(malformed.body)).not.toContain('SECRET-VALUE');
      expect(stubs.general.calls).toHaveLength(0);
    });

    it('saves the address and forwards the optional zone fields', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.address.next = { ok: true, value: { ...SAVED, outsideServiceArea: false } };
      const body = {
        address: { line1: '1 George St', postcode: '4000' },
        registeredAddress: null,
        timezone: 'Australia/Brisbane',
        browserTimezone: 'Australia/Sydney',
      };

      const saved = await http().put('/sellers/my-file/address').set(session.headers).send(body);
      const noAddress = await http().put('/sellers/my-file/address').set(session.headers).send({});
      const badNested = await http()
        .put('/sellers/my-file/address')
        .set(session.headers)
        .send({ address: { line1: 5, postcode: 'y'.repeat(300) }, sellerId: 'x' });

      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(stubs.address.calls[0]!.input).toEqual(body);
      expect(detailsOf(noAddress)).toEqual({ fields: [{ path: 'address', code: 'required' }] });
      expect(detailsOf(badNested)).toEqual({
        fields: [
          { path: 'sellerId', code: 'unknown-field' },
          { path: 'address', code: 'type' },
          { path: 'address', code: 'length' },
        ],
      });
      expect(stubs.address.calls).toHaveLength(1);
    });

    it('refuses a location in the address body as an unknown field and never calls the use case', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.address.next = { ok: true, value: SAVED };

      const refused = await http()
        .put('/sellers/my-file/address')
        .set(session.headers)
        .send({
          address: { line1: '1 George St', postcode: '4000' },
          location: { latitude: -27.47, longitude: 153.03 },
        });

      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({ code: 'validation.failed' });
      expect(detailsOf(refused)).toEqual({ fields: [{ path: 'location', code: 'unknown-field' }] });
      expect(JSON.stringify(refused.body)).not.toMatch(/27\.47|153\.03/);
      expect(stubs.address.calls).toHaveLength(0);
    });

    it('checks a slug from a POST body', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.slug.next = { ok: true, value: { code: 'slug.available', slug: 'a-shop' } };

      const checked = await http()
        .post('/sellers/my-file/slug-check')
        .set(session.headers)
        .send({ slug: 'A-Shop' });
      const missing = await http()
        .post('/sellers/my-file/slug-check')
        .set(session.headers)
        .send({});

      expect(checked.status).toBe(200);
      expect(checked.headers['cache-control']).toBe('no-store');
      expect(checked.body).toEqual({ code: 'slug.available', slug: 'a-shop' });
      expect(stubs.slug.calls[0]!.input).toEqual({ slug: 'A-Shop' });
      expect(detailsOf(missing)).toEqual({ fields: [{ path: 'slug', code: 'required' }] });
    });

    it('saves a slug from a PUT body with only the slug, and answers the draft-saved shape', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveSlug.next = { ok: true, value: { ...SAVED, missing: ['address'] } };

      const saved = await http()
        .put('/sellers/my-file/slug')
        .set(session.headers)
        .send({ slug: 'A-Shop' });

      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toEqual({ ...SAVED, missing: ['address'] });
      expect(stubs.saveSlug.calls[0]!.input).toEqual({ slug: 'A-Shop' });
      expect(stubs.saveSlug.calls[0]!.context.market.marketId).toBe(code);

      // The version the page read goes to the use case.
      await http()
        .put('/sellers/my-file/slug')
        .set(session.headers)
        .send({ slug: 'a-shop', expectedVersion: 3 });
      expect(stubs.saveSlug.calls.at(-1)!.input).toEqual({ slug: 'a-shop', expectedVersion: 3 });

      // Extra fields (a seller or a Market from the client) are refused before the use case.
      const calls = stubs.saveSlug.calls.length;
      const extra = await http()
        .put('/sellers/my-file/slug')
        .set(session.headers)
        .send({ slug: 'a-shop', sellerId: 'x', marketId: 'ZZ' });
      const missing = await http().put('/sellers/my-file/slug').set(session.headers).send({});
      expect(extra.status).toBe(400);
      expect(detailsOf(extra)).toEqual({
        fields: [
          { path: 'marketId', code: 'unknown-field' },
          { path: 'sellerId', code: 'unknown-field' },
        ],
      });
      expect(detailsOf(missing)).toEqual({ fields: [{ path: 'slug', code: 'required' }] });
      expect(stubs.saveSlug.calls).toHaveLength(calls);
    });

    it.each([
      ['slug.format', 400],
      ['slug.reserved', 400],
      ['slug.taken', 409],
      ['file.not-found', 404],
      ['file.change-request-required', 409],
      ['conflict.stale', 409],
    ] as const)('maps the slug save failure %s to %i', async (failure, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveSlug.next = { ok: false, error: { code: failure } };

      const response = await http()
        .put('/sellers/my-file/slug')
        .set(session.headers)
        .send({ slug: 'a-shop' });

      expect(response.status).toBe(status);
      expect(response.body).toEqual({ statusCode: status, code: failure });
      expect(response.headers['cache-control']).toBe('no-store');
    });

    it.each([
      ['validation.failed', 400, { fields: [{ path: 'phone', code: 'length' }] }],
      ['phone.required', 400, undefined],
      ['timezone.not-selectable', 400, undefined],
      ['file.not-found', 404, undefined],
      ['file.change-request-required', 409, undefined],
      ['conflict.stale', 409, undefined],
      ['sellers.unavailable', 503, undefined],
      ['access.unavailable', 503, undefined],
      ['access.denied', 403, undefined],
    ] as const)(
      'maps %s to %i with the error format and no-store',
      async (failure, status, details) => {
        await boot(true);
        const session = await signedIn(code);
        stubs.general.next = { ok: false, error: { code: failure, ...(details ?? {}) } };

        const response = await http()
          .put('/sellers/my-file/general')
          .set(session.headers)
          .send({ phone: '0400' });

        expect(response.status).toBe(status);
        expect(response.body).toEqual({
          statusCode: status,
          code: failure,
          ...(details ? { details } : {}),
        });
        expect(response.headers['cache-control']).toBe('no-store');
      },
    );

    it('maps request.throttled to 429 with Retry-After', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.slug.next = { ok: false, error: { code: 'request.throttled', retryAfterSeconds: 42 } };

      const response = await http()
        .post('/sellers/my-file/slug-check')
        .set(session.headers)
        .send({ slug: 'a-shop' });

      expect(response.status).toBe(429);
      expect(response.headers['retry-after']).toBe('42');
      expect(response.body).toEqual({
        statusCode: 429,
        code: 'request.throttled',
        details: { retryAfterSeconds: 42 },
      });
    });

    it.each([
      ['put', '/sellers/my-file/general', { phone: '0400' }],
      ['put', '/sellers/my-file/address', { address: { line1: 'x' } }],
      ['put', '/sellers/my-file/slug', { slug: 'a-shop' }],
      ['put', '/sellers/my-file/tax-registration', TAX_NO],
      ['post', '/sellers/my-file/slug-check', { slug: 'a-shop' }],
      ['put', '/sellers/my-file/identifier', { identifier: '1' }],
      ['post', '/sellers/my-file/identifier-check', { identifier: '1' }],
      ['post', '/sellers/my-file/submit', AGREED],
      ['post', '/sellers/my-file/withdraw', {}],
    ] as const)(
      '%s %s: a missing or invalid CSRF token answers 403 request.csrf, no-store, without a call',
      async (method, path, body) => {
        await boot(true);
        const session = await signedIn(code);
        const withoutToken: Record<string, string> = { ...session.headers };
        delete withoutToken['x-csrf-token'];
        const missing = await http()[method](path).set(withoutToken).send(body);
        const invalid = await http()
          [method](path)
          .set({ ...session.headers, 'x-csrf-token': 'not-the-token' })
          .send(body);

        for (const response of [missing, invalid]) {
          expect(response.status).toBe(403);
          expect(response.body).toEqual({ statusCode: 403, code: 'request.csrf' });
          expect(response.headers['cache-control']).toBe('no-store');
        }
        expect(Object.values(stubs).flatMap((stub) => stub.calls)).toHaveLength(0);
      },
    );

    it.each([
      ['put', '/sellers/my-file/general', { phone: '0400' }, 'general'],
      ['put', '/sellers/my-file/address', { address: { line1: 'x' } }, 'address'],
      ['put', '/sellers/my-file/slug', { slug: 'a-shop' }, 'saveSlug'],
      ['put', '/sellers/my-file/identifier', { identifier: '1' }, 'saveIdentifier'],
      ['post', '/sellers/my-file/identifier-check', { identifier: '1' }, 'validateIdentifier'],
      ['post', '/sellers/my-file/register-name/confirm', { expectedVersion: 1 }, 'confirmName'],
      ['post', '/sellers/my-file/submit', AGREED, 'submit'],
      ['post', '/sellers/my-file/withdraw', {}, 'withdraw'],
    ] as const)(
      '%s %s: request.throttled answers 429 with Retry-After',
      async (method, path, body, stub) => {
        await boot(true);
        const session = await signedIn(code);
        stubs[stub].next = {
          ok: false,
          error: { code: 'request.throttled', retryAfterSeconds: 7 },
        };

        const response = await http()[method](path).set(session.headers).send(body);

        expect(response.status).toBe(429);
        expect(response.headers['retry-after']).toBe('7');
        expect(response.headers['cache-control']).toBe('no-store');
      },
    );

    it('content-type edges: charset accepted, vendor JSON 415, empty body, {} and over-size body', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.general.next = { ok: true, value: SAVED };
      const put = () => http().put('/sellers/my-file/general').set(session.headers);

      const charset = await put()
        .set('content-type', 'application/json; charset=utf-8')
        .send('{"phone":"0400"}');
      const vendor = await put().set('content-type', 'application/vnd.api+json').send('{}');
      const empty = await put().send();
      const emptyObject = await put().send({});
      const calls = stubs.general.calls.length;
      const huge = await put()
        .set('content-type', 'application/json')
        .send(JSON.stringify({ phone: 'x'.repeat(70_000) }));

      expect(charset.status).toBe(200);
      expect(vendor.status).toBe(415);
      expect(vendor.body).toEqual({ statusCode: 415, code: 'request.body-unsupported' });
      expect([empty.status, emptyObject.status]).toEqual([415, 200]);
      expect(empty.body).toEqual({ statusCode: 415, code: 'request.body-unsupported' });
      expect(calls).toBe(2);
      expect(huge.status).toBe(413);
      expect(huge.body).toEqual({ statusCode: 413, code: 'request.body-too-large' });
      expect(stubs.general.calls).toHaveLength(calls);
    });

    it('saves an identifier from a PUT body: only the number, no scheme, seller or Market', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveIdentifier.next = {
        ok: true,
        value: { ...SAVED, missing: ['slug'], registerResult: 'matched' },
      };

      const saved = await http()
        .put('/sellers/my-file/identifier')
        .set(session.headers)
        .send({ identifier: '51 824 753 556' });
      const cleared = await http()
        .put('/sellers/my-file/identifier')
        .set(session.headers)
        .send({ identifier: null });
      const absent = await http().put('/sellers/my-file/identifier').set(session.headers).send({});

      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toEqual({ ...SAVED, missing: ['slug'], registerResult: 'matched' });
      expect(stubs.saveIdentifier.calls.map((call) => call.input)).toEqual([
        { identifier: '51 824 753 556', origin: ORIGIN },
        { identifier: null, origin: ORIGIN },
        { origin: ORIGIN },
      ]);
      expect([cleared.status, absent.status]).toEqual([200, 200]);
      expect(stubs.saveIdentifier.calls[0]!.context.market.marketId).toBe(code);

      const calls = stubs.saveIdentifier.calls.length;
      const extra = await http().put('/sellers/my-file/identifier').set(session.headers).send({
        identifier: '1',
        scheme: 'zz-corp-no',
        sellerId: 'x',
        marketId: 'ZZ',
        // The origin of the lookup quota is read from the socket, never from the body.
        origin: '198.51.100.9',
      });
      const wrongType = await http()
        .put('/sellers/my-file/identifier')
        .set(session.headers)
        .send({ identifier: 5 });
      const tooLong = await http()
        .put('/sellers/my-file/identifier')
        .set(session.headers)
        .send({ identifier: '9'.repeat(200) });
      expect(detailsOf(extra)).toEqual({
        fields: [
          { path: 'marketId', code: 'unknown-field' },
          { path: 'origin', code: 'unknown-field' },
          { path: 'scheme', code: 'unknown-field' },
          { path: 'sellerId', code: 'unknown-field' },
        ],
      });
      expect(detailsOf(wrongType)).toEqual({ fields: [{ path: 'identifier', code: 'type' }] });
      expect(detailsOf(tooLong)).toEqual({ fields: [{ path: 'identifier', code: 'length' }] });
      expect(JSON.stringify([extra.body, wrongType.body, tooLong.body])).not.toContain('9999');
      expect(stubs.saveIdentifier.calls).toHaveLength(calls);
    });

    it('confirms the registered name with the version only: a name from the browser is refused', async () => {
      await boot(true);
      const session = await signedIn(code);
      const post = () => http().post('/sellers/my-file/register-name/confirm').set(session.headers);
      const confirmed = {
        ...SAVED,
        submissionWithdrawn: false,
        result: 'confirmed',
        registerName: { name: 'CANARY REGISTER NAME', entityKind: 'individual' },
      };
      stubs.confirmName.next = { ok: true, value: confirmed };

      const saved = await post().send({ expectedVersion: 4 });
      const named = await post().send({ expectedVersion: 4, name: 'Mine', businessName: 'Mine' });
      const none = await post().send({});

      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toEqual(confirmed);
      expect(stubs.confirmName.calls[0]!.input).toEqual({ expectedVersion: 4, origin: ORIGIN });
      expect(named.status).toBe(400);
      expect(detailsOf(named)).toEqual({
        fields: [
          { path: 'businessName', code: 'unknown-field' },
          { path: 'name', code: 'unknown-field' },
        ],
      });
      expect(none.status).toBe(400);
      expect(stubs.confirmName.calls).toHaveLength(1);
      expect(JSON.stringify(logLines)).not.toContain('CANARY REGISTER NAME');
    });

    it.each([
      [{ code: 'register-name.not-shown' }, 409],
      [{ code: 'file.incomplete', missing: ['identifier'] }, 409],
      [{ code: 'conflict.stale' }, 409],
      [{ code: 'lookup.limit', retryAfterSeconds: 9 }, 429],
      [{ code: 'file.not-found' }, 404],
      [{ code: 'access.denied' }, 403],
      [{ code: 'sellers.unavailable' }, 503],
    ] as const)('maps the register-name failure %j to %s, no-store', async (failure, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.confirmName.next = { ok: false, error: failure };

      const response = await http()
        .post('/sellers/my-file/register-name/confirm')
        .set(session.headers)
        .send({ expectedVersion: 4 });

      expect(response.status).toBe(status);
      expect(response.headers['cache-control']).toBe('no-store');
      expect((response.body as { code: string }).code).toBe(failure.code);
    });

    it('keeps the reviewer register route behind an admin session: a visitor and a seller session are refused by the real gate', async () => {
      await boot(false);
      const session = await signedIn(code);
      const path = '/sellers/admin/01928a3c-0000-7000-8000-000000000001/register-check';

      const visitor = await http().get(path).set('x-market-id', code);
      const seller = await http().get(path).set(session.headers);

      expect(visitor.status).toBe(401);
      expect(visitor.body).toEqual({
        statusCode: 401,
        code: expect.stringMatching(/^(access\.unauthenticated|session\.invalid)$/) as unknown,
      });
      // A seller's cookie is not read on a route of the admin population (identity design 6.4).
      expect(seller.status).toBe(401);
    });

    it('answers lookup.limit as 429 with Retry-After, and a refusal never carries the number', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveIdentifier.next = {
        ok: false,
        error: { code: 'lookup.limit', retryAfterSeconds: 3600 },
      };

      const refused = await http()
        .put('/sellers/my-file/identifier')
        .set(session.headers)
        .send({ identifier: '51 824 753 556' });

      expect(refused.status).toBe(429);
      expect(refused.headers['retry-after']).toBe('3600');
      expect(refused.headers['cache-control']).toBe('no-store');
      expect(refused.body).toEqual({
        statusCode: 429,
        code: 'lookup.limit',
        details: { retryAfterSeconds: 3600 },
      });
      expect(JSON.stringify(refused.body)).not.toContain('824');
    });

    it('checks an identifier from a POST body and answers the display form', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.validateIdentifier.next = { ok: true, value: { display: '51 824 753 556' } };

      const checked = await http()
        .post('/sellers/my-file/identifier-check')
        .set(session.headers)
        .send({ identifier: '51824753556' });
      const missing = await http()
        .post('/sellers/my-file/identifier-check')
        .set(session.headers)
        .send({});

      expect(checked.status).toBe(200);
      expect(checked.headers['cache-control']).toBe('no-store');
      expect(checked.body).toEqual({ display: '51 824 753 556' });
      expect(stubs.validateIdentifier.calls[0]!.input).toEqual({ identifier: '51824753556' });
      expect(detailsOf(missing)).toEqual({ fields: [{ path: 'identifier', code: 'required' }] });
      expect(stubs.validateIdentifier.calls).toHaveLength(1);
    });

    it.each([
      ['identifier.format', 400],
      ['identifier.checksum', 400],
      ['file.not-found', 404],
      ['file.change-request-required', 409],
      ['conflict.stale', 409],
      ['sellers.unavailable', 503],
    ] as const)('maps the identifier failure %s to %i, codes only', async (failure, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.saveIdentifier.next = { ok: false, error: { code: failure } };
      stubs.validateIdentifier.next = { ok: false, error: { code: failure } };

      for (const response of [
        await http()
          .put('/sellers/my-file/identifier')
          .set(session.headers)
          .send({ identifier: 'SECRET-NUMBER' }),
        await http()
          .post('/sellers/my-file/identifier-check')
          .set(session.headers)
          .send({ identifier: 'SECRET-NUMBER' }),
      ]) {
        expect(response.status).toBe(status);
        expect(response.body).toEqual({ statusCode: status, code: failure });
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.text).not.toContain('SECRET-NUMBER');
      }
      expect(JSON.stringify(logLines)).not.toContain('SECRET-NUMBER');
    });

    it('submits the versions the seller ticked with the origin of the socket, and answers the revision', async () => {
      await boot(true);
      const session = await signedIn(code);
      const at = Temporal.Instant.from('2026-10-08T10:00:00Z');
      stubs.submit.next = {
        ok: true,
        value: { revisionNo: 1, version: 7, submittedAt: at, resubmission: false },
      };

      const response = await http()
        .post('/sellers/my-file/submit')
        .set(session.headers)
        .send({ ...AGREED, sellerTerms: 3 });

      expect(response.status).toBe(200);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.body).toEqual({
        revisionNo: 1,
        version: 7,
        submittedAt: '2026-10-08T10:00:00Z',
        resubmission: false,
      });
      expect(stubs.submit.calls.map((call) => call.input)).toEqual([
        { agreed: { ...AGREED, sellerTerms: 3 }, origin: ORIGIN },
      ]);
      const [call] = stubs.submit.calls;
      expect(call!.context.market.marketId).toBe(code);
      expect(call!.context.actor).toMatchObject({ kind: 'authenticated', population: 'seller' });
    });

    it.each([
      [undefined, ['sellerTerms', 'licenceStatement', 'detailsStatement'], 'required'],
      [{}, ['sellerTerms', 'licenceStatement', 'detailsStatement'], 'required'],
      [{ sellerTerms: 1, licenceStatement: 1 }, ['detailsStatement'], 'required'],
      [{ ...AGREED, sellerTerms: null }, ['sellerTerms'], 'required'],
      [{ ...AGREED, sellerTerms: 0 }, ['sellerTerms'], 'type'],
      [{ ...AGREED, licenceStatement: '1' }, ['licenceStatement'], 'type'],
      [{ ...AGREED, detailsStatement: true }, ['detailsStatement'], 'type'],
      [{ ...AGREED, sellerTerms: 1.5 }, ['sellerTerms'], 'type'],
    ])('refuses a submit without all three ticks: %j', async (body, paths, problem) => {
      await boot(true);
      const session = await signedIn(code);

      const response = await http().post('/sellers/my-file/submit').set(session.headers).send(body);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: paths.map((path) => ({ path, code: problem })) },
      });
      expect(stubs.submit.calls).toHaveLength(0);
    });

    it('answers what the seller agrees to; unavailable terms are 503', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.documents.next = {
        ok: true,
        value: {
          sellerTerms: {
            versionNo: 2,
            publishedAt: Temporal.Instant.from('2026-10-01T00:00:00Z'),
          },
          licenceStatement: { versionNo: 1, text: 'Licences.' },
          detailsStatement: { versionNo: 1, text: 'True.' },
        },
      };
      const read = () => http().get('/sellers/my-file/documents').set(session.headers);

      const documents = await read();
      stubs.documents.next = { ok: false, error: { code: 'terms.unavailable' } };
      const none = await read();

      expect(documents.status).toBe(200);
      expect(documents.headers['cache-control']).toBe('no-store');
      expect(documents.body).toEqual({
        sellerTerms: { versionNo: 2, publishedAt: '2026-10-01T00:00:00Z' },
        licenceStatement: { versionNo: 1, text: 'Licences.' },
        detailsStatement: { versionNo: 1, text: 'True.' },
      });
      expect(none.status).toBe(503);
      expect(none.body).toEqual({ statusCode: 503, code: 'terms.unavailable' });
    });

    it.each([
      ['submit', AGREED],
      ['withdraw', {}],
    ] as const)(
      '%s: another field (a seller id, a state) is 400 and a non-JSON body 415, without a call',
      async (route, body) => {
        await boot(true);
        const session = await signedIn(code);
        const post = () => http().post(`/sellers/my-file/${route}`).set(session.headers);

        const extra = await post().send({ ...body, sellerId: 'x', state: 'approved' });
        const text = await post().set('content-type', 'text/plain').send('approve');

        expect(extra.status).toBe(400);
        expect(extra.body).toEqual({
          statusCode: 400,
          code: 'validation.failed',
          details: {
            fields: [
              { path: 'sellerId', code: 'unknown-field' },
              { path: 'state', code: 'unknown-field' },
            ],
          },
        });
        expect(text.status).toBe(415);
        expect(stubs[route].calls).toHaveLength(0);
      },
    );

    it.each([
      [{ code: 'file.incomplete', missing: ['address', 'slug'] }, 409],
      [{ code: 'address.outside-service-area' }, 409],
      [{ code: 'identifier.not-matched' }, 409],
      [{ code: 'slug.taken' }, 409],
      [{ code: 'slug.format' }, 400],
      [{ code: 'slug.reserved' }, 400],
      [{ code: 'file.already-submitted' }, 409],
      [{ code: 'seller-access.wrong-state' }, 409],
      [{ code: 'file.change-request-required' }, 409],
      [{ code: 'conflict.stale' }, 409],
      [{ code: 'file.not-found' }, 404],
      [{ code: 'lookup.limit', retryAfterSeconds: 9 }, 429],
      [{ code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 2 }, 409],
      [{ code: 'terms.unavailable' }, 503],
      [{ code: 'sellers.unavailable' }, 503],
      [{ code: 'access.unavailable' }, 503],
    ] as const)('maps the submit failure %j to %s, no-store', async (failure, status) => {
      await boot(true);
      const session = await signedIn(code);
      stubs.submit.next = { ok: false, error: failure };

      const response = await http()
        .post('/sellers/my-file/submit')
        .set(session.headers)
        .send(AGREED);

      expect(response.status).toBe(status);
      expect(response.headers['cache-control']).toBe('no-store');
      expect((response.body as { code: string }).code).toBe(failure.code);
      if (failure.code === 'file.incomplete') {
        expect(detailsOf(response)).toEqual({
          fields: [
            { path: 'address', code: 'required' },
            { path: 'slug', code: 'required' },
          ],
        });
      }
      if (failure.code === 'terms.outdated') {
        expect(detailsOf(response)).toEqual({ document: 'seller-terms', currentVersionNo: 2 });
      }
      if (failure.code === 'lookup.limit') expect(response.headers['retry-after']).toBe('9');
    });

    it('withdraws and answers the version; nothing to withdraw is 409', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.withdraw.next = { ok: true, value: { version: 9 } };

      const withdrawn = await http().post('/sellers/my-file/withdraw').set(session.headers);
      stubs.withdraw.next = { ok: false, error: { code: 'file.nothing-to-withdraw' } };
      const nothing = await http().post('/sellers/my-file/withdraw').set(session.headers);

      expect(withdrawn.status).toBe(200);
      expect(withdrawn.body).toEqual({ version: 9 });
      expect(withdrawn.headers['cache-control']).toBe('no-store');
      expect(nothing.status).toBe(409);
      expect(nothing.body).toEqual({ statusCode: 409, code: 'file.nothing-to-withdraw' });
      expect(stubs.withdraw.calls[0]!.input).toEqual({});
    });

    it('refuses an unsafe submit from another origin or a cross-site request, without a call', async () => {
      await boot(true);
      const session = await signedIn(code);
      stubs.submit.next = {
        ok: true,
        value: {
          revisionNo: 1,
          version: 2,
          submittedAt: Temporal.Instant.from('2026-10-08T10:00:00Z'),
          resubmission: false,
        },
      };

      const foreign = await http()
        .post('/sellers/my-file/submit')
        .set({ ...session.headers, origin: 'https://evil.example' })
        .send(AGREED);
      const crossSite = await http()
        .post('/sellers/my-file/submit')
        .set({ ...session.headers, 'sec-fetch-site': 'cross-site' })
        .send(AGREED);

      expect(foreign.status).toBe(403);
      expect(crossSite.status).toBe(403);
      expect(stubs.submit.calls).toHaveLength(0);
    });

    it('is in the OpenAPI document with its twelve routes, the CSRF header, 415 and 429', async () => {
      await boot(true, { API_DOCS_ENABLED: 'true' });

      const response = await http().get('/docs-json').expect(200);

      type Operation = {
        parameters?: { name: string }[];
        responses: Record<string, unknown>;
      };
      const paths = (response.body as { paths: Record<string, Record<string, Operation>> }).paths;
      const routes = [
        ['get', '/sellers/my-file'],
        ['get', '/sellers/my-file/form-descriptors'],
        ['get', '/sellers/my-file/documents'],
        ['put', '/sellers/my-file/general'],
        ['put', '/sellers/my-file/address'],
        ['put', '/sellers/my-file/slug'],
        ['post', '/sellers/my-file/slug-check'],
        ['put', '/sellers/my-file/identifier'],
        ['post', '/sellers/my-file/identifier-check'],
        ['post', '/sellers/my-file/register-name/confirm'],
        ['post', '/sellers/my-file/submit'],
        ['post', '/sellers/my-file/withdraw'],
      ] as const;
      for (const [method, path] of routes) expect(paths[path]?.[method]).toBeDefined();
      for (const [method, path] of routes.slice(3)) {
        const operation = paths[path]![method]!;
        expect(operation.parameters?.map((p) => p.name.toLowerCase())).toContain('x-csrf-token');
        expect(Object.keys(operation.responses)).toEqual(expect.arrayContaining(['415', '429']));
      }
    });

    it('maps the read failures (404, 503)', async () => {
      await boot(true);
      const session = await signedIn(code);

      stubs.read.next = { ok: false, error: { code: 'file.not-found' } };
      const missing = await http().get('/sellers/my-file').set(session.headers);
      stubs.read.next = { ok: false, error: { code: 'sellers.unavailable' } };
      const unavailable = await http().get('/sellers/my-file').set(session.headers);

      expect([missing.status, unavailable.status]).toEqual([404, 503]);
      expect(missing.headers['cache-control']).toBe('no-store');
      expect(unavailable.headers['cache-control']).toBe('no-store');
    });
  });
});
