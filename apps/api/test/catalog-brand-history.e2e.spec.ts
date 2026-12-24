import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { BRAND_MERGE_STORE } from '../src/modules/catalog/application/ports/brand-merge.store';
import { BRAND_READER } from '../src/modules/catalog/application/ports/brand.reader';
import { BRAND_REPOSITORY } from '../src/modules/catalog/application/ports/brand.repository';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import {
  AUDIT_TRAIL_READER,
  type AuditTrailReader,
  type AuditTrailRow,
  type AuditTrailScope,
} from '../src/platform/audit/audit-trail-reader';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { brandState, MemoryBrandMerges, MemoryBrands } from './support/catalog-brand-fakes';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The brand page's History card over HTTP (brands v2 phase 5): the real guards, the gate with the
// real role seed, identity's change-actors rule (through the identity fakes) and the use case; the
// brand store and catalog's audit reader as in-memory fakes. Proved in both Market fixtures: the
// key gate (no session, a seller, no key), the paging and the refusals, and the admin's name.

const START = Temporal.Instant.from('2026-12-01T00:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const EDITOR = id<'Account'>(0xd801);
const NOBODY = id<'Account'>(0xd802);
const EDITOR_ROLE = id<'Role'>(0xf821);
const EMPTY_ROLE = id<'Role'>(0xf822);
const BRAND = id<'Brand'>(0xd901);
const MISSING = id<'Brand'>(0xd9ff);

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

/** Catalog's audit reader: two edits of BRAND, newest first, by the editor. */
class FakeAuditTrail implements AuditTrailReader {
  readonly scopes: AuditTrailScope[] = [];
  history(): never {
    throw new Error('not used');
  }
  historyOf(_market: MarketContext, scope: AuditTrailScope) {
    this.scopes.push(scope);
    const rows: AuditTrailRow[] = [2, 1].map((n) => ({
      id: id<'AuditEntry'>(0xa000 + n),
      occurredAt: START.add({ hours: n }),
      actorType: 'USER',
      actorId: EDITOR,
      before: { status: 'active' },
      after: { status: 'active', nameChanged: n === 2, imagesChanged: n === 1 },
      action: 'catalog.brand.edited',
      targetId: scope.targetId ?? '',
    }));
    const start = scope.after === null ? 0 : rows.findIndex((r) => r.id === scope.after) + 1;
    if (start === 0 && scope.after !== null) {
      return Promise.resolve(err({ code: 'cursor.unknown' as const }));
    }
    return Promise.resolve(ok(rows.slice(start, start + scope.limit)));
  }
}

describe('brand history route over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const brands = new MemoryBrands();
  const merges = new MemoryBrandMerges(brands);
  const trail = new FakeAuditTrail();
  const http = () => request(app.getHttpServer());
  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  beforeEach(async () => {
    fakes.reset();
    brands.reset();
    merges.reset();
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info', API_DOCS_ENABLED: 'true' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START.add({ hours: 5 })))
          .overrideProvider(BRAND_REPOSITORY)
          .useValue(brands)
          .overrideProvider(BRAND_READER)
          .useValue(brands)
          .overrideProvider(BRAND_MERGE_STORE)
          .useValue(merges)
          .overrideProvider(AUDIT_TRAIL_READER)
          .useValue(trail),
    }));
  });
  afterEach(async () => {
    await app?.close();
  });

  async function seeded(code: string) {
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'brand-h001'), {});
    const marketId = code as AccountState['marketId'];
    let n = 0;
    for (const [roleId, keys] of [
      [EDITOR_ROLE, ['catalog.brand.read', 'catalog.brand.edit']],
      [EMPTY_ROLE, ['catalog.product.read']],
    ] as const) {
      fakes.seedRole({
        id: roleId,
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: `Role ${roleId.slice(-2)}`,
        permissionKeys: [...keys],
        version: 1,
        createdAt: START,
      });
    }
    for (const [accountId, label, roleId] of [
      [EDITOR, 'editor', EDITOR_ROLE],
      [NOBODY, 'nobody', EMPTY_ROLE],
    ] as const) {
      n += 1;
      fakes.seedAccount({
        id: accountId,
        marketId,
        population: 'admin',
        email: { typed: `${label}@example.com`, normalized: `${label}@example.com` },
        displayName: `Name ${label}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe9a0 + n),
        marketId,
        accountId,
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
    brands.seed(brandState(BRAND, 'Acme Tea'));
  }

  function session(code: string, account: Id<'Account'>, n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(0xfa00 + n),
        marketId: code as AccountState['marketId'],
        accountId: account,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START.add({ hours: 5 }),
      }),
      issued.tokenHash,
    );
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
    };
  }

  it('documents the history route in OpenAPI', async () => {
    const document = (await http().get('/docs-json').expect(200)).body as {
      paths: Record<string, Record<string, unknown>>;
    };
    expect(document.paths['/catalog/admin/brands/{brandId}/history']).toHaveProperty('get');
  });

  it.each(TEST_MARKETS)('reads the history of a brand in market %s', async (code) => {
    await seeded(code);
    const path = `/catalog/admin/brands/${BRAND}/history`;
    await http()
      .get(path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') })
      .expect(401);
    await http()
      .get(path)
      .set(session(code, NOBODY, 1))
      .expect(403);

    const editor = session(code, EDITOR, 2);
    const first = await http().get(`${path}?limit=1`).set(editor).expect(200);
    expect(first.body).toEqual({
      items: [
        {
          id: id<'AuditEntry'>(0xa002),
          action: 'edited',
          at: START.add({ hours: 2 }).toString(),
          by: { kind: 'member', displayName: 'Name editor' },
          status: { before: 'active', after: 'active' },
          changed: ['name'],
          counts: {},
          reasonGiven: null,
          proposedBySeller: null,
          undo: null,
        },
      ],
      next: id<'AuditEntry'>(0xa002),
    });
    expect(trail.scopes.at(-1)).toMatchObject({ targetId: BRAND, limit: 2 });
    const next = (first.body as { next: string }).next;
    const second = await http().get(`${path}?limit=1&after=${next}`).set(editor).expect(200);
    expect(second.body).toMatchObject({ items: [{ changed: ['pictures'] }], next: null });

    const bad = await http().get(`${path}?limit=51`).set(editor).expect(400);
    expect(bad.body).toMatchObject({ code: 'validation.failed' });
    await http().get(`/catalog/admin/brands/${MISSING}/history`).set(editor).expect(404);
    await http().get('/catalog/admin/brands/not-a-uuid/history').set(editor).expect(404);
    const unknown = await http()
      .get(`${path}?after=${id<'AuditEntry'>(0xa0ff)}`)
      .set(editor)
      .expect(400);
    expect(unknown.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'after', code: 'unknown' }] },
    });
    await http().get(`${path}?after=x`).set(editor).expect(400);
  });
});
