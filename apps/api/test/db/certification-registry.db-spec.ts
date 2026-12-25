import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, IdGenerator, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { SubmitWrite } from '../../src/modules/certification/application/ports/seller-certificate.repository';
import {
  NO_TYPE_LIMITS,
  type TypeLimits,
} from '../../src/modules/certification/domain/type-limits';
import type { TypeRequirement } from '../../src/modules/certification/domain/type-requirement';
import type { TypeRevisionContent } from '../../src/modules/certification/domain/type-revision';
import { DECISION_REASON_LABEL } from '../../src/modules/certification/infrastructure/certification-labels';
import { PrismaCertificateReviewRepository } from '../../src/modules/certification/infrastructure/prisma-certificate-review.repository';
import { PrismaCertificateTypeCatalog } from '../../src/modules/certification/infrastructure/prisma-certificate-type-catalog';
import { PrismaCertificationRegistryRepository } from '../../src/modules/certification/infrastructure/prisma-certification-registry.repository';
import { PrismaSellerCertificateRepository } from '../../src/modules/certification/infrastructure/prisma-seller-certificate.repository';
import { SubjectKeyRegistryCipher } from '../../src/modules/certification/infrastructure/subject-key-registry-cipher';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import {
  shareCertificationIssuerStatement,
  shareCertificationTypeStatement,
} from '../../src/platform/persistence/named-statements';
import { PrismaSubjectKeyStore } from '../../src/platform/persistence/prisma-subject-key-store';
import { LocalKeyWrapper } from '../../src/platform/subject-keys/local-key-wrapper';
import { NodeSubjectKeyService } from '../../src/platform/subject-keys/node-subject-key-service';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
  testMarketId,
} from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  timed,
  type Persistence,
} from './persistence-support';
import { testDatabaseUrl } from './test-database';

// The type and issuer registry of certification slice 12 on PostgreSQL, for both Market
// fixtures: the registry repository over the tables of migration 2 (types, revisions, issuers,
// relaxation proposals, the platform subject), the cipher on the real subject-key service, the
// approved-certificate count of the derecognition form, and the share lock of an approval against
// a concurrent issuer state change (docs/design/data/certification.md 3.7, 3.20, 3.22).

const T0 = Temporal.Instant.from('2026-10-17T00:00:00Z');
const T1 = T0.add({ minutes: 5 });
const T2 = T0.add({ minutes: 10 });
const ENVELOPE = `v1.${'A'.repeat(48)}`;
const HASH = `hmac-sha256:${'b'.repeat(64)}`;
const configs = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const idGenerator: IdGenerator = { next: <K extends string>() => uuid7() as Id<K> };

/**
 * Sent by a connection that holds the share locks of an approval in an open transaction: waits on
 * the server until another session has waited at least 500 ms for one of its locks (or 10 s have
 * passed), then commits. The waiting unit has only the role's 3 s lock_timeout; a holder released
 * from this process (a timer, a gate, then COMMIT) could be held up past that by a pause of this
 * Jest worker on a busy CI runner, and the unit would end with 55P03 (4 Dec 2026, main b9d5072).
 */
const RELEASE_AFTER_A_WAIT_OF_500_MS = `
  DO $$
  DECLARE
    deadline timestamptz := clock_timestamp() + interval '10 seconds';
  BEGIN
    WHILE clock_timestamp() < deadline AND NOT EXISTS (
      SELECT 1 FROM pg_stat_activity AS waiting
       WHERE pg_backend_pid() = ANY (pg_blocking_pids(waiting.pid))
         AND clock_timestamp() - waiting.query_start >= interval '500 milliseconds'
    ) LOOP
      PERFORM pg_sleep(0.01);
      -- pg_stat_activity is read once per transaction unless the snapshot is cleared.
      PERFORM pg_stat_clear_snapshot();
    END LOOP;
  END $$;
  COMMIT;
`;

/**
 * Takes the share locks of an approval (the statements `shareRegistryRows` sends) on a plain
 * connection of the units' login (pg_stat_activity shows query_start only for one's own role),
 * runs `change` meanwhile, and lets PostgreSQL release the locks once it has waited 500 ms.
 */
async function whileShareLocked(
  statements: readonly { text: string; values: unknown[] }[],
  change: () => Promise<unknown>,
): Promise<{ ms: number; error?: unknown }> {
  const holder = new Client({ connectionString: testDatabaseUrl() });
  await holder.connect();
  try {
    await holder.query('BEGIN');
    for (const statement of statements) {
      expect((await holder.query(statement.text, statement.values)).rowCount).toBe(1);
    }
    const released = holder.query(RELEASE_AFTER_A_WAIT_OF_500_MS);
    // Awaited below; a rejection before then must not surface as unhandled.
    released.catch(() => undefined);
    const outcome = await timed(change());
    await released;
    return outcome;
  } finally {
    await holder.query('ROLLBACK').catch(() => undefined);
    await holder.end();
  }
}

describe.each(TEST_MARKETS)('certification registry in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const locales = configs.get(testMarketId(code))!.supportedLocales;
  let persistence: Persistence;
  let sql: Client;
  let registry: PrismaCertificationRegistryRepository;
  let reviews: PrismaCertificateReviewRepository;
  let sellerSide: PrismaSellerCertificateRepository;
  let cipher: SubjectKeyRegistryCipher;
  let keys: NodeSubjectKeyService;

  const inUnit = <T>(work: () => Promise<T>, m: MarketContext = market): Promise<T> =>
    persistence.unitOfWork
      .run(m, async () => ok(await work()))
      .then((result) => {
        if (!result.ok) throw new Error('unexpected refusal');
        return result.value;
      });
  const read = <T>(work: () => Promise<T>, m: MarketContext = market): Promise<T> =>
    persistence.unitOfWork
      .run(m, async () => ok(await work()), { readOnly: true })
      .then((result) => {
        if (!result.ok) throw new Error('unexpected refusal');
        return result.value;
      });

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    registry = new PrismaCertificationRegistryRepository(persistence.service);
    reviews = new PrismaCertificateReviewRepository(persistence.service);
    sellerSide = new PrismaSellerCertificateRepository(persistence.service);
    const clock = new FixedClock(T0);
    keys = new NodeSubjectKeyService(
      new PrismaSubjectKeyStore(persistence.service, persistence.unitOfWork),
      new LocalKeyWrapper({ nodeEnv: 'test', nodeEnvExplicit: true }),
      clock,
    );
    cipher = new SubjectKeyRegistryCipher(
      keys,
      persistence.unitOfWork,
      registry,
      idGenerator,
      clock,
    );
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const contentOf = (overrides: Partial<TypeRevisionContent> = {}): TypeRevisionContent => ({
    verificationMode: 'THIRD_PARTY_DOCUMENT',
    requiresIssuerRegistry: true,
    requiresDocument: true,
    requiresExpiry: true,
    defaultBasis: 'SELLER_REQUIRED',
    autoApproveSelfDeclaration: false,
    badgeIconKey: 'seal',
    locales: Object.fromEntries(
      locales.map((l) => [
        l,
        { name: 'Qorvane', customerDescription: 'Holds a certificate.', claimTerms: ['qorvane'] },
      ]),
    ),
    ...overrides,
  });

  /**
   * A type with its first revision published. Its code starts with `a`, so it is among the first
   * of the list whatever other files add to the shared database.
   */
  async function type(): Promise<{
    typeId: Id<'CertificationType'>;
    revisionId: Id<'CertificationTypeRevision'>;
  }> {
    const typeId = uuid7() as Id<'CertificationType'>;
    const revisionId = uuid7() as Id<'CertificationTypeRevision'>;
    await sql.query(
      `INSERT INTO certification.certification_types
         (id, market_id, tenant_id, code, verification_mode, status, published_revision_id, version, created_at)
       VALUES ($1, $2, $3, $4, 'THIRD_PARTY_DOCUMENT', 'active', NULL, 1, $5)`,
      [typeId, market.marketId, market.tenantId, `a${typeId.slice(-12)}`, T0.toString()],
    );
    await inUnit(() =>
      registry.addRevision(market, {
        id: revisionId,
        typeId,
        content: contentOf(),
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: null,
        createdAt: T0,
      }),
    );
    await sql.query(
      `UPDATE certification.certification_types SET published_revision_id = $1 WHERE id = $2`,
      [revisionId, typeId],
    );
    return { typeId, revisionId };
  }

  async function issuer(typeId: Id<'CertificationType'>, name = 'Example Certifiers') {
    const id = uuid7() as Id<'Issuer'>;
    const refused = await inUnit(() =>
      registry.addIssuer(market, {
        id,
        typeId,
        displayName: name,
        displayNameKey: name.toLowerCase(),
        accreditationNumber: null,
        accountId: uuid7() as Id<'Account'>,
        createdAt: T0,
      }),
    );
    expect(refused).toBeNull();
    return id;
  }

  /** A certificate of `seller` naming `issuerId`, submitted and waiting for review. */
  async function submitted(
    typeId: Id<'CertificationType'>,
    revisionId: Id<'CertificationTypeRevision'>,
    issuerId: Id<'Issuer'>,
    seller: Id<'Seller'>,
  ) {
    const id = uuid7() as Id<'SellerCertification'>;
    await inUnit(() =>
      sellerSide.add(market, { id, sellerId: seller, typeId, typeRevisionId: revisionId, now: T0 }),
    );
    const submissionId = uuid7() as Id<'Submission'>;
    const write: SubmitWrite = {
      certificateId: id,
      expectedVersion: 1,
      sellerId: seller,
      typeId,
      typeRevisionId: revisionId,
      submissionId,
      submissionNo: 1,
      kind: 'initial',
      issuerId,
      certificateNumberCiphertext: ENVELOPE,
      issueDate: Temporal.PlainDate.from('2026-01-01'),
      expiryDate: Temporal.PlainDate.from('2028-01-01'),
      selfDeclared: null,
      selfDeclarationNoteCiphertext: null,
      contentSchemaVersion: 1,
      contentHash: HASH,
      submittedZone: 'Australia/Brisbane',
      submittedAt: T1,
      submittedByAccountId: uuid7() as Id<'Account'>,
      documents: [],
      answers: [],
      fromStatus: 'draft',
      toStatus: 'in-review',
      numberIndexHmac: crypto.getRandomValues(new Uint8Array(32)),
      historyId: uuid7() as Id<'CertificationHistory'>,
    };
    await inUnit(() => sellerSide.submit(market, write));
    return { id, submissionId };
  }

  /** An approved certificate of `seller` naming `issuerId`, as the seller side and review write. */
  async function approved(
    typeId: Id<'CertificationType'>,
    revisionId: Id<'CertificationTypeRevision'>,
    issuerId: Id<'Issuer'>,
    seller: Id<'Seller'>,
  ) {
    const { id, submissionId } = await submitted(typeId, revisionId, issuerId, seller);
    await inUnit(async () => {
      await reviews.lockForDecision(market, id, 2, T2);
      await reviews.decide(market, {
        certificateId: id,
        submissionId,
        outcome: 'approved',
        accountId: uuid7() as Id<'Account'>,
        decidedAt: T2,
        approvedZone: 'Australia/Brisbane',
        expiryBoundaryAt: Temporal.Instant.from('2028-01-01T14:00:00Z'),
        reasonCode: null,
        reasonTextCiphertext: null,
        fromStatus: 'in-review',
        toStatus: 'approved',
        historyId: uuid7() as Id<'CertificationHistory'>,
      });
    });
    return id;
  }

  it('saves, publishes and reads revisions with their texts and terms', async () => {
    const { typeId, revisionId } = await type();
    const first = await read(() => registry.revision(market, revisionId));
    expect(first).toMatchObject({ revisionNo: 1, content: contentOf() });

    const next = uuid7() as Id<'CertificationTypeRevision'>;
    const content = contentOf({ badgeIconKey: 'shield' });
    const revisionNo = await inUnit(async () => {
      const no = await registry.addRevision(market, {
        id: next,
        typeId,
        content,
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: ENVELOPE,
        createdAt: T1,
      });
      await registry.publishRevision(market, typeId, next, 1);
      return no;
    });
    expect(revisionNo).toBe(2);
    expect(await read(() => registry.revision(market, next))).toMatchObject({
      revisionNo: 2,
      content,
      changeReasonCiphertext: ENVELOPE,
    });
    expect(await read(() => registry.type(market, typeId))).toMatchObject({
      publishedRevisionId: next,
      version: 2,
    });
    const rows = await read(() => registry.listTypes(market, { includeClosed: false }));
    expect(rows.find((r) => r.type.id === typeId)).toMatchObject({
      publishedRevisionNo: 2,
      names: Object.fromEntries(locales.map((l) => [l, 'Qorvane'])),
      pendingSubjects: [],
    });
    // A moved version is stale; the other Market sees nothing.
    await expect(
      inUnit(() => registry.setTypeStatus(market, typeId, 'inactive', 1)),
    ).rejects.toBeInstanceOf(StaleAggregateError);
    await inUnit(() => registry.setTypeStatus(market, typeId, 'inactive', 2));
    expect(await read(() => registry.type(other, typeId), other)).toBeNull();
  });

  it('saves and reads the seller guide and the requirements in their order (build brief 1.1a)', async () => {
    const { typeId, revisionId } = await type();
    // A revision without them reads as none.
    const plain = await read(() => registry.revision(market, revisionId));
    expect(plain!.content.requirements).toEqual([]);
    expect(Object.values(plain!.content.locales).map((l) => l.sellerGuide)).toEqual(
      locales.map(() => null),
    );

    const requirement = (
      key: string,
      kind: TypeRequirement['kind'],
      help: string | null,
      choices: readonly string[] = [],
    ): TypeRequirement => ({
      key,
      kind,
      required: help === null,
      locales: Object.fromEntries(locales.map((l) => [l, { title: `${key} ${l}`, help }])),
      choices: choices.map((choice) => ({
        key: choice,
        labels: Object.fromEntries(locales.map((l) => [l, `${choice} ${l}`])),
      })),
    });
    // Neither the requirements nor the choices are in the order of their keys.
    const requirements = [
      requirement('zone', 'choice', 'Pick one.\nOnly one.', ['whole', 'line', 'area']),
      requirement('report', 'file', null),
      requirement('audited-on', 'date', null),
      requirement('site', 'short-text', 'As printed.'),
      requirement('declared', 'confirmation', null),
    ];
    const plainContent = contentOf({ requirements });
    const content: TypeRevisionContent = {
      ...plainContent,
      locales: Object.fromEntries(
        Object.entries(plainContent.locales).map(([l, entry]) => [
          l,
          { ...entry, sellerGuide: 'Ask your body first.\nIt takes two weeks.' },
        ]),
      ),
    };
    const next = uuid7() as Id<'CertificationTypeRevision'>;
    await inUnit(async () => {
      await registry.addRevision(market, {
        id: next,
        typeId,
        content,
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: null,
        createdAt: T1,
      });
      await registry.publishRevision(market, typeId, next, 1);
    });
    expect((await read(() => registry.revision(market, next)))!.content).toEqual({
      ...content,
      ...NO_TYPE_LIMITS,
    });
    // The earlier revision keeps what it had.
    expect((await read(() => registry.revision(market, revisionId)))!.content.requirements).toEqual(
      [],
    );

    // The seller's forms read the published revision.
    const catalog = new PrismaCertificateTypeCatalog(persistence.service);
    const view = (await read(() => catalog.activeTypes(market))).find((t) => t.typeId === typeId);
    expect(view).toMatchObject({ revisionId: next, requirements });
    expect(view!.guides).toEqual(
      Object.fromEntries(locales.map((l) => [l, 'Ask your body first.\nIt takes two weeks.'])),
    );
  });

  it('saves and reads the limits, and a revision without them has none (build brief 1.1b)', async () => {
    const { typeId, revisionId } = await type();
    const plain = await read(() => registry.revision(market, revisionId));
    expect(plain!.content).toMatchObject(NO_TYPE_LIMITS);
    const limits: TypeLimits = {
      eligibleActivityIds: [uuid7(), uuid7()] as Id<'BusinessActivity'>[],
      maxValidityMonths: 24,
      minDaysLeft: 45,
      reminderDays: [90, 30, 2],
      // Not in the order of their keys.
      reviewChecks: [
        { key: 'stamp', text: 'Compare the stamp' },
        { key: 'body', text: 'Call the body' },
      ],
    };
    const next = uuid7() as Id<'CertificationTypeRevision'>;
    await inUnit(async () => {
      await registry.addRevision(market, {
        id: next,
        typeId,
        content: contentOf({ ...limits }),
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: null,
        createdAt: T1,
      });
      await registry.publishRevision(market, typeId, next, 1);
    });
    expect((await read(() => registry.revision(market, next)))!.content).toMatchObject(limits);
    const { reviewChecks, ...shown } = limits;
    expect(reviewChecks.length).toBeGreaterThan(0);
    const catalog = new PrismaCertificateTypeCatalog(persistence.service);
    expect((await read(() => catalog.typeById(market, typeId)))!.limits).toEqual(shown);
    const view = (await read(() => catalog.activeTypes(market))).find((t) => t.typeId === typeId);
    expect(view!.limits).toEqual(shown);
  });

  it.each([
    ['max_validity_months', { maxValidityMonths: 121 }],
    ['max_validity_months', { maxValidityMonths: 0 }],
    ['min_days_left', { minDaysLeft: 366 }],
    ['reminder_days', { reminderDays: [367] }],
    ['reminder_days', { reminderDays: [30, 0] }],
    ['reminder_days', { reminderDays: [30, 30] }],
    ['reminder_days', { reminderDays: [7, 6, 5, 4, 3, 2, 1] }],
    ['limits_need_expiry', { requiresExpiry: false, minDaysLeft: 30 }],
    ['limits_need_expiry', { requiresExpiry: false, maxValidityMonths: 12 }],
    ['limits_need_expiry', { requiresExpiry: false, reminderDays: [30] }],
  ])('keeps %s in the database too: %j', async (name, over) => {
    const { typeId } = await type();
    const written = inUnit(() =>
      registry.addRevision(market, {
        id: uuid7() as Id<'CertificationTypeRevision'>,
        typeId,
        content: contentOf(over),
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: null,
        createdAt: T1,
      }),
    );
    await expect(written).rejects.toThrow(`certification_type_revisions_${name}_check`);
  });

  it('keeps one pending proposal per subject and refuses the proposer as decider', async () => {
    const { typeId } = await type();
    const proposer = uuid7() as Id<'Account'>;
    const proposal = (id: Id<'RelaxationProposal'>) => ({
      id,
      subject: 'type-reactivation' as const,
      subjectId: typeId,
      basedOnRevisionId: null,
      proposedRevisionId: null,
      proposedExpertReferenceCiphertext: null,
      proposerAccountId: proposer,
      changeReasonCiphertext: null,
      proposedAt: T0,
    });
    const first = uuid7() as Id<'RelaxationProposal'>;
    expect(await inUnit(() => registry.addProposal(market, proposal(first)))).toBeNull();
    expect(
      await inUnit(() =>
        registry.addProposal(market, proposal(uuid7() as Id<'RelaxationProposal'>)),
      ),
    ).toBe('review.proposal-pending');
    expect(
      await read(() => registry.pendingProposal(market, 'type-reactivation', typeId)),
    ).toMatchObject({ id: first, state: 'pending', version: 1 });

    // The CHECK refuses the proposer as the second admin, whatever the use case does.
    await expect(
      inUnit(() =>
        registry.closeProposal(market, {
          id: first,
          expectedVersion: 1,
          state: 'approved',
          decidedByAccountId: proposer,
          decidedAt: T1,
        }),
      ),
    ).rejects.toThrow();
    await expect(
      inUnit(() =>
        registry.closeProposal(market, {
          id: first,
          expectedVersion: 2,
          state: 'approved',
          decidedByAccountId: uuid7() as Id<'Account'>,
          decidedAt: T1,
        }),
      ),
    ).rejects.toBeInstanceOf(StaleAggregateError);
    const second = uuid7() as Id<'Account'>;
    await inUnit(() =>
      registry.closeProposal(market, {
        id: first,
        expectedVersion: 1,
        state: 'approved',
        decidedByAccountId: second,
        decidedAt: T1,
      }),
    );
    expect(await read(() => registry.proposal(market, first))).toMatchObject({
      state: 'approved',
      decidedByAccountId: second,
      version: 2,
    });
    // Decided, the row is frozen; a new proposal of the subject may follow.
    await expect(
      sql.query(
        `UPDATE certification.relaxation_proposals SET state = 'pending', decided_by_account_id = NULL, decided_at = NULL WHERE id = $1`,
        [first],
      ),
    ).rejects.toThrow();
    expect(
      await inUnit(() =>
        registry.addProposal(market, proposal(uuid7() as Id<'RelaxationProposal'>)),
      ),
    ).toBeNull();
    expect(await read(() => registry.proposal(other, first), other)).toBeNull();
  });

  it('lets the proposer decide only as a single admin of a type, with the reason sealed under the proposal key', async () => {
    const proposer = uuid7() as Id<'Account'>;
    const propose = async (
      subject: 'type-reactivation' | 'claim-policy-revision',
      withReason: boolean,
    ) => {
      const id = uuid7() as Id<'RelaxationProposal'>;
      await inUnit(async () => {
        await registry.addProposal(market, {
          id,
          subject,
          subjectId: uuid7(),
          basedOnRevisionId: null,
          proposedRevisionId: subject === 'type-reactivation' ? null : uuid7(),
          proposedExpertReferenceCiphertext: null,
          proposerAccountId: proposer,
          changeReasonCiphertext: withReason
            ? await cipher.sealChangeReason(market, id, 'Asked for')
            : null,
          proposedAt: T0,
        });
      });
      return id;
    };
    const selfApprove = (id: Id<'RelaxationProposal'>) =>
      inUnit(async () =>
        registry.closeProposal(market, {
          id,
          expectedVersion: 1,
          state: 'approved',
          decidedByAccountId: proposer,
          decidedAt: T1,
          singleAdmin: { reasonCiphertext: await cipher.sealDecisionReason(market, id, 'Alone') },
        }),
      );
    // With and without a change reason: the proposal's key exists already, or is created now.
    for (const withReason of [true, false]) {
      const id = await propose('type-reactivation', withReason);
      await selfApprove(id);
      const { rows } = await sql.query<{ mode: string; reason: string }>(
        `SELECT decision_mode AS mode, decision_reason_ciphertext AS reason
           FROM certification.relaxation_proposals WHERE id = $1`,
        [id],
      );
      expect(rows[0]!.mode).toBe('single-admin');
      expect(rows[0]!.reason).not.toContain('Alone');
      expect(
        await read(() => keys.decrypt(market, id, DECISION_REASON_LABEL, rows[0]!.reason)),
      ).toEqual({ ok: true, value: 'Alone' });
      // Its label binds the column: it does not open as the change reason.
      await expect(cipher.openChangeReason(market, id, rows[0]!.reason)).rejects.toThrow();
    }
    // Another subject keeps the second admin, whatever the use case does.
    const policy = await propose('claim-policy-revision', false);
    await expect(selfApprove(policy)).rejects.toThrow();
    expect(await read(() => registry.proposal(market, policy))).toMatchObject({ state: 'pending' });
  });

  it('keeps the type approval rule once per Market, under its version', async () => {
    const by = uuid7() as Id<'Account'>;
    const set = (secondAdminRequired: boolean, expectedVersion: number) =>
      inUnit(() =>
        registry.setTypeApprovalRule(market, {
          secondAdminRequired,
          expectedVersion,
          updatedByAccountId: by,
          updatedAt: T1,
        }),
      );
    expect(await read(() => registry.typeApprovalRule(market))).toBeNull();
    await set(false, 0);
    // Two first changes at once: the second is stale, not a duplicate-key failure.
    await expect(set(true, 0)).rejects.toBeInstanceOf(StaleAggregateError);
    expect(await read(() => registry.typeApprovalRule(market))).toEqual({
      secondAdminRequired: false,
      version: 1,
      updatedAt: T1,
      updatedByAccountId: by,
    });
    await expect(set(true, 2)).rejects.toBeInstanceOf(StaleAggregateError);
    await set(true, 1);
    expect(await read(() => registry.typeApprovalRule(market))).toMatchObject({
      secondAdminRequired: true,
      version: 2,
    });
    // The other Market's rule is its own (this suite may have written it already).
    expect(
      (await read(() => registry.typeApprovalRule(other), other))?.updatedByAccountId,
    ).not.toBe(by);
  });

  it('adds issuers with unique names and numbers, changes state under the version and pages', async () => {
    const { typeId } = await type();
    const first = await issuer(typeId, 'Alpha Certifiers');
    const add = (name: string, accreditationNumber: string | null) =>
      inUnit(() =>
        registry.addIssuer(market, {
          id: uuid7() as Id<'Issuer'>,
          typeId,
          displayName: name,
          displayNameKey: name.toLowerCase(),
          accreditationNumber,
          accountId: uuid7() as Id<'Account'>,
          createdAt: T0,
        }),
      );
    expect(await add('ALPHA CERTIFIERS', null)).toBe('issuer.name-taken');
    expect(await add('Beta Certifiers', 'ACC-7')).toBeNull();
    expect(await add('Gamma Certifiers', 'ACC-7')).toBe('issuer.accreditation-taken');

    await expect(
      inUnit(() =>
        registry.setIssuerState(market, {
          id: first,
          expectedVersion: 2,
          state: 'active',
          expertReferenceCiphertext: ENVELOPE,
          accountId: uuid7() as Id<'Account'>,
          changedAt: T1,
        }),
      ),
    ).rejects.toBeInstanceOf(StaleAggregateError);
    const admin = uuid7() as Id<'Account'>;
    await inUnit(() =>
      registry.setIssuerState(market, {
        id: first,
        expectedVersion: 1,
        state: 'active',
        expertReferenceCiphertext: ENVELOPE,
        accountId: admin,
        changedAt: T1,
      }),
    );
    expect(await read(() => registry.issuer(market, first))).toMatchObject({
      state: 'active',
      expertReferenceCiphertext: ENVELOPE,
      stateChangedByKind: 'admin',
      stateChangedByAccountId: admin,
      version: 2,
    });
    const page = await read(() =>
      registry.listIssuers(market, { typeId, state: null, afterId: null, limit: 1 }),
    );
    expect(page).toHaveLength(1);
    const rest = await read(() =>
      registry.listIssuers(market, { typeId, state: null, afterId: page[0]!.id, limit: 10 }),
    );
    expect(rest).toHaveLength(1);
    expect(
      await read(() =>
        registry.listIssuers(market, { typeId, state: 'active', afterId: null, limit: 10 }),
      ),
    ).toEqual([expect.objectContaining({ id: first })]);
    expect(await read(() => registry.issuer(other, first), other)).toBeNull();
    // Only active issuers count, per type and Market; a type without one is not in the map.
    const { typeId: empty } = await type();
    expect(await read(() => registry.activeIssuerCounts(market, [typeId, empty]))).toEqual(
      new Map([[typeId, 1]]),
    );
    expect(await read(() => registry.activeIssuerCounts(market, []))).toEqual(new Map());
    expect(await read(() => registry.activeIssuerCounts(other, [typeId]), other)).toEqual(
      new Map(),
    );
  });

  it('adds and retires the contacts of an issuer under its version, per Market', async () => {
    const { typeId } = await type();
    const issuerId = await issuer(typeId, 'Contact Certifiers');
    const contact = (value: string, createdAt = T0) => ({
      id: uuid7() as Id<'IssuerContactChannel'>,
      issuerId,
      kind: 'web-page' as const,
      value,
      createdAt,
    });
    const first = contact('https://certifier.example/a');
    const second = contact('https://certifier.example/b', T1);
    await inUnit(async () => {
      await registry.addIssuerContact(market, second);
      await registry.addIssuerContact(market, first);
      await registry.bumpIssuerVersion(market, issuerId, 1);
    });
    const stored = ({ id, kind, value, createdAt }: typeof first) => ({
      id,
      kind,
      value,
      createdAt,
    });
    expect(await read(() => registry.issuerContacts(market, issuerId))).toEqual([
      stored(first),
      stored(second),
    ]);
    expect(await read(() => registry.issuer(market, issuerId))).toMatchObject({
      state: 'proposed',
      version: 2,
    });
    expect(await read(() => registry.issuerContacts(other, issuerId), other)).toEqual([]);
    await expect(
      inUnit(() => registry.bumpIssuerVersion(market, issuerId, 1)),
    ).rejects.toBeInstanceOf(StaleAggregateError);

    const retire = () =>
      inUnit(() =>
        registry.retireIssuerContact(market, { issuerId, contactId: first.id, retiredAt: T1 }),
      );
    await retire();
    expect(await read(() => registry.issuerContacts(market, issuerId))).toEqual([stored(second)]);
    await expect(retire()).rejects.toBeInstanceOf(StaleAggregateError);
  });

  it('counts approved certificates per issuer and lists their sellers by page', async () => {
    const { typeId, revisionId } = await type();
    const issuerId = await issuer(typeId);
    await sql.query(
      `UPDATE certification.issuers SET state = 'active', expert_reference_ciphertext = $2 WHERE id = $1`,
      [issuerId, ENVELOPE],
    );
    const sellers = [uuid7(), uuid7(), uuid7()].sort() as Id<'Seller'>[];
    for (const seller of sellers) await approved(typeId, revisionId, issuerId, seller);
    expect(await read(() => registry.approvedCertificateCount(market, issuerId))).toBe(3);
    expect(await read(() => registry.affectedSellers(market, issuerId, null, 2))).toEqual(
      sellers.slice(0, 2),
    );
    expect(await read(() => registry.affectedSellers(market, issuerId, sellers[1]!, 2))).toEqual([
      sellers[2],
    ]);
    expect(await read(() => registry.approvedCertificateCount(other, issuerId), other)).toBe(0);
  }, 30_000);

  it('counts only approved certificates whose approved submission names the issuer (Mojtaba 3d)', async () => {
    const { typeId, revisionId } = await type();
    const [issuerId, otherIssuer] = [
      await issuer(typeId, 'Counted Certifiers'),
      await issuer(typeId, 'Other Certifiers'),
    ];
    await sql.query(
      `UPDATE certification.issuers SET state = 'active', expert_reference_ciphertext = $2 WHERE id = ANY($1)`,
      [[issuerId, otherIssuer], ENVELOPE],
    );
    const seller = () => uuid7() as Id<'Seller'>;
    const counted = seller();
    await approved(typeId, revisionId, issuerId, counted);
    const revoked = await approved(typeId, revisionId, issuerId, seller());
    const expired = await approved(typeId, revisionId, issuerId, seller());
    await sql.query(
      `UPDATE certification.seller_certifications SET status = 'revoked' WHERE id = $1`,
      [revoked],
    );
    await sql.query(
      `UPDATE certification.seller_certifications SET status = 'expired' WHERE id = $1`,
      [expired],
    );
    await submitted(typeId, revisionId, issuerId, seller());
    await approved(typeId, revisionId, otherIssuer, seller());

    expect(await read(() => registry.approvedCertificateCount(market, issuerId))).toBe(1);
    expect(await read(() => registry.affectedSellers(market, issuerId, null, 10))).toEqual([
      counted,
    ]);
    expect(await read(() => registry.approvedCertificateCount(market, otherIssuer))).toBe(1);
  }, 30_000);

  /** A row that an open unit holds: an outside writer that will not wait is refused (55P03). */
  async function expectRowLocked(table: 'certification_types' | 'issuers', id: string) {
    await expect(
      sql.query(`SELECT 1 FROM certification.${table} WHERE id = $1 FOR UPDATE NOWAIT`, [id]),
    ).rejects.toMatchObject({ code: '55P03' });
  }

  it('makes a type status change wait behind the share lock of an approval (Hassan L3)', async () => {
    const { typeId } = await type();
    // What an approval reads, and that it holds the row: a writer that will not wait is refused
    // at once while the unit is open (no timing involved).
    expect(
      await inUnit(async () => {
        const shared = await reviews.shareRegistryRows(market, typeId, null);
        await expectRowLocked('certification_types', typeId);
        return shared;
      }),
    ).toEqual({ typeStatus: 'active', issuer: null });
    const change = await whileShareLocked([shareCertificationTypeStatement(market, typeId)], () =>
      inUnit(() => registry.setTypeStatus(market, typeId, 'inactive', 1)),
    );
    expect(change.error).toBeUndefined();
    // It went through only after the approval had held it back for 500 ms.
    expect(change.ms).toBeGreaterThanOrEqual(500);
    expect(await read(() => registry.type(market, typeId))).toMatchObject({
      status: 'inactive',
      version: 2,
    });
  }, 30_000);

  it('seals expert references under one platform subject and reasons under their own keys', async () => {
    const approval = { confirmedBy: 'Expert One', reference: 'MEMO-2026-001' };
    const [a, b] = await Promise.all([
      cipher.sealExpertApproval(market, 'issuer', approval),
      cipher.sealExpertApproval(market, 'proposal', approval),
    ]);
    const subjects = await sql.query(
      `SELECT subject_id FROM certification.platform_subjects WHERE market_id = $1`,
      [market.marketId],
    );
    expect(subjects.rows).toHaveLength(1);
    expect(a).toMatch(/^v1\./);
    expect(a).not.toContain('MEMO');
    expect(await cipher.openExpertApproval(market, 'issuer', a)).toEqual(approval);
    expect(await cipher.openExpertApproval(market, 'proposal', b)).toEqual(approval);
    // Each label binds its column: a reference moved to the other column does not open.
    await expect(cipher.openExpertApproval(market, 'proposal', a)).rejects.toThrow();

    const holder = uuid7() as Id;
    const sealed = await inUnit(() => cipher.sealChangeReason(market, holder, 'Because'));
    expect(await cipher.openChangeReason(market, holder, sealed)).toEqual({
      state: 'given',
      text: 'Because',
    });
    await inUnit(() => keys.destroyKey(market, holder));
    expect(await cipher.openChangeReason(market, holder, sealed)).toEqual({ state: 'erased' });
  });

  it('makes an issuer state change wait behind the share lock of an approval', async () => {
    const { typeId } = await type();
    const issuerId = await issuer(typeId);
    expect(
      await inUnit(async () => {
        const shared = await reviews.shareRegistryRows(market, typeId, issuerId);
        await expectRowLocked('certification_types', typeId);
        await expectRowLocked('issuers', issuerId);
        return shared;
      }),
    ).toEqual({ typeStatus: 'active', issuer: { state: 'proposed', typeId } });
    const change = await whileShareLocked(
      [
        shareCertificationTypeStatement(market, typeId),
        shareCertificationIssuerStatement(market, issuerId),
      ],
      () =>
        inUnit(() =>
          registry.setIssuerState(market, {
            id: issuerId,
            expectedVersion: 1,
            state: 'active',
            expertReferenceCiphertext: ENVELOPE,
            accountId: uuid7() as Id<'Account'>,
            changedAt: T1,
          }),
        ),
    );
    expect(change.error).toBeUndefined();
    expect(change.ms).toBeGreaterThanOrEqual(500);
    expect(await read(() => registry.issuer(market, issuerId))).toMatchObject({ state: 'active' });
  }, 30_000);

  it('creates a proposed type that only the any-status read sees, under one code per Market (FE-091)', async () => {
    const typeId = uuid7() as Id<'CertificationType'>;
    const revisionId = uuid7() as Id<'CertificationTypeRevision'>;
    const typeCode = `n${typeId.slice(-12)}`;
    const proposed = (id: Id<'CertificationType'>, revision: Id<'CertificationTypeRevision'>) => ({
      typeId: id,
      code: typeCode,
      revision: {
        id: revision,
        content: contentOf(),
        authorAccountId: uuid7() as Id<'Account'>,
        changeReasonCiphertext: null,
        createdAt: T0,
      },
    });
    expect(
      await inUnit(() => registry.createType(market, proposed(typeId, revisionId))),
    ).toBeNull();
    expect(await read(() => registry.typeOfAnyStatus(market, typeId))).toMatchObject({
      code: typeCode,
      status: 'proposed',
      publishedRevisionId: revisionId,
      version: 1,
    });
    expect(await read(() => registry.revision(market, revisionId))).toMatchObject({
      revisionNo: 1,
      content: contentOf(),
    });
    // Every other path treats a proposed type as unknown; the other Market sees nothing.
    expect(await read(() => registry.type(market, typeId))).toBeNull();
    expect(await read(() => registry.typeOfAnyStatus(other, typeId), other)).toBeNull();

    // The code is taken whatever the status; the same code in the other Market is free.
    expect(
      await inUnit(() =>
        registry.createType(
          market,
          proposed(uuid7() as Id<'CertificationType'>, uuid7() as Id<'CertificationTypeRevision'>),
        ),
      ),
    ).toBe('type.code-taken');
    expect(
      await inUnit(
        () =>
          registry.createType(
            other,
            proposed(
              uuid7() as Id<'CertificationType'>,
              uuid7() as Id<'CertificationTypeRevision'>,
            ),
          ),
        other,
      ),
    ).toBeNull();

    // A proposal of the creation is a subject of its own kind.
    const proposalId = uuid7() as Id<'RelaxationProposal'>;
    expect(
      await inUnit(() =>
        registry.addProposal(market, {
          id: proposalId,
          subject: 'type-creation',
          subjectId: typeId,
          basedOnRevisionId: revisionId,
          // A creation names its revision in based_on_revision_id; the CHECK wants NULL here.
          proposedRevisionId: null,
          proposedExpertReferenceCiphertext: null,
          proposerAccountId: uuid7() as Id<'Account'>,
          changeReasonCiphertext: null,
          proposedAt: T0,
        }),
      ),
    ).toBeNull();
    expect(
      await read(() => registry.pendingProposal(market, 'type-creation', typeId)),
    ).toMatchObject({ id: proposalId, state: 'pending' });

    // Approved, the type is live.
    await inUnit(() => registry.setTypeStatus(market, typeId, 'active', 1));
    expect(await read(() => registry.type(market, typeId))).toMatchObject({
      status: 'active',
      version: 2,
    });
  });

  it('revises a proposed type by its proposer and closes it rejected or withdrawn (FE-091)', async () => {
    const proposer = uuid7() as Id<'Account'>;
    const creationOf = (
      id: Id<'RelaxationProposal'>,
      typeId: Id<'CertificationType'>,
      basedOn: Id<'CertificationTypeRevision'>,
    ) => ({
      id,
      subject: 'type-creation' as const,
      subjectId: typeId,
      basedOnRevisionId: basedOn,
      proposedRevisionId: null,
      proposedExpertReferenceCiphertext: null,
      proposerAccountId: proposer,
      changeReasonCiphertext: null,
      proposedAt: T0,
    });
    /** A proposed type with revision 1 and its pending creation proposal, as `type-create` writes. */
    const proposedType = async () => {
      const typeId = uuid7() as Id<'CertificationType'>;
      const revisionId = uuid7() as Id<'CertificationTypeRevision'>;
      const proposalId = uuid7() as Id<'RelaxationProposal'>;
      await inUnit(async () => {
        const refused = await registry.createType(market, {
          typeId,
          code: `p${typeId.slice(-12)}`,
          revision: {
            id: revisionId,
            content: contentOf(),
            authorAccountId: proposer,
            changeReasonCiphertext: null,
            createdAt: T0,
          },
        });
        expect(refused).toBeNull();
        expect(
          await registry.addProposal(market, creationOf(proposalId, typeId, revisionId)),
        ).toBeNull();
      });
      return { typeId, revisionId, proposalId };
    };

    // The proposer's edit, as `type-save-revision` writes it: lock, revision 2, pointer, the old
    // proposal superseded (no decider), then a new pending one under the partial unique index.
    const { typeId, proposalId: first } = await proposedType();
    const revised = uuid7() as Id<'CertificationTypeRevision'>;
    const second = uuid7() as Id<'RelaxationProposal'>;
    await inUnit(async () => {
      await registry.lockType(market, typeId, 1);
      const no = await registry.addRevision(market, {
        id: revised,
        typeId,
        content: contentOf({ badgeIconKey: 'text' }),
        authorAccountId: proposer,
        changeReasonCiphertext: null,
        createdAt: T1,
      });
      expect(no).toBe(2);
      await registry.publishRevision(market, typeId, revised, 1);
      await registry.closeProposal(market, {
        id: first,
        expectedVersion: 1,
        state: 'superseded',
        decidedByAccountId: null,
        decidedAt: T1,
      });
      expect(await registry.addProposal(market, creationOf(second, typeId, revised))).toBeNull();
    });
    expect(await read(() => registry.proposal(market, first))).toMatchObject({
      state: 'superseded',
      decidedByAccountId: null,
      decidedAt: T1,
      version: 2,
    });
    expect(
      await read(() => registry.pendingProposal(market, 'type-creation', typeId)),
    ).toMatchObject({ id: second, basedOnRevisionId: revised, version: 1 });
    expect(await read(() => registry.typeOfAnyStatus(market, typeId))).toMatchObject({
      status: 'proposed',
      publishedRevisionId: revised,
      version: 2,
    });
    // One pending creation per type.
    expect(
      await inUnit(() =>
        registry.addProposal(
          market,
          creationOf(uuid7() as Id<'RelaxationProposal'>, typeId, revised),
        ),
      ),
    ).toBe('review.proposal-pending');

    // Rejected by another admin, as `close-proposal` writes it: status, then the proposal.
    const rejecter = uuid7() as Id<'Account'>;
    await inUnit(async () => {
      await registry.setTypeStatus(market, typeId, 'rejected', 2);
      await registry.closeProposal(market, {
        id: second,
        expectedVersion: 1,
        state: 'rejected',
        decidedByAccountId: rejecter,
        decidedAt: T2,
      });
    });
    expect(await read(() => registry.typeOfAnyStatus(market, typeId))).toMatchObject({
      status: 'rejected',
      version: 3,
    });
    expect(await read(() => registry.type(market, typeId))).toBeNull();
    expect(await read(() => registry.proposal(market, second))).toMatchObject({
      state: 'rejected',
      decidedByAccountId: rejecter,
    });
    expect(await read(() => registry.pendingProposal(market, 'type-creation', typeId))).toBeNull();
    // Frozen: a rejected type never becomes live.
    await expect(
      inUnit(() => registry.setTypeStatus(market, typeId, 'active', 3)),
    ).rejects.toThrow();

    // Withdrawn by its proposer.
    const withdrawn = await proposedType();
    await inUnit(async () => {
      await registry.setTypeStatus(market, withdrawn.typeId, 'withdrawn', 1);
      await registry.closeProposal(market, {
        id: withdrawn.proposalId,
        expectedVersion: 1,
        state: 'withdrawn',
        // A withdrawal has no decider (relaxation_proposals_decided_by_check).
        decidedByAccountId: null,
        decidedAt: T2,
      });
    });
    expect(await read(() => registry.typeOfAnyStatus(market, withdrawn.typeId))).toMatchObject({
      status: 'withdrawn',
    });
    expect(await read(() => registry.proposal(market, withdrawn.proposalId))).toMatchObject({
      state: 'withdrawn',
      decidedByAccountId: null,
    });

    // Closed types leave the default list and come after the open ones on request.
    // Judged within one read: other files add types to the shared database between two reads.
    const listed = (includeClosed: boolean) =>
      read(() => registry.listTypes(market, { includeClosed })).then((rows) =>
        rows.map((r) => r.type),
      );
    const isClosed = (t: { readonly status: string }) =>
      t.status === 'rejected' || t.status === 'withdrawn';
    const open = await listed(false);
    expect(open.map((t) => t.id)).not.toContain(typeId);
    expect(open.some(isClosed)).toBe(false);
    const all = await listed(true);
    expect(all.map((t) => t.id)).toEqual(expect.arrayContaining([typeId, withdrawn.typeId]));
    expect(all.slice(all.findIndex(isClosed)).every(isClosed)).toBe(true);
  });

  it('keeps the type status lifecycle in the database (FE-091)', async () => {
    const insertSql = `INSERT INTO certification.certification_types
           (id, market_id, tenant_id, code, verification_mode, status, published_revision_id, version, created_at)
         VALUES ($1, $2, $3, $4, 'THIRD_PARTY_DOCUMENT', $5, NULL, 1, $6)`;
    const insert = async (status: string) => {
      const id = uuid7();
      await sql.query(insertSql, [
        id,
        market.marketId,
        market.tenantId,
        `l${id.slice(-12)}`,
        status,
        T0.toString(),
      ]);
      return id;
    };
    const statusOf = (id: string) =>
      sql
        .query<{ status: string }>(
          `SELECT status FROM certification.certification_types WHERE id = $1`,
          [id],
        )
        .then((r) => r.rows[0]!.status);
    const setStatus = (id: string, next: string) =>
      sql.query(`UPDATE certification.certification_types SET status = $1 WHERE id = $2`, [
        next,
        id,
      ]);

    // Never inserted closed; an unknown status fails the CHECK.
    await expect(insert('rejected')).rejects.toThrow();
    await expect(insert('withdrawn')).rejects.toThrow();
    await expect(insert('archived')).rejects.toThrow();

    // A proposed type is approved, rejected or withdrawn, never made inactive.
    await expect(setStatus(await insert('proposed'), 'inactive')).rejects.toThrow();
    for (const closed of ['rejected', 'withdrawn']) {
      const id = await insert('proposed');
      await setStatus(id, closed);
      expect(await statusOf(id)).toBe(closed);
      // A closed type is frozen.
      await expect(setStatus(id, 'active')).rejects.toThrow();
      await expect(setStatus(id, 'proposed')).rejects.toThrow();
    }

    // A live type stays active or inactive.
    const live = await insert('proposed');
    await setStatus(live, 'active');
    await setStatus(live, 'inactive');
    await setStatus(live, 'active');
    await expect(setStatus(live, 'proposed')).rejects.toThrow();
    await expect(setStatus(live, 'rejected')).rejects.toThrow();
    expect(await statusOf(live)).toBe('active');
  });
});
