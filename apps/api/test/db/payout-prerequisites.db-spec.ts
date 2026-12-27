import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import {
  PAYOUT_PREREQUISITES,
  type PayoutPrerequisites,
} from '../../src/modules/commission-payouts/application/ports/payout-gateways';
import { SeedRoles } from '../../src/modules/identity/application/use-cases/seed-roles.use-case';
import {
  SELLER_OWNER_SECOND_FACTOR,
  type SellerOwnerSecondFactorReader,
} from '../../src/modules/identity/contracts/seller-owner-second-factor.contract';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaApprovedNumberCheckReader } from '../../src/modules/sellers/infrastructure/prisma-approved-number-check.reader';
import { StoredRegisterCheckError } from '../../src/modules/sellers/infrastructure/prisma-register-check.repository';
import {
  SELLER_BUSINESS_RECHECK,
  type SellerBusinessRecheckReader,
} from '../../src/modules/sellers/contracts/seller-business-recheck.contract';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { createTestApp } from '../support/test-app';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The two payout conditions identity and sellers answer (commission-payouts design 4.6, conditions 5
// and 6; accounting 1.7), on PostgreSQL through the real application, in both Market fixtures.

const APPROVED = Buffer.alloc(32, 1);
const DRAFT = Buffer.alloc(32, 2);

describe.each(TEST_MARKETS)('payout prerequisites in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const system = (where = market) => testCallContext(where, 'system', `db-prereq-${randomUUID()}`);
  const ids = new UuidV7IdGenerator({ now: () => Temporal.Now.instant() });
  const now = new Date().toISOString();
  let app: NestExpressApplication;
  let sql: Client;
  let db: Persistence;
  let owners: SellerOwnerSecondFactorReader;
  let businesses: SellerBusinessRecheckReader;

  beforeAll(async () => {
    ({ app } = await createTestApp({ env: { DATABASE_URL: testDatabaseUrl() } }));
    sql = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    db = createPersistence();
    owners = app.get(SELLER_OWNER_SECOND_FACTOR, { strict: false });
    businesses = app.get(SELLER_BUSINESS_RECHECK, { strict: false });
    for (const each of [market, other]) await app.get(SeedRoles).execute(system(each), {});
  });
  afterAll(async () => {
    await sql.end();
    await db.close();
    await app.close();
  });

  const insert = async (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    await sql.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  };
  const common = { market_id: code, tenant_id: market.tenantId };

  async function newSellerAccess(): Promise<Id<'Seller'>> {
    const seller_id = ids.next<'Seller'>();
    await insert('identity.seller_access', {
      ...{ seller_id, ...common, origin: 'self', state: 'approved', state_changed_at: now },
      ...{ reapply_count: 0, registered_at: now, version: 1, created_at: now },
    });
    return seller_id;
  }

  async function member(
    sellerId: Id<'Seller'>,
    options: {
      role?: 'seller-owner' | 'store-manager';
      factor?: 'active' | 'pending' | null;
      verified?: boolean;
      status?: 'active' | 'disabled';
      membership?: 'active' | 'removed';
    } = {},
  ): Promise<void> {
    const id = ids.next<'Account'>();
    const email = `owner.${id}@sellers.example`;
    const verified = options.verified === false ? null : now;
    await insert('identity.accounts', {
      ...{ id, ...common, population: 'seller', email, email_normalized: email },
      ...{ display_name: 'Owner', status: options.status ?? 'active' },
      ...{ email_verified_at: verified, signed_up_at: now, version: 1, created_at: now },
    });
    const { rows } = await sql.query<{ id: string }>(
      `SELECT id FROM identity.roles WHERE market_id = $1 AND scope = 'seller' AND seed_code = $2`,
      [code, options.role ?? 'seller-owner'],
    );
    await insert('identity.role_assignments', {
      ...{ id: ids.next(), ...common, account_id: id, role_id: rows[0]!.id },
      ...{ assigned_at: now, version: 1 },
    });
    const state = options.membership ?? 'active';
    await insert('identity.seller_memberships', {
      ...{ id: ids.next(), ...common, account_id: id, seller_id: sellerId, state },
      ...{ removed_at: state === 'removed' ? now : null, version: 1, created_at: now },
    });
    const factor = options.factor === undefined ? 'active' : options.factor;
    if (factor === null) return;
    await insert('identity.second_factors', {
      ...{ id: ids.next(), ...common, account_id: id, state: factor },
      ...{ secret_ciphertext: `v1.${'A'.repeat(60)}`, created_at: now, version: 1 },
      activated_at: factor === 'active' ? now : null,
    });
  }

  async function newSellerFile(
    index: Buffer | null,
    seller_id = ids.next<'Seller'>(),
  ): Promise<Id<'Seller'>> {
    const file = SellerFile.create({
      sellerId: seller_id,
      marketId: market.marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: Temporal.Instant.from(now),
    });
    const files = new PrismaSellerFileRepository(db.service);
    await db.unitOfWork.run(market, async () => ok(await files.addWithRoots(market, file)));
    if (index === null) return seller_id;
    const id = ids.next<'BusinessFileRevision'>();
    await insert('sellers.business_file_revisions', {
      ...{ id, ...common, seller_id, kind: 'onboarding', revision_no: 1, status: 'approved' },
      ...{ author_kind: 'seller', author_account_id: ids.next() },
      ...{ content_ciphertext: `v1.${'A'.repeat(77)}`, content_schema_version: 1 },
      ...{ content_hash: `hmac-sha256:${'2'.padStart(64, '0')}`, operating_timezone: 'UTC' },
      ...{
        service_area_code: 'open',
        register_outcome: 'not-performed',
        register_mismatches: [],
      },
      ...{ created_at: now, status_changed_at: now, decided_at: now, identifier_index: index },
    });
    await sql.query(
      `UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Shop'
          WHERE market_id = $1 AND seller_id = $2`,
      [code, seller_id, id],
    );
    return seller_id;
  }
  const checked = (sellerId: Id<'Seller'>, index: Buffer, outcome: string) =>
    insert('sellers.register_checks', {
      ...{ ...common, seller_id: sellerId, identifier_index: index, outcome, mismatches: [] },
      ...{ checked_at: now, checked_by_kind: 'job', compared_file_version: 1 },
      definite_negative_at: outcome === 'cancelled' ? now : null,
    });
  describe('the second factor of the owner', () => {
    const secured = async (sellerIds: Id<'Seller'>[], where = market) => {
      const answer = await owners.ownersSecured(system(where), sellerIds);
      if (!answer.ok) throw new Error(answer.error.code);
      return sellerIds.map((id) => answer.value.get(id));
    };

    it('says yes only for an active factor on an active, confirmed owner', async () => {
      const sellers = await Promise.all(Array.from({ length: 6 }, newSellerAccess));
      const [yes, none, pending, disabled, unverified, removed] = sellers;
      await member(yes!);
      await member(none!, { factor: null });
      await member(pending!, { factor: 'pending' });
      await member(disabled!, { status: 'disabled' });
      await member(unverified!, { verified: false });
      await member(removed!, { membership: 'removed' });
      expect(await secured(sellers)).toEqual([true, false, false, false, false, false]);
    });

    it('asks every owner, and never a member of staff', async () => {
      const [two, staff] = [await newSellerAccess(), await newSellerAccess()];
      await member(two);
      expect(await secured([two])).toEqual([true]);
      await member(two, { factor: null });
      await member(staff, { role: 'store-manager' });
      expect(await secured([two, staff])).toEqual([false, false]);
      await member(staff);
      await member(staff, { role: 'store-manager', factor: null });
      expect(await secured([staff])).toEqual([true]);
    });

    it('says no for an unknown seller and from another Market, and refuses a person', async () => {
      const seller = await newSellerAccess();
      await member(seller);
      expect(await secured([ids.next<'Seller'>()])).toEqual([false]);
      expect(await secured([seller], other)).toEqual([false]);
      const anonymous = testCallContext(market, 'anonymous', 'db-prereq');
      expect(await owners.ownersSecured(anonymous, [seller])).toMatchObject({ ok: false });
      expect(await businesses.businessRechecksOf(anonymous, [seller])).toMatchObject({ ok: false });
    });
  });

  describe('the business number', () => {
    const latest = async (sellerIds: Id<'Seller'>[], where = market) => {
      const reader = new PrismaApprovedNumberCheckReader(db.service);
      const read = await db.unitOfWork.run(
        where,
        async () => ok(await reader.latestChecks(where, sellerIds)),
        { readOnly: true },
      );
      if (!read.ok) throw new Error('unreachable');
      return sellerIds.map((id) => {
        const check = read.value.get(id);
        return check === undefined ? 'absent' : (check?.outcome ?? null);
      });
    };

    it('reads the answer about the approved number, never the one about another number', async () => {
      const [active, onlyOther, both, never, applicant] = [
        await newSellerFile(APPROVED),
        await newSellerFile(APPROVED),
        await newSellerFile(APPROVED),
        await newSellerFile(APPROVED),
        await newSellerFile(null),
      ];
      await checked(active, APPROVED, 'active');
      await checked(onlyOther, DRAFT, 'active');
      await checked(both, DRAFT, 'active');
      await checked(both, APPROVED, 'cancelled');
      await checked(applicant, DRAFT, 'active');
      const all = [active, onlyOther, both, never, applicant];
      expect(await latest(all)).toEqual(['active', null, 'cancelled', null, 'absent']);
      expect(await latest(all, other)).toEqual(all.map(() => 'absent'));

      // Through the contract: with or without a register, a number known as cancelled never passes.
      const answer = await businesses.businessRechecksOf(system(), all);
      if (!answer.ok) throw new Error(answer.error.code);
      const register = answer.value.get(active) !== 'no-register';
      const said = all.map((id) => answer.value.get(id));
      expect(said).toEqual(
        register
          ? ['done', 'not-done', 'not-done', 'not-done', 'not-done']
          : ['no-register', 'no-register', 'not-done', 'no-register', 'not-done'],
      );
      // The two fixtures cover both: AU has no register, ZZ has the fake one.
      expect(register).toBe(code !== 'AU');
    });

    it('answers for each seller named, also one it does not know', async () => {
      const unknown = ids.next<'Seller'>();
      const answer = await businesses.businessRechecksOf(system(), [unknown]);
      expect(answer).toEqual({ ok: true, value: new Map([[unknown, 'not-done']]) });
      const tooMany = Array.from({ length: 101 }, () => ids.next<'Seller'>());
      expect(await businesses.businessRechecksOf(system(), tooMany)).toMatchObject({ ok: false });
      expect(await owners.ownersSecured(system(), tooMany)).toMatchObject({ ok: false });
    });

    it('does not answer from a stored row that breaks the rules', async () => {
      // The CHECKs of the table refuse such a row, so the store is stood in for.
      const seller = ids.next<'Seller'>();
      const reader = new PrismaApprovedNumberCheckReader({
        tx: () => ({
          sellersSellerFile: {
            findMany: () =>
              Promise.resolve([
                { sellerId: seller, approvedRevision: { identifierIndex: APPROVED } },
              ]),
          },
          sellersRegisterCheck: {
            findMany: () =>
              Promise.resolve([
                {
                  sellerId: seller,
                  identifierIndex: APPROVED,
                  outcome: 'perhaps',
                  comparedFileVersion: 1,
                },
              ]),
          },
        }),
      } as never);
      await expect(reader.latestChecks(market, [seller])).rejects.toThrow(StoredRegisterCheckError);
    });
  });

  it('lets the payout run through only with both, as the module is wired', async () => {
    const wired = app.get<PayoutPrerequisites>(PAYOUT_PREREQUISITES, { strict: false });
    const seller = await newSellerAccess();
    await newSellerFile(APPROVED, seller);
    expect(await wired.check(system(), seller)).toBe('second-factor-required');
    await member(seller);
    await checked(seller, APPROVED, 'active');
    expect(await wired.check(system(), seller)).toBe('ok');
    await sql.query(
      `UPDATE sellers.register_checks SET outcome = 'cancelled', definite_negative_at = checked_at
        WHERE market_id = $1 AND seller_id = $2`,
      [code, seller],
    );
    expect(await wired.check(system(), seller)).toBe('business-id-recheck');
  });
});
