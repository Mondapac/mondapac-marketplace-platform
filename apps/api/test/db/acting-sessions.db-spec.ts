import { randomBytes, randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { PurgeExpired } from '../../src/modules/identity/application/use-cases/purge-expired.use-case';
import type { ActingSession } from '../../src/modules/identity/domain/acting-session';
import { PrismaActingSessionRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-acting-session.repository';
import { MarketConfigIdentityPolicy } from '../../src/modules/identity/infrastructure/market-config-identity-policy';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { prismaSessions } from '../support/acting-sessions';
import { IdentityFakes } from '../support/identity-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { ids } from './outbox-support';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { applicationDatabaseUrl, testDatabaseUrl } from './test-database';

// "Login as Seller" (SEL-08, ADR-0088) on PostgreSQL, as the application role: a link that works
// once whatever two tabs do, one opening per admin, the end of an opening written once, the purge
// next to the admin sessions it refers to, and what the application role may not change.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };

describe('the openings of a seller panel (database integration)', () => {
  const NOW = Temporal.Instant.from('2026-12-31T04:00:00Z');
  let sql: Client;
  let db: Persistence;
  let acting: PrismaActingSessionRepository;

  beforeAll(async () => {
    db = createPersistence();
    acting = new PrismaActingSessionRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const market = marketOf(code);
    let admin: Id<'Account'>;
    let adminSession: Id<'Session'>;
    let owner: Id<'Account'>;
    let seller: Id<'Seller'>;

    const inUnit = async <T>(work: () => Promise<T>, of = market): Promise<T> => {
      const run = await db.unitOfWork.run<T, never>(of, async () => ok(await work()));
      if (!run.ok) throw new Error('unit failed');
      return run.value;
    };
    const account = async (population: 'admin' | 'seller') => {
      const id = randomUUID();
      await sql.query(
        `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
           email_normalized, display_name, status, signed_up_at, version, created_at)
         VALUES ($1, $2, 'default', $3, $4, $4, 'Person', 'active', now(), 1, now())`,
        [id, code, population, `${id}@people.example`],
      );
      return id as Id<'Account'>;
    };
    const open = async (over: Partial<ActingSession> = {}) => {
      const handover = randomBytes(32);
      const session: ActingSession = {
        id: ids.next<'Session'>(),
        marketId: market.marketId,
        adminAccountId: admin,
        adminSessionId: adminSession,
        sellerId: seller,
        ownerAccountId: owner,
        reason: 'support-request',
        handoverExpiresAt: NOW.add({ seconds: 60 }),
        createdAt: NOW,
        lastSeenAt: NOW,
        idleTimeoutSeconds: 900,
        absoluteExpiresAt: NOW.add({ minutes: 30 }),
        endedAt: null,
        ...over,
      };
      await inUnit(() => acting.add(market, session, handover));
      return { session, handover };
    };

    beforeEach(async () => {
      admin = await account('admin');
      owner = await account('seller');
      adminSession = randomUUID() as Id<'Session'>;
      seller = randomUUID() as Id<'Seller'>;
      await sql.query(
        `INSERT INTO identity.sessions (id, market_id, tenant_id, account_id, population, token_hash,
           transport, created_at, last_seen_at, idle_timeout_seconds, absolute_expires_at)
         VALUES ($1, $2, 'default', $3, 'admin', $4, 'cookie', $5, $5, 1800, $6)`,
        [
          adminSession,
          code,
          admin,
          randomBytes(32),
          NOW.toString(),
          NOW.add({ hours: 8 }).toString(),
        ],
      );
      await sql.query(
        `INSERT INTO identity.seller_access (seller_id, market_id, tenant_id, origin, state,
           state_changed_at, reapply_count, registered_at, version, created_at)
         VALUES ($1, $2, 'default', 'self', 'approved', now(), 0, now(), 1, now())`,
        [seller, code],
      );
      await sql.query(
        `INSERT INTO identity.seller_memberships (id, market_id, tenant_id, account_id, seller_id,
           state, removed_at, version, created_at)
         VALUES ($1, $2, 'default', $3, $4, 'active', NULL, 1, now())`,
        [randomUUID(), code, owner, seller],
      );
    });

    it('lets one of two racing tabs use the link, and reads the people it stands on', async () => {
      const { session, handover } = await open();
      const tokens = [randomBytes(32), randomBytes(32)];

      const won = await Promise.all(
        tokens.map((token) => inUnit(() => acting.redeem(market, handover, token, NOW))),
      );

      expect([...won].sort()).toEqual([false, true]);
      const token = tokens[won.indexOf(true)]!;
      const read = await inUnit(() => acting.findForAuthentication(market, token));
      expect(read).toMatchObject({
        session: { id: session.id, adminAccountId: admin, sellerId: seller, endedAt: null },
        adminActive: true,
        adminSession: { id: adminSession },
        ownerActive: true,
        sellerAccessState: 'approved',
      });
      expect(await inUnit(() => acting.findByHandover(market, handover))).toBeNull();
      const other = marketOf(otherMarketOf(code));
      expect(await inUnit(() => acting.findForAuthentication(other, token), other)).toBeNull();
    });

    it('refuses a link after its minute, and one of an ended opening', async () => {
      const late = await open();
      const at = NOW.add({ seconds: 60 });
      expect(await inUnit(() => acting.redeem(market, late.handover, randomBytes(32), at))).toBe(
        false,
      );
      await inUnit(() => acting.end(market, { id: late.session.id }, 'closed', NOW));
      expect(await inUnit(() => acting.redeem(market, late.handover, randomBytes(32), NOW))).toBe(
        false,
      );
    });

    it('holds one open row per admin, whatever two requests do at once', async () => {
      const results = await Promise.allSettled([open(), open()]);
      expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    });

    it('answers an ended opening to exactly one of two enders', async () => {
      const { session } = await open();
      const enders = await Promise.all([
        inUnit(() => acting.end(market, { sellerId: seller }, 'seller-access-changed', NOW)),
        inUnit(() => acting.end(market, { adminAccountId: admin }, 'closed', NOW)),
      ]);
      expect(enders.flat().map(({ id }) => id)).toEqual([session.id]);
    });

    it('marks a page as seen once, also when two reads of it run together', async () => {
      const { session } = await open();
      const none = '00000000-0000-0000-0000-000000000000';
      const marks = await Promise.all(
        [1, 2, 3].map(() =>
          inUnit(() => acting.markViewed(market, session.id, 'orders', none, NOW)),
        ),
      );
      expect(marks.filter(Boolean)).toHaveLength(1);
    });

    it('ends with the sessions of the owner, with its audit row in the same unit', async () => {
      const { session } = await open();
      const rows: unknown[] = [];
      const sessions = prismaSessions(db.service, {
        record: (_context, entry) => {
          rows.push(entry);
          return Promise.resolve();
        },
      });
      const context = testCallContext(market, 'system', `db-acting-${randomUUID()}`);
      await inUnit(() => sessions.revokeAllOf(context, owner, 'password-changed', NOW, null));

      const ended = await inUnit(() => acting.findById(market, session.id));
      expect(ended?.endedAt?.toString()).toBe(NOW.toString());
      expect(rows).toHaveLength(1);
    });

    it('goes with its pages when it expired long ago, before the admin session it refers to', async () => {
      const { session } = await open();
      await inUnit(() => acting.markViewed(market, session.id, 'order', randomUUID(), NOW));
      await inUnit(() => acting.end(market, { id: session.id }, 'expired', NOW));
      await inUnit(() => acting.purgeExpired(market, NOW.add({ hours: 1 })));
      const { rows } = await sql.query(
        `SELECT 1 FROM identity.acting_session_views WHERE market_id = $1 AND acting_session_id = $2`,
        [code, session.id],
      );
      expect(rows).toEqual([]);
      expect(await inUnit(() => acting.findById(market, session.id))).toBeNull();
    });

    const recording = () => {
      const closed: unknown[] = [];
      const audit = {
        record: (_context: unknown, entry: { after?: unknown }) => {
          closed.push(entry.after);
          return Promise.resolve();
        },
      };
      return { closed, audit: audit as unknown as AuditWriter };
    };

    it.each([
      ['the admin signs out', 'admin-session-ended'],
      ['the store is suspended', 'seller-access-changed'],
    ] as const)('ends when %s', async (_what, reason) => {
      const { session } = await open();
      const { closed, audit } = recording();
      const sessions = prismaSessions(db.service, audit);
      const context = testCallContext(market, 'system', `db-acting-${randomUUID()}`);
      await inUnit(async () => {
        if (reason === 'admin-session-ended') {
          await sessions.revoke(context, adminSession, admin, 'sign-out', NOW);
        } else {
          await sessions.revokeAllOfSeller(context, seller, 'seller-suspended', NOW);
        }
      });
      expect((await inUnit(() => acting.findById(market, session.id)))?.endedAt).not.toBeNull();
      expect(closed).toMatchObject([{ actingSessionId: session.id, reason }]);
    });

    it('is closed in the audit log by the purge that deletes the admin session it came from', async () => {
      // Years ago: the purge runs over the whole Market, and other specs share this database.
      const then = Temporal.Instant.from('2020-01-01T00:00:00Z');
      await sql.query(
        `UPDATE identity.sessions SET created_at = $2, last_seen_at = $2, absolute_expires_at = $3
         WHERE id = $1`,
        [adminSession, then.toString(), then.add({ hours: 8 }).toString()],
      );
      const { session } = await open({
        createdAt: then,
        lastSeenAt: then,
        handoverExpiresAt: then.add({ seconds: 60 }),
        absoluteExpiresAt: then.add({ minutes: 30 }),
      });
      const { closed, audit } = recording();
      const fakes = new IdentityFakes();
      const purge = new PurgeExpired(createUseCaseGate(markets, admitAll), {
        unitOfWork: db.unitOfWork,
        sessions: prismaSessions(db.service, audit),
        acting,
        audit,
        throttles: fakes.throttleRepository,
        records: fakes.recordRepository,
        links: fakes.linkRepository,
        challenges: fakes.challengeRepository,
        invitations: fakes.invitationRepository,
        retention: fakes.retention,
        policy: new MarketConfigIdentityPolicy(markets),
        // Long after both are past their retention, with a purge that never ran in between.
        clock: new FixedClock(then.add({ hours: 24 * 60 })),
      });
      expect((await purge.execute(testCallContext(market, 'system'), {})).ok).toBe(true);
      expect(closed).toContainEqual(
        expect.objectContaining({ actingSessionId: session.id, reason: 'expired' }),
      );
      expect(await inUnit(() => acting.findById(market, session.id))).toBeNull();
      const { rowCount } = await sql.query(`SELECT 1 FROM identity.sessions WHERE id = $1`, [
        adminSession,
      ]);
      expect(rowCount).toBe(0);
    });

    it('keeps who, whose, why and until when from the application role, and half an hour at most', async () => {
      const { session } = await open();
      const url = new URL(applicationDatabaseUrl());
      url.pathname = new URL(testDatabaseUrl()).pathname;
      const app = new Client({ connectionString: url.toString() });
      await app.connect();
      try {
        for (const change of [
          `seller_id = '${randomUUID()}'`,
          `admin_account_id = owner_account_id`,
          `reason = 'other'`,
          `absolute_expires_at = absolute_expires_at + INTERVAL '1 minute'`,
        ]) {
          await expect(
            app.query(`UPDATE identity.acting_sessions SET ${change} WHERE id = $1`, [session.id]),
          ).rejects.toMatchObject({ code: '42501' });
        }
      } finally {
        await app.end();
      }
      await inUnit(() => acting.end(market, { id: session.id }, 'closed', NOW));
      await expect(open({ absoluteExpiresAt: NOW.add({ minutes: 31 }) })).rejects.toThrow();
    });
  });
});
