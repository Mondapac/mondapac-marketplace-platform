import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client, DatabaseError } from 'pg';
import { AgentAccessPopulationError } from '../../src/modules/identity/application/ports/agent-access.writer';
import { Invitation } from '../../src/modules/identity/domain/invitation';
import { PrismaAgentAccessReader } from '../../src/modules/identity/infrastructure/agent-access/prisma-agent-access.reader';
import { PrismaAgentAccessWriter } from '../../src/modules/identity/infrastructure/agent-access/prisma-agent-access.writer';
import { PrismaInvitationRepository } from '../../src/modules/identity/infrastructure/invitations/prisma-invitation.repository';
import { PrismaSessionRepository } from '../../src/modules/identity/infrastructure/sessions/prisma-session.repository';
import { TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The `agent` population in identity (ADR-0045 decisions 2, 3 and 5; docs/design/data/agents.md
// section 4; migrations 20261213130000 and 20261213130100), as the application role, for both
// Market fixtures: the population CHECKs, the agent invitation kind (no role, no seller), the
// agent_access table with its CHECKs, foreign key and privileges, and the reads that sign-in and
// every request make of it.

const CREATED = '2026-12-13T00:00:00Z';

describe('identity: the agent population (database)', () => {
  let sql: Client;
  let db: Persistence;

  beforeAll(async () => {
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    db = createPersistence();
  });

  afterAll(async () => {
    await sql.end();
    await db.close();
  });

  /** The constraint (or SQLSTATE) a statement violated, or null when it succeeded. */
  async function violated(statement: Promise<unknown>): Promise<string | null> {
    try {
      await statement;
      return null;
    } catch (error) {
      if (error instanceof DatabaseError) return error.constraint ?? error.code ?? 'unknown';
      throw error;
    }
  }

  async function insertAccount(
    market: string,
    population: string,
    displayName: string | null = 'Agent Name',
  ): Promise<string> {
    const id = randomUUID();
    await sql.query(
      `INSERT INTO identity.accounts (id, market_id, tenant_id, population, email,
         email_normalized, display_name, status, signed_up_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $4, $5, 'active', $6, 1, $6)`,
      [id, market, population, `${id}@example.com`, displayName, CREATED],
    );
    return id;
  }

  function insertAccess(market: string, accountId: string, state = 'active'): Promise<unknown> {
    return sql.query(
      `INSERT INTO identity.agent_access (account_id, market_id, tenant_id, state,
         state_changed_at, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, 1, $4)`,
      [accountId, market, state, CREATED],
    );
  }

  function insertInvitation(
    market: string,
    kind: string,
    roleId: string | null,
    sellerId: string | null = null,
    email = `${randomUUID()}@example.com`,
  ): Promise<unknown> {
    return sql.query(
      `INSERT INTO identity.invitations (id, market_id, tenant_id, kind, email, email_normalized,
         role_id, seller_id, state, version, created_at)
       VALUES ($1, $2, 'default', $3, $4, $4, $5, $6, 'pending', 1, $7)`,
      [randomUUID(), market, kind, email, roleId, sellerId, CREATED],
    );
  }

  function insertSession(
    market: string,
    accountId: string,
    population: string,
    token: Buffer,
  ): Promise<unknown> {
    return sql.query(
      `INSERT INTO identity.sessions (id, market_id, tenant_id, account_id, population, token_hash,
         transport, created_at, last_seen_at, idle_timeout_seconds, absolute_expires_at)
       VALUES ($1, $2, 'default', $3, $4, $5, 'cookie', now(), now(), 600, now() + interval '1 hour')`,
      [randomUUID(), market, accountId, population, createHash('sha256').update(token).digest()],
    );
  }

  it('validated every CHECK the first migration added NOT VALID', async () => {
    const { rows } = await sql.query<{ conname: string; convalidated: boolean }>(
      `SELECT conname, convalidated FROM pg_constraint
        WHERE connamespace = 'identity'::regnamespace
          AND conname = ANY($1::text[]) ORDER BY conname`,
      [
        [
          'accounts_population_check',
          'invitations_kind_check',
          'invitations_role_id_check',
          'invitations_seller_id_check',
          'sessions_population_check',
          'sign_in_records_population_check',
        ],
      ],
    );

    expect(rows).toEqual(
      [
        'accounts_population_check',
        'invitations_kind_check',
        'invitations_role_id_check',
        'invitations_seller_id_check',
        'sessions_population_check',
        'sign_in_records_population_check',
      ].map((conname) => ({ conname, convalidated: true })),
    );
  });

  describe.each(TEST_MARKETS)('in market %s', (market) => {
    describe('the population CHECKs', () => {
      it('accepts an agent account, and refuses one without a display name', async () => {
        expect(await violated(insertAccount(market, 'agent'))).toBeNull();
        expect(await violated(insertAccount(market, 'agent', null))).toBe(
          'accounts_display_name_required_check',
        );
      });

      it('still refuses a population outside the closed list', async () => {
        expect(await violated(insertAccount(market, 'marketer'))).toBe('accounts_population_check');
      });

      it('accepts an agent session with no seller, and an agent sign-in record', async () => {
        const accountId = await insertAccount(market, 'agent');

        expect(
          await violated(insertSession(market, accountId, 'agent', randomBytes(32))),
        ).toBeNull();
        expect(
          await violated(
            sql.query(
              `INSERT INTO identity.sign_in_records
                 (id, market_id, tenant_id, population, account_id, outcome, occurred_at, origin,
                  correlation_id)
               VALUES ($1, $2, 'default', 'agent', $3, 'signed-in', now(), '198.51.100.1',
                  'correlation-agent-1')`,
              [randomUUID(), market, accountId],
            ),
          ),
        ).toBeNull();
      });

      it('refuses a session or sign-in record of an unknown population', async () => {
        const accountId = await insertAccount(market, 'agent');

        expect(await violated(insertSession(market, accountId, 'marketer', randomBytes(32)))).toBe(
          'sessions_population_check',
        );
        expect(
          await violated(
            sql.query(
              `INSERT INTO identity.sign_in_records
                 (id, market_id, tenant_id, population, account_id, outcome, occurred_at, origin,
                  correlation_id)
               VALUES ($1, $2, 'default', 'marketer', $3, 'signed-in', now(), '198.51.100.1',
                  'correlation-agent-2')`,
              [randomUUID(), market, accountId],
            ),
          ),
        ).toBe('sign_in_records_population_check');
      });
    });

    describe('the agent invitation kind (ADR-0045 decision 3)', () => {
      it('accepts an agent invitation without a role and without a seller', async () => {
        expect(await violated(insertInvitation(market, 'agent', null))).toBeNull();
      });

      it('refuses an agent invitation with a role', async () => {
        expect(await violated(insertInvitation(market, 'agent', randomUUID()))).toBe(
          'invitations_role_id_check',
        );
      });

      it('refuses an agent invitation with a seller', async () => {
        expect(await violated(insertInvitation(market, 'agent', null, randomUUID()))).toBe(
          'invitations_seller_id_check',
        );
      });

      it('still requires a role on an admin invitation', async () => {
        expect(await violated(insertInvitation(market, 'admin', null))).toBe(
          'invitations_role_id_check',
        );
      });

      it('keeps one pending invitation per address and population: an admin and an agent one may coexist', async () => {
        const email = `${randomUUID()}@example.com`;

        expect(
          await violated(insertInvitation(market, 'admin', randomUUID(), null, email)),
        ).toBeNull();
        expect(await violated(insertInvitation(market, 'agent', null, null, email))).toBeNull();
        expect(await violated(insertInvitation(market, 'agent', null, null, email))).toBe(
          'invitations_market_id_email_agent_pending_key',
        );
        expect(await violated(insertInvitation(market, 'admin', randomUUID(), null, email))).toBe(
          'invitations_market_id_email_pending_platform_key',
        );
      });

      it('still refuses an unknown kind', async () => {
        expect(await violated(insertInvitation(market, 'marketer', null))).toBe(
          'invitations_kind_check',
        );
      });
    });

    describe('identity.agent_access', () => {
      it('accepts an active row for an agent account, and refuses a state outside the list', async () => {
        const accountId = await insertAccount(market, 'agent');

        expect(await violated(insertAccess(market, accountId))).toBeNull();
        const other = await insertAccount(market, 'agent');
        expect(await violated(insertAccess(market, other, 'deleted'))).toBe(
          'agent_access_state_check',
        );
      });

      it('refuses a row for an account of another Market or no account (composite foreign key)', async () => {
        const accountId = await insertAccount(market, 'agent');
        const otherMarket = TEST_MARKETS.find((code) => code !== market)!;

        expect(await violated(insertAccess(otherMarket, accountId))).toBe(
          'agent_access_market_id_account_id_fkey',
        );
        expect(await violated(insertAccess(market, randomUUID()))).toBe(
          'agent_access_market_id_account_id_fkey',
        );
      });

      it('lets the application update the state but never delete a row or move it to another Market', async () => {
        const accountId = await insertAccount(market, 'agent');
        await insertAccess(market, accountId);

        expect(
          await violated(
            sql.query(
              `UPDATE identity.agent_access SET state = 'suspended', state_changed_at = now(),
                 version = version + 1 WHERE market_id = $1 AND account_id = $2`,
              [market, accountId],
            ),
          ),
        ).toBeNull();
        // 42501: insufficient_privilege.
        expect(
          await violated(
            sql.query('DELETE FROM identity.agent_access WHERE account_id = $1', [accountId]),
          ),
        ).toBe('42501');
        expect(
          await violated(
            sql.query(`UPDATE identity.agent_access SET market_id = 'QQ' WHERE account_id = $1`, [
              accountId,
            ]),
          ),
        ).toBe('42501');
      });

      it('is read by the agent access reader and with the session for authentication', async () => {
        const context = marketOf(market);
        const accountId = await insertAccount(market, 'agent');
        await insertAccess(market, accountId, 'suspended');
        const token = randomBytes(32);
        await insertSession(market, accountId, 'agent', token);
        const customerId = await insertAccount(market, 'customer', null);
        const customerToken = randomBytes(32);
        await insertSession(market, customerId, 'customer', customerToken);
        const reader = new PrismaAgentAccessReader(db.service);
        const sessions = new PrismaSessionRepository(db.service);

        const read = await db.unitOfWork.run(
          context,
          async () =>
            ok({
              agent: await reader.stateOf(context, accountId as Id<'Account'>),
              customer: await reader.stateOf(context, customerId as Id<'Account'>),
              agentSession: await sessions.findForAuthentication(
                context,
                createHash('sha256').update(token).digest(),
              ),
              customerSession: await sessions.findForAuthentication(
                context,
                createHash('sha256').update(customerToken).digest(),
              ),
            }),
          { readOnly: true },
        );

        expect(read.ok).toBe(true);
        if (!read.ok) return;
        expect(read.value.agent).toBe('suspended');
        expect(read.value.customer).toBeNull();
        expect(read.value.agentSession).toMatchObject({
          session: { population: 'agent', sellerId: null },
          agentAccessState: 'suspended',
          sellerAccessState: null,
        });
        expect(read.value.customerSession).toMatchObject({ agentAccessState: null });
      });

      it('is written by the agent access writer for an active agent account only (agents phase 2 B1)', async () => {
        const context = marketOf(market);
        const writer = new PrismaAgentAccessWriter(db.service);
        const now = Temporal.Instant.from(CREATED);
        const agentId = await insertAccount(market, 'agent');
        const adminId = await insertAccount(market, 'admin');
        const customerId = await insertAccount(market, 'customer', null);
        const disabledId = await insertAccount(market, 'agent');
        await sql.query(`UPDATE identity.accounts SET status = 'disabled' WHERE id = $1`, [
          disabledId,
        ]);

        const granted = await db.unitOfWork.run(context, async () => {
          await writer.grant(context, agentId as Id<'Account'>, now);
          return ok(undefined);
        });
        expect(granted.ok).toBe(true);
        for (const other of [adminId, customerId, disabledId, randomUUID()]) {
          await expect(
            db.unitOfWork.run(context, async () => {
              await writer.grant(context, other as Id<'Account'>, now);
              return ok(undefined);
            }),
          ).rejects.toBeInstanceOf(AgentAccessPopulationError);
        }

        const { rows } = await sql.query<{ account_id: string; state: string; version: number }>(
          `SELECT account_id, state, version FROM identity.agent_access
            WHERE account_id = ANY($1::uuid[]) ORDER BY account_id`,
          [[agentId, adminId, customerId, disabledId]],
        );
        expect(rows).toEqual([{ account_id: agentId, state: 'active', version: 1 }]);
      });
    });

    describe('the invitation repository and agent invitations (agents phase 2 B1)', () => {
      it('stores and restores an agent invitation, read only through the agent reads', async () => {
        const context = marketOf(market);
        const repository = new PrismaInvitationRepository(db.service);
        const now = Temporal.Instant.from(CREATED);
        const address = `${randomUUID()}@example.com`;
        const invitation = Invitation.issue({
          id: randomUUID() as Id<'Invitation'>,
          marketId: context.marketId,
          kind: 'agent',
          email: { typed: address, normalized: address },
          roleId: null,
          sellerId: null,
          invitedByAccountId: null,
          now,
        });
        const hash = randomBytes(32);
        // An admin invitation for the same address: its own pending key (agents A1).
        await insertInvitation(market, 'admin', randomUUID(), null, address);

        const read = await db.unitOfWork.run(context, async () => {
          await repository.add(context, invitation);
          const stored = await repository.findAgentInvitation(context, invitation.state.id);
          stored!.dispatch(hash, now, 60);
          await repository.save(context, stored!);
          return ok({
            byId: await repository.findAgentInvitation(context, invitation.state.id),
            byHash: await repository.findAgentInvitationByTokenHash(context, hash),
            pending: await repository.findPendingAgentInvitationFor(context, address),
            otherById: await repository.findById(context, invitation.state.id),
            otherByHash: await repository.findByTokenHash(context, hash),
            platformPending: await repository.findPendingFor(context, null, address),
          });
        });

        expect(read.ok).toBe(true);
        if (!read.ok) return;
        expect(read.value.byId?.state).toMatchObject({
          kind: 'agent',
          roleId: null,
          sellerId: null,
          version: 2,
        });
        expect(read.value.byHash?.state.id).toBe(invitation.state.id);
        expect(read.value.pending?.state.id).toBe(invitation.state.id);
        // The paths of the other kinds never see it: the platform's pending read is the admin one.
        expect(read.value.otherById).toBeNull();
        expect(read.value.otherByHash).toBeNull();
        expect(read.value.platformPending?.state.kind).toBe('admin');
      });
    });
  });
});
