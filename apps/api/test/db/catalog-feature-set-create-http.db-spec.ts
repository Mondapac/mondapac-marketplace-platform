import { randomBytes, randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import request from 'supertest';
import { SeedAttributes } from '../../src/modules/catalog/application/use-cases/seed-attributes.use-case';
import { SeedCertificationTypes } from '../../src/modules/certification/application/use-cases/seed-certification-types.use-case';
import {
  SESSION_REPOSITORY,
  type SessionRepository,
} from '../../src/modules/identity/application/ports/session.repository';
import { openSession } from '../../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../../src/platform/call-context/csrf';
import { UNIT_OF_WORK, type UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import { createTestApp } from '../support/test-app';
import { panelHeaders, TEST_MARKETS } from '../support/test-config';
import { marketOf } from './persistence-support';
import { featureSetCreateTestDatabaseUrl } from './test-database';

// The panel's Add attribute set over HTTP on PostgreSQL, for both Market fixtures: the whole
// application with nothing of the catalogue, identity or system requests replaced (the claim words,
// the attributes and the set to copy are the Market's own seed). Proved in both states of the review policy of
// area catalogue. Off (a Market with one admin): a create, from scratch or as a copy, is written at
// once and answers 201. On (the default): the same create answers 202 and writes nothing until a
// second admin approves it. A code already in use is refused in both. Runs on its own copy of the
// run database (global-setup.ts), because the policy is one row for the whole Market.

const SETS = '/catalog/admin/feature-sets';
const CREATED = '2026-12-01T00:00:00Z';
const PASSWORD_HASH = '$argon2id$v=19$m=65536,t=3,p=1$c2FsdHNhbHRzYWx0c2FsdA$dGFn';
const KEYS = [
  'catalog.attribute.view',
  'catalog.attribute.edit',
  'system-requests.request.view',
  'system-requests.catalogue.review',
];
const newId = <T extends string>(): Id<T> =>
  `01990000-0000-7000-8000-${randomBytes(6).toString('hex')}` as Id<T>;

interface SetDetail {
  readonly code: string;
  readonly groups: readonly {
    readonly groupCode: string;
    readonly names?: Record<string, string>;
    readonly attributes: readonly { readonly code: string; readonly level: string }[];
  }[];
}

describe.each(TEST_MARKETS)('add a feature set over HTTP on PostgreSQL in market %s', (code) => {
  const market = marketOf(code);
  const tokens = new RandomSessionTokens();
  let app: NestExpressApplication;
  let sql: Client;
  let logs: jest.SpyInstance[];
  let author: Record<string, string>;
  let approver: Record<string, string>;
  let locale: string;
  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    logs = (['log', 'warn', 'error', 'debug'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
    ({ app } = await createTestApp({
      env: { DATABASE_URL: featureSetCreateTestDatabaseUrl() },
      panelOrigins: true,
    }));
    sql = new Client({ connectionString: featureSetCreateTestDatabaseUrl() });
    await sql.connect();
    const system = testCallContext(market, 'system', `db-set-create-${randomUUID()}`);
    // The claim words first: every attribute and set name is checked against them.
    const claims = await app.get(SeedCertificationTypes).execute(system, {});
    if (!claims.ok) throw new Error(`certification seed failed: ${claims.error.code}`);
    const seeded = await app.get(SeedAttributes).execute(system, {});
    if (!seeded.ok) throw new Error(`attribute seed failed: ${seeded.error.code}`);
    const roleId = await editorRole();
    author = await adminSession(roleId);
    approver = await adminSession(roleId);
    const list = await http().get(SETS).set(author).expect(200);
    locale = (list.body as { locales: { default: string } }).locales.default;
  });
  afterAll(async () => {
    await sql.end();
    await app.close();
    logs.forEach((spy) => spy.mockRestore());
  });

  /** A custom role as the Platform Administrator grants it: the edit key is in no default role. */
  async function editorRole(): Promise<Id<'Role'>> {
    const roleId = newId<'Role'>();
    await sql.query(
      `INSERT INTO identity.roles (id, market_id, tenant_id, scope, kind, name, name_normalized,
         version, created_at)
       VALUES ($1, $2, 'default', 'platform', 'custom', 'Set editor', 'set editor', 1, $3)`,
      [roleId, code, CREATED],
    );
    for (const key of KEYS) {
      await sql.query(
        `INSERT INTO identity.role_permissions (market_id, tenant_id, role_id, permission_key)
         VALUES ($1, 'default', $2, $3)`,
        [code, roleId, key],
      );
    }
    return roleId;
  }

  /** An active admin with this role, signed in: the headers the panel's requests carry. */
  async function adminSession(roleId: Id<'Role'>): Promise<Record<string, string>> {
    const accountId = newId<'Account'>();
    const email = `set.${accountId}@admin.example`;
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, email_verified_at, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', 'admin', $3, $3, 'Editor', 'active', $4, $4, 1, $4)`,
      [accountId, code, email, CREATED],
    );
    await sql.query(
      `INSERT INTO identity.password_credentials
         (market_id, tenant_id, account_id, password_hash, changed_at)
       VALUES ($1, 'default', $2, $3, $4)`,
      [code, accountId, PASSWORD_HASH, CREATED],
    );
    await sql.query(
      `INSERT INTO identity.role_assignments (id, market_id, tenant_id, account_id, role_id,
         assigned_by_account_id, assigned_at, version)
       VALUES ($1, $2, 'default', $3, $4, NULL, $5, 1)`,
      [newId(), code, accountId, roleId, CREATED],
    );
    const issued = tokens.issue();
    const stored = await app.get<UnitOfWork>(UNIT_OF_WORK).run(market, async () => {
      await app.get<SessionRepository>(SESSION_REPOSITORY).add(
        market,
        openSession({
          id: newId<'Session'>(),
          marketId: market.marketId,
          accountId,
          population: 'admin',
          transport: 'cookie',
          lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
          now: Temporal.Now.instant(),
        }),
        issued.tokenHash,
      );
      return ok(null);
    });
    if (!stored.ok) throw new Error('session not stored');
    return {
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  /** Settings > Approval rules: whether this Market reviews the catalogue. */
  const setReview = (enabled: boolean) =>
    sql.query(
      `INSERT INTO system_requests.policy_areas (market_id, tenant_id, area, enabled, default_risk,
         version, updated_at, updated_by_account_id)
       VALUES ($1, 'default', 'catalogue', $2, 'medium', 1, now(), $3)
       ON CONFLICT (market_id, area) DO UPDATE
         SET enabled = $2, version = system_requests.policy_areas.version + 1`,
      [code, enabled, newId()],
    );

  const rowsOf = async (setCode: string) =>
    (
      await sql.query<{ id: string; status: string }>(
        'SELECT id, status FROM catalog.attribute_families WHERE market_id = $1 AND code = $2',
        [code, setCode],
      )
    ).rows;
  const detailOf = async (id: string) =>
    (await http().get(`${SETS}/${id}`).set(author).expect(200)).body as SetDetail;
  const contentOf = (detail: SetDetail) =>
    detail.groups.map((group) => ({
      groupCode: group.groupCode,
      attributes: group.attributes.map((entry) => ({ code: entry.code, level: entry.level })),
    }));

  const newCode = () => `set-${randomBytes(4).toString('hex')}`;
  const scratch = (setCode: string) => ({
    code: setCode,
    names: { [locale]: `Pantry ${setCode}` },
    groups: [
      {
        groupCode: 'core',
        names: { [locale]: 'Core' },
        attributes: [
          { code: 'brand', level: 'required' },
          { code: 'country-of-origin', level: 'recommended' },
          { code: 'manufacturer', level: 'optional' },
        ],
      },
    ],
  });
  /** What the panel sends for a copy of the largest seeded set: its groups, order and levels. */
  async function copy(setCode: string) {
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM catalog.attribute_families
        WHERE market_id = $1 AND created_at = (SELECT min(created_at)
          FROM catalog.attribute_families WHERE market_id = $1)
        ORDER BY code LIMIT 1`,
      [code],
    );
    const source = await detailOf(rows[0]!.id);
    const core = scratch(setCode).groups[0]!;
    const levels = new Map(
      source.groups.flatMap((group) => group.attributes.map((entry) => [entry.code, entry.level])),
    );
    const coreCodes = core.attributes.map((entry) => entry.code);
    const groups = [
      {
        ...core,
        attributes: core.attributes.map((entry) => ({
          code: entry.code,
          level: levels.get(entry.code) ?? entry.level,
        })),
      },
      ...source.groups
        .filter((group) => group.groupCode !== 'core')
        .map((group) => ({
          groupCode: group.groupCode,
          names: { [locale]: group.groupCode, ...group.names },
          attributes: group.attributes
            .filter((entry) => !coreCodes.includes(entry.code))
            .map(({ code: attribute, level }) => ({ code: attribute, level })),
        })),
    ];
    return { source, body: { code: setCode, names: { [locale]: `Copy ${setCode}` }, groups } };
  }

  describe('with the review of the catalogue off', () => {
    beforeAll(() => setReview(false));

    it('says so in the list the panel reads', async () => {
      const list = await http().get(SETS).set(author).expect(200);
      expect(list.body).toMatchObject({ review: { reviewed: false } });
    });

    it('creates a set from scratch at once, with no request to approve', async () => {
      const setCode = newCode();
      const body = scratch(setCode);
      const created = await http().post(SETS).set(author).send(body).expect(201);
      expect(created.body).toMatchObject({ featureSet: { code: setCode, status: 'active' } });
      expect(created.body).not.toHaveProperty('request');
      const rows = await rowsOf(setCode);
      expect(rows).toEqual([
        { id: (created.body as { featureSet: { id: string } }).featureSet.id, status: 'active' },
      ]);
      expect(contentOf(await detailOf(rows[0]!.id))).toEqual(
        body.groups.map(({ groupCode, attributes }) => ({ groupCode, attributes })),
      );
      const requests = await sql.query(
        'SELECT 1 FROM system_requests.requests WHERE market_id = $1 AND subject_ref = $2',
        [code, setCode],
      );
      expect(requests.rows).toEqual([]);
    });

    it('creates a copy at once and leaves the set it is copied from as it was', async () => {
      const setCode = newCode();
      const { source, body } = await copy(setCode);
      expect(body.groups.length).toBeGreaterThan(1);
      await http().post(SETS).set(author).send(body).expect(201);
      const [row] = await rowsOf(setCode);
      expect(contentOf(await detailOf(row!.id))).toEqual(
        body.groups.map(({ groupCode, attributes }) => ({ groupCode, attributes })),
      );
      const [sourceRow] = await rowsOf(source.code);
      expect(await detailOf(sourceRow!.id)).toEqual(source);
    });

    it('refuses a code in use and keeps the one set', async () => {
      const setCode = newCode();
      await http().post(SETS).set(author).send(scratch(setCode)).expect(201);
      const before = await rowsOf(setCode);
      const again = await http().post(SETS).set(author).send(scratch(setCode)).expect(409);
      expect(again.body).toMatchObject({ code: 'feature-set.code-taken' });
      expect(await rowsOf(setCode)).toEqual(before);
    });
  });

  describe('with the review of the catalogue on', () => {
    beforeAll(() => setReview(true));

    const approve = (requestId: string, by: Record<string, string>) =>
      http().post(`/system-requests/admin/requests/${requestId}/approve`).set(by).send({});

    it('says so in the list the panel reads, and asks for a note', async () => {
      const list = await http().get(SETS).set(author).expect(200);
      expect(list.body).toMatchObject({ review: { reviewed: true } });
      const setCode = newCode();
      const refused = await http().post(SETS).set(author).send(scratch(setCode)).expect(400);
      expect(refused.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'note', code: 'required' }] },
      });
      expect(await rowsOf(setCode)).toEqual([]);
    });

    it.each(['from scratch', 'as a copy'])(
      'writes nothing for a set %s until a second admin approves it',
      async (start) => {
        const setCode = newCode();
        const body = start === 'as a copy' ? (await copy(setCode)).body : scratch(setCode);
        const sent = await http()
          .post(SETS)
          .set(author)
          .send({ ...body, note: 'A new category' })
          .expect(202);
        expect(sent.body).toEqual({
          request: { id: <unknown>expect.any(String), number: <unknown>expect.any(Number) },
        });
        expect(await rowsOf(setCode)).toEqual([]);
        const requestId = (sent.body as { request: { id: string } }).request.id;

        const own = await approve(requestId, author).expect(403);
        expect(own.body).toMatchObject({ code: 'system-requests.own-request' });
        expect(await rowsOf(setCode)).toEqual([]);

        await approve(requestId, approver).expect(200);
        const rows = await rowsOf(setCode);
        expect(rows).toEqual([{ id: <unknown>expect.any(String), status: 'active' }]);
        expect(contentOf(await detailOf(rows[0]!.id))).toEqual(
          body.groups.map(({ groupCode, attributes }) => ({ groupCode, attributes })),
        );
      },
    );

    it('refuses a code already waiting, and a code in use', async () => {
      const setCode = newCode();
      const send = () =>
        http()
          .post(SETS)
          .set(author)
          .send({ ...scratch(setCode), note: 'A new category' });
      const sent = await send().expect(202);
      const { id, number } = (sent.body as { request: { id: string; number: number } }).request;
      const waiting = await send().expect(409);
      expect(waiting.body).toMatchObject({
        code: 'system-requests.already-pending',
        details: { pendingNumber: number },
      });
      await approve(id, approver).expect(200);
      const taken = await send().expect(409);
      expect(taken.body).toMatchObject({ code: 'feature-set.code-taken' });
      expect(await rowsOf(setCode)).toHaveLength(1);
    });
  });
});
