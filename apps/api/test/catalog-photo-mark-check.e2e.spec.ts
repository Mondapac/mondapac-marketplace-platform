import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import sharp from 'sharp';
import {
  PHOTO_MARK_READER,
  type PhotoMarkOwner,
  type PhotoMarkReader,
} from '../src/modules/catalog/application/ports/photo-mark.reader';
import { embedMark } from '../src/platform/images/invisible-mark';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// Check a photo (photo studio 3g, part 2) over HTTP, with the real guards, body parser, controller,
// gate, use case and mark reading on both Market fixtures. Identity's ports and the mark reader are
// in-memory fakes (the SQL is test/db/catalog-photo-studio.db-spec.ts).

const START = Temporal.Instant.from('2026-12-10T03:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const PATH = '/catalog/admin/photo-studio/check-photo';
const MARK = 0x5eed1234;
const OTHER_MARK = 0x0badcafe;

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const n12 = (n: number) => String(n).padStart(12, '0');
const accountId = (n: number) => id<'Account'>(`01990000-0000-7000-8000-${n12(0xb100 + n)}`);
const sessionId = (n: number) => `01990000-0000-7000-8000-${n12(0xf400 + n)}`;
const ROOT = accountId(1);
const VIEWER = accountId(2);

/** The marks of each Market, in memory. */
class InMemoryMarks implements PhotoMarkReader {
  readonly owners = new Map<string, PhotoMarkOwner>();
  ownerOf = (market: MarketContext, mark: number): Promise<PhotoMarkOwner | null> =>
    Promise.resolve(this.owners.get(`${market.marketId}|${mark}`) ?? null);
}

/** A textured 800 x 800 picture as a JPEG of more than 64 KiB, marked with `mark` (or not). */
async function picture(mark: number | null): Promise<Buffer> {
  const side = 800;
  const px = new Uint8Array(side * side * 3);
  let seed = 7;
  for (let i = 0; i < px.length; i += 3) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    const v = 60 + ((seed >>> 16) % 120);
    px[i] = v;
    px[i + 1] = v - 20;
    px[i + 2] = v - 40;
  }
  if (mark !== null) embedMark(px, side, side, mark);
  return sharp(px, { raw: { width: side, height: side, channels: 3 } })
    .jpeg({ quality: 92 })
    .toBuffer();
}

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
let clock: FixedClock;

describe('photo studio settings over HTTP (integration, photo studio 3a)', () => {
  let app: NestExpressApplication;
  let marks: InMemoryMarks;
  const http = () => request(app.getHttpServer());

  async function boot(env: Record<string, string> = {}) {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info', ...env },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(new FakeUnitOfWork())
          .overrideProvider(PHOTO_MARK_READER)
          .useValue(marks),
    }));
  }

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
  const roleOf = (code: string, seedCode: string) =>
    [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
    )!.id;

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'acts-0001'), {});
    const marketId = code as AccountState['marketId'];
    for (const [n, idOf, seedCode] of [
      [1, ROOT, 'platform-administrator'],
      [2, VIEWER, 'viewer'],
    ] as const) {
      fakes.seedAccount({
        id: idOf,
        marketId,
        population: 'admin',
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(`01990000-0000-7000-8000-${n12(0xe200 + n)}`),
        marketId,
        accountId: idOf,
        roleId: roleOf(code, seedCode),
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      fakes.factors.set(idOf, {
        id: id<'SecondFactor'>(`01990000-0000-7000-8000-${n12(0xf300 + n)}`),
        marketId,
        accountId: idOf,
        state: 'active',
        secretCiphertext: 'sealed',
        pendingSecretCiphertext: null,
        lastAcceptedStep: null,
        activatedAt: START,
        lockedAt: null,
        createdAt: START,
        recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
          position: index + 1,
          codeHash: new Uint8Array(32).fill(index + 1),
          usedAt: null,
        })),
        version: 1,
      });
    }
  }

  function sessionHeaders(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(sessionId(n)),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const headersOf = (code: string) => ({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
  const post = (code: string, headers: Record<string, string> | null, body: unknown) => {
    const call = http().post(PATH).set(headersOf(code));
    if (headers === null) return call.send(body as object);
    return call.set(headers).send(body as object);
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    marks = new InMemoryMarks();
  });
  afterEach(async () => {
    await app.close();
  });

  it('documents the route in OpenAPI', async () => {
    await boot({ API_DOCS_ENABLED: 'true' });
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
      components: { schemas: Record<string, unknown> };
    };
    expect(document.paths[PATH]).toHaveProperty('post');
    for (const schema of ['CheckPhotoMarkRequest', 'PhotoMarkCheckDto', 'PhotoMarkOwnerDto']) {
      expect(document.components.schemas).toHaveProperty([schema]);
    }
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('reads the mark of a picture over 64 KiB and answers its photo, product and seller', async () => {
      await boot();
      await seeded(code);
      const owner: PhotoMarkOwner = {
        imageId: id<'ProductImage'>('01990000-0000-7000-8000-00000000a001'),
        productId: id<'Product'>('01990000-0000-7000-8000-00000000a002'),
        productCode: 'P-0001',
        productScope: 'SELLER',
        sellerId: id<'Seller'>('01990000-0000-7000-8000-00000000a003'),
        photoState: 'deleted',
        markedAt: START,
      };
      marks.owners.set(`${code}|${MARK}`, owner);
      const marked = await picture(MARK);
      expect(marked.length).toBeGreaterThan(64 * 1024);
      const found = await post(code, sessionHeaders(code, ROOT, 1), {
        data: marked.toString('base64'),
      });
      expect(found.status).toBe(200);
      expect(found.headers['cache-control']).toBe('no-store');
      expect(found.body).toMatchObject({
        result: 'found',
        mark: MARK,
        owner: {
          imageId: owner.imageId,
          productId: owner.productId,
          productCode: 'P-0001',
          productScope: 'SELLER',
          sellerId: owner.sellerId,
          photoState: 'deleted',
          markedAt: START.toString(),
        },
        width: 800,
        height: 800,
      });
      expect((found.body as { clarity: number }).clarity).toBeGreaterThan(0.3);

      const unknown = await post(code, sessionHeaders(code, ROOT, 2), {
        data: (await picture(OTHER_MARK)).toString('base64'),
      });
      expect(unknown.body).toMatchObject({ result: 'unknown', mark: OTHER_MARK });
      expect(unknown.body).not.toHaveProperty('owner');

      const none = await post(code, sessionHeaders(code, ROOT, 3), {
        data: (await picture(null)).toString('base64'),
      });
      expect(none.status).toBe(200);
      expect(none.body).toMatchObject({ result: 'none', width: 800, height: 800 });
      expect(none.body).not.toHaveProperty('mark');
    });

    it('refuses a Viewer, a visitor, a bad body and a file that is not a picture', async () => {
      await boot();
      await seeded(code);
      const data = (await picture(MARK)).toString('base64');
      expect((await post(code, sessionHeaders(code, VIEWER, 4), { data })).status).toBe(403);
      // Without an admin session and the CSRF header the large body never gets past 64 KiB.
      expect((await post(code, null, { data })).status).toBe(413);
      expect((await post(code, null, { data: 'AAAA' })).status).toBe(401);
      const root = () => sessionHeaders(code, ROOT, 5);
      expect((await post(code, root(), { data, extra: 1 })).status).toBe(400);
      expect((await post(code, root(), {})).status).toBe(400);
      const text = Buffer.from('not a picture at all').toString('base64');
      const refused = await post(code, root(), {
        data: text.padEnd(Math.ceil(text.length / 4) * 4, '='),
      });
      expect([400, 415]).toContain(refused.status);
      const gif = Buffer.from('R0lGODlhAQABAAAAACw=', 'base64');
      const notAllowed = await post(code, root(), { data: gif.toString('base64') });
      expect(notAllowed.status).toBe(415);
      expect(notAllowed.body).toMatchObject({ code: 'file.unsupported-type' });
    });
  });
});
