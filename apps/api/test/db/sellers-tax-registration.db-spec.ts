import { randomUUID } from 'node:crypto';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { TaxEvidenceFile } from '../../src/modules/sellers/application/ports/tax-evidence';
import type {
  SealedTaxReason,
  TaxRegistrationChange,
  TaxRegistrationDraft,
} from '../../src/modules/sellers/application/ports/tax-registration.store';
import { identifierIndexKeyOf } from '../../src/modules/sellers/domain/business-identifier';
import { SellerFile } from '../../src/modules/sellers/domain/seller-file';
import type { TaxReport } from '../../src/modules/sellers/domain/tax-report';
import type { TaxAmendment } from '../../src/modules/sellers/domain/tax-registration';
import {
  newStanding,
  standingAfterCheck,
  standingAfterConfirmation,
} from '../../src/modules/sellers/domain/tax-registration-standing';
import { PrismaBuyingGateReader } from '../../src/modules/sellers/infrastructure/prisma-buying-gate.reader';
import { PrismaBuyingGateStateRepository } from '../../src/modules/sellers/infrastructure/prisma-buying-gate-states.repository';
import { PrismaAdminFlagRepository } from '../../src/modules/sellers/infrastructure/prisma-admin-flag.repository';
import { PrismaRegisterCheckRepository } from '../../src/modules/sellers/infrastructure/prisma-register-check.repository';
import { PrismaSellerFileRepository } from '../../src/modules/sellers/infrastructure/prisma-seller-file.repository';
import { PrismaTaxCheckReader } from '../../src/modules/sellers/infrastructure/prisma-tax-check.reader';
import { PrismaTaxEvidenceRepository } from '../../src/modules/sellers/infrastructure/prisma-tax-evidence.repository';
import { PrismaTaxProfileRepository } from '../../src/modules/sellers/infrastructure/prisma-tax-profile.repository';
import { PrismaTaxRegistrationStore } from '../../src/modules/sellers/infrastructure/prisma-tax-registration.store';
import { taxEvidenceObjectKey } from '../../src/modules/sellers/infrastructure/subject-key-tax-evidence';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The tables of tax section PR 0.5 on PostgreSQL, as the application role, in both Market fixtures:
// corrected periods, the register's answers, standings, drafts, changes and evidence files, with
// what the database itself refuses (ADR-0073 decision 10.5).

const NOW = Temporal.Instant.from('2026-12-25T05:00:00Z');
const ADMIN = '01928a3c-0000-7000-8000-0000000000a1' as Id<'Account'>;
const INDEX = identifierIndexKeyOf(new Uint8Array(32).fill(9));
const REASON = `v1.${'A'.repeat(60)}` as SealedTaxReason;
const day = (text: string) => Temporal.PlainDate.from(text);

describe.each(TEST_MARKETS)('sellers tax registration changes in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
  const ids = new UuidV7IdGenerator(new FixedClock(NOW));
  let db: Persistence;
  let sql: Client;
  let owner: Client;
  let files: PrismaSellerFileRepository;
  let profiles: PrismaTaxProfileRepository;
  let store: PrismaTaxRegistrationStore;
  let evidence: PrismaTaxEvidenceRepository;
  let checks: PrismaRegisterCheckRepository;

  beforeAll(async () => {
    db = createPersistence();
    files = new PrismaSellerFileRepository(db.service);
    profiles = new PrismaTaxProfileRepository(db.service);
    store = new PrismaTaxRegistrationStore(db.service);
    evidence = new PrismaTaxEvidenceRepository(db.service);
    checks = new PrismaRegisterCheckRepository(db.service);
    sql = new Client({ connectionString: testDatabaseUrl() });
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await sql.connect();
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await db.close();
  });

  const inUnit = async <T>(work: () => Promise<T>, where = market): Promise<T> => {
    const result = await db.unitOfWork.run(where, async () => ok(await work()));
    if (!result.ok) throw new Error('unreachable');
    return result.value;
  };

  async function newSeller(): Promise<Id<'Seller'>> {
    const sellerId = ids.next<'Seller'>();
    await inUnit(() =>
      files.addWithRoots(
        market,
        SellerFile.create({
          sellerId,
          marketId: market.marketId,
          origin: 'self',
          approvalRequiredAtRegistration: true,
          now: NOW,
        }),
      ),
    );
    return sellerId;
  }

  /** One amendment, loaded and saved in a unit of its own; the period it wrote. */
  const amend = (sellerId: Id<'Seller'>, input: Partial<TaxAmendment>) =>
    inUnit(async () => {
      const profile = (await profiles.findBySellerId(market, sellerId))!;
      const amended = profile.amend({
        kind: 'change',
        periodId: ids.next<'TaxRegistrationPeriod'>(),
        targetPeriodId: null,
        registeredForIndirectTax: true,
        effectiveFromLocal: null,
        zone,
        accountId: ADMIN,
        now: NOW,
        ...input,
      });
      if (!amended.ok) throw new Error(amended.error.code);
      expect(await profiles.save(market, profile)).toBe(true);
      return amended.value.id;
    });

  const draftOf = (sellerId: Id<'Seller'>, patch: Partial<TaxRegistrationDraft> = {}) => ({
    id: ids.next<'TaxRegistrationChange'>(),
    sellerId,
    kind: 'correct' as const,
    targetPeriodId: ids.next<'TaxRegistrationPeriod'>(),
    registered: true,
    effectiveFromLocal: day('2026-05-01'),
    zone,
    profileVersion: 3,
    identifierIndex: INDEX,
    standingVersion: 2,
    registerCheckedAt: NOW,
    ordersAffected: 4,
    reason: REASON,
    evidenceIds: [ids.next<'TaxEvidenceFile'>()],
    accountId: ADMIN,
    createdAt: NOW,
    ...patch,
  });
  const changeOf = (
    sellerId: Id<'Seller'>,
    periodId: Id<'TaxRegistrationPeriod'>,
    patch: Partial<TaxRegistrationChange> = {},
  ): TaxRegistrationChange => ({
    id: ids.next<'TaxRegistrationChange'>(),
    sellerId,
    kind: 'change',
    periodId,
    replacedPeriodId: null,
    registered: true,
    ordersAffected: 0,
    reason: REASON,
    accountId: ADMIN,
    createdAt: NOW,
    ...patch,
  });
  const fileOf = (sellerId: Id<'Seller'>, uploadedAt = NOW): TaxEvidenceFile => {
    const id = ids.next<'TaxEvidenceFile'>();
    return {
      id,
      sellerId,
      changeId: null,
      objectKey: taxEvidenceObjectKey(sellerId, id),
      dataKeyEnvelope: `v1.${'A'.repeat(60)}`,
      storedSha256: new Uint8Array(32).fill(3),
      mediaType: 'application/pdf',
      byteSize: 1234,
      uploadedBy: ADMIN,
      uploadedAt,
      purgedAt: null,
    };
  };

  it('keeps one open report of a seller, ends it once and never deletes it', async () => {
    const sellerId = await newSeller();
    const reportOf = (patch: Partial<TaxReport> = {}): TaxReport => ({
      id: ids.next<'TaxReport'>(),
      sellerId,
      registered: true,
      effectiveFromLocal: day('2026-05-01'),
      zone,
      accountId: ADMIN,
      createdAt: NOW,
      status: 'open',
      refusal: null,
      closedAt: null,
      version: 1,
      ...patch,
    });
    const first = reportOf();
    await inUnit(() => store.addReport(market, first));
    const latest = () => inUnit(() => store.latestReport(market, sellerId));
    expect(await latest()).toEqual(first);
    await expect(inUnit(() => store.addReport(market, reportOf()))).rejects.toThrow();

    const close = (report: TaxReport, where = market) =>
      inUnit(
        () =>
          store.closeReport(where, report, { status: 'turned-down', refusal: 'no-document' }, NOW),
        where,
      );
    expect(await close({ ...first, version: 2 })).toBe(false);
    expect(await close(first, other)).toBe(false);
    expect(await close(first)).toBe(true);
    expect(await close(first)).toBe(false);
    expect(await latest()).toMatchObject({
      status: 'turned-down',
      refusal: 'no-document',
      version: 2,
    });

    const second = reportOf({
      registered: false,
      effectiveFromLocal: null,
      createdAt: NOW.add({ minutes: 1 }),
    });
    await inUnit(() => store.addReport(market, second));
    expect((await latest())?.id).toBe(second.id);
    const matched = () => inUnit(() => store.latestMatchedReport(market, sellerId));
    expect(await matched()).toBeNull();
    expect(await inUnit(() => store.reportsSince(market, sellerId, NOW))).toBe(1);

    // A match stays findable below a newer report, and an open one is the latest even when a slow clock
    // dates it earlier.
    const agreed = { status: 'matched', refusal: null } as const;
    await inUnit(() => store.closeReport(market, second, agreed, NOW.add({ minutes: 2 })));
    const third = reportOf({ createdAt: NOW.subtract({ minutes: 1 }) });
    await inUnit(() => store.addReport(market, third));
    expect((await latest())?.id).toBe(third.id);
    expect((await matched())?.id).toBe(second.id);

    await expect(
      sql.query('DELETE FROM sellers.tax_reports WHERE id = $1', [first.id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      sql.query('UPDATE sellers.tax_reports SET registered = false WHERE id = $1', [first.id]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      owner.query('UPDATE sellers.tax_reports SET refusal = NULL WHERE id = $1', [first.id]),
    ).rejects.toMatchObject({ constraint: 'tax_reports_refusal_check' });
  });

  it('keeps a corrected period, marked, where the new one overlaps it', async () => {
    const sellerId = await newSeller();
    const first = await amend(sellerId, {
      kind: 'first',
      registeredForIndirectTax: false,
      effectiveFromLocal: day('2026-01-12'),
    });
    const wrong = await amend(sellerId, { effectiveFromLocal: day('2026-07-01') });
    const right = await amend(sellerId, {
      kind: 'correct',
      targetPeriodId: wrong,
      effectiveFromLocal: day('2026-05-01'),
    });

    const profile = (await inUnit(() => profiles.findBySellerId(market, sellerId)))!;
    expect(profile.version).toBe(4);
    expect(profile.periods.map(({ id }) => id)).toEqual([first, right]);
    expect(profile.periods[0]!.validTo?.equals(profile.periods[1]!.validFrom)).toBe(true);
    const replaced = await inUnit(() => store.replacedPeriods(market, sellerId, 10));
    expect(replaced).toMatchObject([{ id: wrong, replacedBy: right }]);
    expect(replaced[0]!.replacedAt.equals(NOW)).toBe(true);

    // For every role: a replaced period stays as it is, and a started one is never deleted.
    const refused = { code: '23001' };
    const touch = (client: Client, text: string, id: string) => client.query(text, [code, id]);
    const table = 'sellers.tax_registration_periods';
    await expect(
      touch(owner, `UPDATE ${table} SET valid_to = now() WHERE market_id = $1 AND id = $2`, wrong),
    ).rejects.toMatchObject(refused);
    for (const id of [wrong, right]) {
      await expect(
        touch(sql, `DELETE FROM ${table} WHERE market_id = $1 AND id = $2`, id),
      ).rejects.toMatchObject(refused);
    }
    // The application may not rewrite an answer at all.
    await expect(
      touch(
        sql,
        `UPDATE ${table} SET registered_for_indirect_tax = false WHERE market_id = $1 AND id = $2`,
        right,
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      touch(
        sql,
        `UPDATE ${table} SET replaced_at = now(), replaced_by_period_id = id
          WHERE market_id = $1 AND id = $2`,
        right,
      ),
    ).rejects.toMatchObject({ constraint: 'tax_registration_periods_replaced_check' });
  });

  it('keeps the register`s own answer and start date, and logs every question', async () => {
    const sellerId = await newSeller();
    const tax = { registered: true, registeredFrom: day('2020-07-01') };
    await inUnit(async () => {
      await checks.record(market, sellerId, INDEX, {
        outcome: 'active',
        mismatches: ['indirect-tax-registration'],
        checkedAt: NOW,
        checkedBy: { kind: 'reviewer', accountId: ADMIN },
        comparedFileVersion: 1,
        tax,
      });
      for (const [minutes, outcome, answer] of [
        [0, 'active', tax],
        [5, 'unavailable', { registered: null, registeredFrom: null }],
      ] as const) {
        await checks.log(market, sellerId, {
          index: INDEX,
          outcome,
          tax: answer,
          checkedAt: NOW.add({ minutes }),
          checkedBy: { kind: 'reviewer', accountId: ADMIN },
        });
      }
    });
    const stored = await inUnit(() => checks.find(market, sellerId, INDEX));
    expect(stored?.tax.registeredFrom?.toString()).toBe('2020-07-01');
    const log = await inUnit(() => checks.latestLog(market, sellerId, INDEX, 10));
    expect(log.map(({ outcome, tax: said }) => [outcome, said.registered])).toEqual([
      ['unavailable', null],
      ['active', true],
    ]);
    const another = identifierIndexKeyOf(new Uint8Array(32).fill(8));
    expect(await inUnit(() => checks.latestLog(market, sellerId, another, 10))).toEqual([]);
    for (const text of [
      `UPDATE sellers.register_check_log SET outcome = 'cancelled' WHERE seller_id = '${sellerId}'`,
      'TRUNCATE sellers.register_check_log',
      'TRUNCATE sellers.tax_evidence_files',
    ]) {
      await expect(owner.query(text)).rejects.toMatchObject({ code: '23001' });
    }
    // The application deletes an entry only of a purged file: the trigger refuses this one (10.2).
    await expect(
      sql.query('DELETE FROM sellers.register_check_log WHERE seller_id = $1', [sellerId]),
    ).rejects.toMatchObject({ code: '23001' });
    // A date only beside a yes.
    await expect(
      sql.query(
        `UPDATE sellers.register_checks SET register_registered = false WHERE seller_id = $1`,
        [sellerId],
      ),
    ).rejects.toMatchObject({ constraint: 'register_checks_register_registered_check' });

    // A node older than the columns replaces the check without them: its answer is unknown.
    await sql.query(
      `UPDATE sellers.register_checks SET outcome = 'cancelled', mismatches = '{}',
              definite_negative_at = $2, checked_at = $2 WHERE seller_id = $1`,
      [sellerId, NOW.add({ minutes: 9 }).toString()],
    );
    const replaced = await inUnit(() => checks.find(market, sellerId, INDEX));
    expect(replaced).toMatchObject({ outcome: 'cancelled', tax: { registered: null } });
  });

  it('writes a standing over the version before it only', async () => {
    const sellerId = await newSeller();
    const periodId = ids.next<'TaxRegistrationPeriod'>();
    const first = standingAfterCheck(
      newStanding(periodId, INDEX),
      { register: true, registered: false },
      NOW,
      14,
    );
    expect(await inUnit(() => store.standing(market, sellerId, periodId))).toBeNull();
    expect(await inUnit(() => store.saveStanding(market, sellerId, first))).toBe(true);
    expect(await inUnit(() => store.saveStanding(market, sellerId, first))).toBe(false);
    const read = (await inUnit(() => store.standing(market, sellerId, periodId)))!;
    expect(read.difference?.deadline.equals(NOW.add({ hours: 24 * 14 }))).toBe(true);
    expect([...read.identifierIndex]).toEqual([...INDEX]);

    const confirmed = standingAfterConfirmation(read, true, NOW);
    expect(await inUnit(() => store.saveStanding(market, sellerId, confirmed))).toBe(true);
    expect(await inUnit(() => store.saveStanding(market, sellerId, confirmed))).toBe(false);
    expect(await inUnit(() => store.standing(market, sellerId, periodId))).toMatchObject({
      settled: { by: 'admin' },
      confirmedAgainst: true,
      difference: null,
      version: 2,
    });
    expect(await inUnit(() => store.standing(other, sellerId, periodId), other)).toBeNull();
  });

  it('gives a draft to its own admin and seller, once, and sweeps the old ones', async () => {
    const sellerId = await newSeller();
    const draft = draftOf(sellerId);
    await inUnit(() => store.addDraft(market, draft));
    const read = (seller: Id<'Seller'>, account: Id<'Account'>) =>
      inUnit(() => store.draft(market, seller, draft.id, account));
    expect(await read(sellerId, ADMIN)).toMatchObject({
      kind: 'correct',
      targetPeriodId: draft.targetPeriodId,
      ordersAffected: 4,
      evidenceIds: draft.evidenceIds,
      reason: REASON,
      standingVersion: 2,
      registerCheckedAt: NOW,
    });
    expect((await read(sellerId, ADMIN))?.effectiveFromLocal?.toString()).toBe('2026-05-01');
    expect(await read(sellerId, ids.next<'Account'>())).toBeNull();
    expect(await read(await newSeller(), ADMIN)).toBeNull();
    expect(await inUnit(() => store.deleteDraft(market, draft.id))).toBe(true);
    expect(await inUnit(() => store.deleteDraft(market, draft.id))).toBe(false);

    const old = draftOf(sellerId, { createdAt: NOW.subtract({ hours: 24 * 9000 }) });
    await inUnit(() => store.addDraft(market, old));
    const before = NOW.subtract({ hours: 24 * 8999 });
    expect(await inUnit(() => store.purgeDrafts(market, before))).toBe(1);

    for (const wrong of [
      draftOf(sellerId, { evidenceIds: [] }),
      draftOf(sellerId, { targetPeriodId: null }),
      draftOf(sellerId, { kind: 'confirm' }),
      draftOf(sellerId, { ordersAffected: -1 }),
      draftOf(sellerId, { reason: 'in clear' as SealedTaxReason }),
    ]) {
      await expect(inUnit(() => store.addDraft(market, wrong))).rejects.toThrow();
    }
  });

  it('never rewrites a change, and keeps its files with it', async () => {
    const sellerId = await newSeller();
    const periodId = await amend(sellerId, { kind: 'first' });
    const change = changeOf(sellerId, periodId, { kind: 'first' });
    const [mine, theirs, loose] = [fileOf(sellerId), fileOf(sellerId), fileOf(sellerId)];
    await inUnit(async () => {
      for (const file of [mine, { ...theirs, uploadedBy: ids.next<'Account'>() }, loose]) {
        await evidence.add(market, file);
      }
      await store.addChange(market, change);
    });
    const attach = (id: Id<'TaxEvidenceFile'>) =>
      inUnit(() => evidence.attach(market, sellerId, [id], ADMIN, change.id));
    expect(await attach(mine.id)).toBe(1);
    expect(await attach(mine.id)).toBe(0);
    expect(await attach(theirs.id)).toBe(0);
    expect(await inUnit(() => store.changes(market, sellerId, 10))).toEqual([change]);
    const attached = await inUnit(() => evidence.ofChanges(market, sellerId, [change.id]));
    expect(attached.map(({ id }) => id)).toEqual([mine.id]);
    expect(await inUnit(() => evidence.find(other, sellerId, [mine.id]), other)).toEqual([]);

    expect(await inUnit(() => evidence.removeUnused(market, mine.id))).toBe(false);
    expect(await inUnit(() => evidence.removeUnused(market, loose.id))).toBe(true);
    for (const [text, id] of [
      ['UPDATE sellers.tax_registration_changes SET registered = false WHERE id = $1', change.id],
      ['DELETE FROM sellers.tax_registration_changes WHERE id = $1', change.id],
      ['DELETE FROM sellers.tax_evidence_files WHERE id = $1', mine.id],
      ['UPDATE sellers.tax_evidence_files SET change_id = NULL WHERE id = $1', mine.id],
    ] as const) {
      await expect(owner.query(text, [id])).rejects.toMatchObject({ code: '23001' });
    }
    await expect(
      inUnit(() => evidence.add(market, { ...fileOf(sellerId), objectKey: `x/${randomUUID()}` })),
    ).rejects.toThrow();
  });

  it('finds files no change took, and files whose period ended long enough ago', async () => {
    const sellerId = await newSeller();
    const longAgo = NOW.subtract({ hours: 24 * 4000 });
    const wrong = await amend(sellerId, {
      kind: 'first',
      registeredForIndirectTax: false,
      now: longAgo,
    });
    const right = await amend(sellerId, {
      kind: 'correct',
      targetPeriodId: wrong,
      now: longAgo.add({ hours: 1 }),
    });
    const [ofWrong, ofRight, ofNone, unused] = Array.from({ length: 4 }, () =>
      fileOf(sellerId, longAgo),
    ) as [TaxEvidenceFile, TaxEvidenceFile, TaxEvidenceFile, TaxEvidenceFile];
    await inUnit(async () => {
      await evidence.add(market, unused);
      for (const [file, periodId] of [
        [ofWrong, wrong],
        [ofRight, right],
        // A confirmed application that never became a seller has no period.
        [ofNone, ids.next<'TaxRegistrationPeriod'>()],
      ] as const) {
        const change = changeOf(sellerId, periodId, { createdAt: longAgo.add({ hours: 1 }) });
        await evidence.add(market, file);
        await store.addChange(market, change);
        await evidence.attach(market, sellerId, [file.id], ADMIN, change.id);
      }
    });
    const own = (rows: readonly TaxEvidenceFile[]) =>
      rows.filter((row) => row.sellerId === sellerId).map(({ id }) => id);
    const before = longAgo.add({ hours: 24 });
    expect(own(await inUnit(() => evidence.unusedBefore(market, before, 100)))).toEqual([
      unused.id,
    ]);
    const ended = () => inUnit(() => evidence.endedBefore(market, before, 100));
    // The period in force keeps its file, however old it is.
    expect(own(await ended()).sort()).toEqual([ofWrong.id, ofNone.id].sort());
    await inUnit(() => evidence.markPurged(market, ofWrong.id, NOW));
    expect(own(await ended())).toEqual([ofNone.id]);
  });

  it('clears the flag of a seller whose answer was missing', async () => {
    const sellerId = await newSeller();
    const flags = new PrismaAdminFlagRepository(db.service);
    const flag = { sellerId, code: 'tax-registration-missing' } as const;
    await inUnit(() => flags.raise(market, { ...flag, id: ids.next(), now: NOW }));
    await inUnit(() => flags.clear(market, { ...flag, accountId: ADMIN, now: NOW }));
    const { rows } = await sql.query(
      'SELECT cleared_by_account_id FROM sellers.admin_flags WHERE seller_id = $1',
      [sellerId],
    );
    expect(rows).toEqual([{ cleared_by_account_id: ADMIN }]);
  });

  /** A seller whose approved business details hold the number behind `index`. */
  const approved = async (index: Uint8Array = INDEX) => {
    const sellerId = await newSeller();
    const revisionId = ids.next<'BusinessFileRevision'>();
    await owner.query(
      `INSERT INTO sellers.business_file_revisions
        (id, market_id, tenant_id, seller_id, kind, revision_no, status, author_kind, author_account_id,
         content_ciphertext, content_schema_version, content_hash, operating_timezone, service_area_code,
         register_outcome, register_mismatches, created_at, status_changed_at, decided_at, identifier_index)
       VALUES ($1, $2, $3, $4, 'onboarding', 1, 'approved', 'seller', $5, $6, 1, $7, $8, 'open',
               'not-performed', '{}', $9, $9, $9, $10)`,
      [
        ...[revisionId, code, market.tenantId, sellerId, ADMIN, `v1.${'A'.repeat(77)}`],
        ...[`hmac-sha256:${'2'.padStart(64, '0')}`, zone, NOW.toString(), Buffer.from(index)],
      ],
    );
    await owner.query(
      `UPDATE sellers.seller_files SET approved_revision_id = $3, public_store_name = 'Shop'
        WHERE market_id = $1 AND seller_id = $2`,
      [code, sellerId, revisionId],
    );
    return sellerId;
  };
  const period = (sellerId: Id<'Seller'>) =>
    amend(sellerId, { kind: 'first', effectiveFromLocal: day('2026-01-12') });
  const standing = async (sellerId: Id<'Seller'>, says: boolean, index = INDEX) => {
    const check = { register: says, registered: true };
    const next = standingAfterCheck(newStanding(await period(sellerId), index), check, NOW, 14);
    expect(await inUnit(() => store.saveStanding(market, sellerId, next))).toBe(true);
  };

  it('counts approved sellers by where the answer in force stands for their number', async () => {
    const readiness = (unregisteredMaySell = false) =>
      inUnit(() => store.readiness(market, NOW, unregisteredMaySell));
    const before = await readiness();
    // Not approved: never counted.
    await newSeller();
    expect(await readiness()).toEqual(before);
    const silent = await approved(); // no answer at all
    const unchecked = await approved(); // an answer nobody checked
    await period(unchecked);
    const agrees = await approved();
    await standing(agrees, true);
    const differing = await approved();
    await standing(differing, false);
    // Settled for another number than the seller has now: not settled.
    const renumbered = await approved();
    await standing(renumbered, true, identifierIndexKeyOf(new Uint8Array(32).fill(77)));
    expect(await readiness()).toEqual({
      approved: before.approved + 5,
      differs: before.differs + 1,
      notChecked: before.notChecked + 3,
      // Everybody but the seller whose answer agrees. The difference has no settled answer behind it.
      closedWhen: { warn: before.closedWhen.warn + 4, close: before.closedWhen.close + 4 },
    });

    // The gate reads the same facts, one row per seller with a period in force.
    const applicant = await newSeller();
    const all = [silent, unchecked, agrees, differing, renumbered, applicant];
    const gate = new PrismaBuyingGateReader(db.service);
    const facts = await inUnit(() => gate.factsAt(market, all, NOW));
    expect([...facts.keys()].sort()).toEqual([unchecked, agrees, differing, renumbered].sort());
    const settled = (sellerId: Id<'Seller'>) => facts.get(sellerId)?.standing?.settled ?? null;
    expect(settled(agrees)).toMatchObject({ by: 'register' });
    expect([unchecked, differing, renumbered].map(settled)).toEqual([null, null, null]);
    expect(facts.get(differing)?.standing?.difference).not.toBeNull();
    // Before the period started nobody had answered yet.
    const early = Temporal.Instant.from('2026-01-01T00:00:00Z');
    expect((await inUnit(() => gate.factsAt(market, all, early))).size).toBe(0);
    // Another Market's context sees none of them.
    const elsewhere = await db.unitOfWork.run(other, async () =>
      ok(await gate.factsAt(other, all, NOW)),
    );
    expect(elsewhere).toMatchObject({ ok: true, value: new Map() });

    // The sweep walks the approved sellers in id order, a page at a time.
    const states = new PrismaBuyingGateStateRepository(db.service);
    const walked: Id<'Seller'>[] = [];
    for (;;) {
      const page = await inUnit(() => states.approvedAfter(market, walked.at(-1) ?? null, 2));
      walked.push(...page);
      if (page.length < 2) break;
    }
    expect(walked).toHaveLength(before.approved + 5);
    expect(walked).toEqual(expect.arrayContaining(all.slice(0, 5)));
    expect(walked).not.toContain(applicant);
  });

  describe('the open tax checks and the monthly check', () => {
    const OTHER_NUMBER = identifierIndexKeyOf(new Uint8Array(32).fill(55));
    const answer = (
      sellerId: Id<'Seller'>,
      outcome: 'active' | 'cancelled' | 'unavailable',
      hoursAgo: number,
      { index = INDEX, kind = 'job' }: { index?: typeof INDEX; kind?: 'job' | 'reviewer' } = {},
    ) =>
      inUnit(async () => {
        const checkedAt = NOW.subtract({ hours: hoursAgo });
        const checkedBy = kind === 'job' ? { kind, accountId: null } : { kind, accountId: ADMIN };
        const tax = { registered: outcome === 'active' ? true : null, registeredFrom: null };
        const said = { outcome, mismatches: [], checkedAt, checkedBy, tax };
        await checks.record(market, sellerId, index, { ...said, comparedFileVersion: 1 });
        await checks.log(market, sellerId, { index, outcome, tax, checkedAt, checkedBy });
      });

    it('lists a difference and a cancelled number of the number in force, and nothing else', async () => {
      const reader = new PrismaTaxCheckReader(db.service);
      const differing = await approved();
      await standing(differing, false);
      const agrees = await approved();
      await standing(agrees, true);
      const cancelled = await approved();
      await period(cancelled);
      await answer(cancelled, 'cancelled', 30);
      // The register did not answer since: the cancelled number still counts.
      await answer(cancelled, 'unavailable', 1);
      const back = await approved();
      await answer(back, 'cancelled', 30);
      await answer(back, 'active', 1);
      // Both stand for a number these sellers no longer have.
      const renumbered = await approved();
      await standing(renumbered, false, OTHER_NUMBER);
      await answer(renumbered, 'cancelled', 5, { index: OTHER_NUMBER });
      const applicant = await newSeller();
      await answer(applicant, 'cancelled', 5);
      const reporting = await approved();
      const report: TaxReport = {
        id: ids.next<'TaxReport'>(),
        sellerId: reporting,
        registered: true,
        effectiveFromLocal: day('2026-05-01'),
        zone,
        accountId: ADMIN,
        createdAt: NOW,
        status: 'open',
        refusal: null,
        closedAt: null,
        version: 1,
      };
      await inUnit(() => store.addReport(market, report));

      const all = [differing, agrees, cancelled, back, renumbered, applicant, reporting];
      const open = await inUnit(() => reader.openChecks(market, NOW, all));
      expect(open.map((check) => check.sellerId).sort()).toEqual(
        [differing, cancelled, reporting].sort(),
      );
      const of = (sellerId: Id<'Seller'>) => open.find((check) => check.sellerId === sellerId);
      expect(of(differing)).toEqual({
        sellerId: differing,
        problem: 'differs',
        registered: true,
        registerSays: false,
        since: NOW,
        settleBy: NOW.add({ hours: 24 * 14 }),
      });
      expect(of(cancelled)).toEqual({
        sellerId: cancelled,
        problem: 'not-active',
        registered: true,
        registerSays: null,
        since: NOW.subtract({ hours: 30 }),
        settleBy: null,
      });
      expect(of(reporting)).toEqual({
        sellerId: reporting,
        problem: 'reported',
        registered: null,
        registerSays: null,
        since: NOW,
        settleBy: null,
      });
      const everyone = await inUnit(() => reader.openChecks(market, NOW, null));
      expect(everyone.filter((check) => all.includes(check.sellerId))).toHaveLength(3);
      expect(await inUnit(() => reader.openChecks(market, NOW, [agrees]))).toEqual([]);
      expect(await inUnit(() => reader.openChecks(market, NOW, []))).toEqual([]);
      const elsewhere = await db.unitOfWork.run(other, async () =>
        ok(await reader.openChecks(other, NOW, all)),
      );
      expect(elsewhere).toEqual(ok([]));
    });

    it('asks first about who was never asked, then about the oldest answer', async () => {
      const reader = new PrismaTaxCheckReader(db.service);
      const before = await inUnit(() => reader.recheckLoad(market, NOW));
      const never = await approved();
      const old = await approved();
      await answer(old, 'active', 24 * 40, { kind: 'reviewer' });
      const older = await approved();
      await answer(older, 'active', 24 * 50, { index: OTHER_NUMBER });
      await answer(older, 'active', 24 * 45);
      const fresh = await approved();
      await answer(fresh, 'active', 24 * 5);
      const triedToday = await approved();
      await answer(triedToday, 'unavailable', 3);
      const triedBefore = await approved();
      await answer(triedBefore, 'unavailable', 30);
      const deciding = await approved();
      await owner.query(
        `UPDATE sellers.seller_files
            SET decision_intent = 'approve-requested', decision_attempt_id = $2,
                decision_revision_id = approved_revision_id, decision_intent_since = $3
          WHERE seller_id = $1`,
        [deciding, ids.next(), NOW.toString()],
      );
      const applicant = await newSeller();

      // A number the register never answers for: asked in this round, and its old answer is the oldest.
      const silent = await approved();
      await answer(silent, 'active', 24 * 90);
      await answer(silent, 'unavailable', 48);
      const due = (limit: number, except: Id<'Seller'>[] = []) =>
        inUnit(() =>
          reader.dueForRecheck(market, {
            answeredBefore: NOW.subtract({ hours: 24 * 30 }),
            triedBefore: NOW.subtract({ hours: 24 }),
            except,
            limit,
          }),
        );
      const mine = [never, old, older, fresh, triedToday, triedBefore, deciding, applicant, silent];
      const found = (await due(10_000)).filter((sellerId) => mine.includes(sellerId));
      expect(found.slice(0, 3)).toEqual([never, older, old]);
      expect(found.slice(3).sort()).toEqual([triedBefore, silent].sort());
      expect(await due(10_000, [never, old])).not.toEqual(expect.arrayContaining([never]));
      expect((await due(10_000, [never, old])).includes(older)).toBe(true);
      expect(await due(1)).toHaveLength(1);
      expect(await due(0)).toEqual([]);

      const load = await inUnit(() => reader.recheckLoad(market, NOW));
      expect(load).toEqual({
        approved: before.approved + 8,
        askedLastHour: before.askedLastHour,
        // The job's own calls only: one of three hours ago.
        askedLastDay: before.askedLastDay + 1,
      });
      // The run of an hour ago wrote its checks a little after it started: not calls of this hour.
      const askedAt = async (minutesAfter: number) =>
        (
          await inUnit(() =>
            reader.recheckLoad(market, NOW.subtract({ hours: 3 }).add({ minutes: minutesAfter })),
          )
        ).askedLastHour;
      expect((await askedAt(50)) - (await askedAt(59))).toBe(1);
    });
  });

  it('keeps one state of the buying gate per seller, and the first of two runs wins', async () => {
    const states = new PrismaBuyingGateStateRepository(db.service);
    const sellerId = await newSeller();
    const read = () => inUnit(() => states.statesOf(market, [sellerId]));
    const save = (reason: 'no-answer' | 'not-settled' | null, version: number) =>
      inUnit(() => states.save(market, sellerId, { reason, version }, NOW));
    expect((await read()).size).toBe(0);
    expect(await save('no-answer', 1)).toBe(true);
    expect(await save('not-settled', 1)).toBe(false);
    expect((await read()).get(sellerId)).toEqual({ reason: 'no-answer', version: 1 });
    expect(await save(null, 2)).toBe(true);
    expect(await save('not-settled', 2)).toBe(false);
    expect((await read()).get(sellerId)).toEqual({ reason: null, version: 2 });

    const table = 'sellers.buying_gate_states';
    await expect(
      owner.query(`UPDATE ${table} SET closed_reason = 'bored' WHERE seller_id = $1`, [sellerId]),
    ).rejects.toMatchObject({ constraint: 'buying_gate_states_closed_reason_check' });
    await expect(
      sql.query(`DELETE FROM ${table} WHERE seller_id = $1`, [sellerId]),
    ).rejects.toMatchObject({ code: '23001' });
  });
});
