import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
} from '../../../../../test/support/sellers-register-fakes';
import {
  FakeAccess,
  FakeChangeNoteCipher,
  FakeSealer,
  InMemoryChangesRequests,
  InMemoryFiles,
  InMemoryReviewChecks,
  InMemoryRevisions,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  newPendingRevision,
  type BusinessFileContent,
  type BusinessFileRevision,
} from '../../domain/business-file-revision';
import { identifierIndexKeyOf } from '../../domain/business-identifier';
import { reservedWordsOf } from '../../domain/reserved-words';
import { registerCheckAfter } from '../../domain/register-check';
import { SellerFile } from '../../domain/seller-file';
import type { RegisterLookupSettings } from '../ports/register-lookup-policy';
import { newStanding, standingAfterConfirmation } from '../../domain/tax-registration-standing';
import { ReviewRead } from './review-read.use-case';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';
import { InMemoryTaxRegistrations } from '../../../../../test/support/sellers-tax-registration-fakes';

// The review page of slice 7a-read (sellers design 6.2, 8.3, 9; AC 1), on both Market fixtures, in
// memory: the content in clear, the audit row, the hash check, the register state, and the refusals
// that must leave no row. PostgreSQL is covered by the e2e suite and the persistence specs.

const START = Temporal.Instant.from('2026-10-09T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const denyAll: AuthorisationCheck = {
  check: () =>
    Promise.resolve({
      allowed: false,
      denial: { code: 'access.denied' },
    }),
};

const SETTINGS: Record<string, RegisterLookupSettings> = {
  AU: {
    kind: 'configured',
    adapter: 'fake',
    maxResultAgeDays: 30,
    perAccountLimit: 5,
    perOriginLimit: 30,
    marketDailyBudget: 1000,
    legalSuffixes: [],
  },
  ZZ: {
    kind: 'configured',
    adapter: 'fake',
    maxResultAgeDays: 3,
    perAccountLimit: 2,
    perOriginLimit: 30,
    marketDailyBudget: 1000,
    legalSuffixes: [],
  },
};

const CONTENT: BusinessFileContent = {
  schemaVersion: 1,
  storeName: 'Al Noor Grocer',
  businessName: 'Al Noor Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'shop@example.com',
  address: { line1: '1 George St', suburb: 'Brisbane' },
  registeredAddress: null,
  identifier: { scheme: 'abn', value: '51824753556' },
  registeredForIndirectTax: true,
};

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  refuse = false;
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (this.refuse) return Promise.reject(new Error('audit refused'));
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe.each(['AU', 'ZZ'] as const)('review.read in Market %s', (code) => {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const market: MarketContext = testMarketContext(code, 'default');
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let changesRequests: InMemoryChangesRequests;
  let noteCipher: FakeChangeNoteCipher;
  let sealer: FakeSealer;
  let checks: InMemoryRegisterChecks;
  let reviewChecks: InMemoryReviewChecks;
  let access: FakeAccess;
  let audit: RecordingAudit;
  let policy: FixedRegisterLookupPolicy;
  let taxRecords: InMemoryTaxRegistrations;
  let warn: jest.SpyInstance;
  let sellerId: Id<'Seller'>;
  const index = identifierIndexKeyOf(new Uint8Array(32).fill(7));

  let editedNames: ReadonlyMap<string, Readonly<Record<string, string>>>;
  // The areas now (ADR-0060 decision 7): the area each postcode falls in, or a failing read.
  let areaNow: { code: string } | null | 'unreadable' = { code: 'area-1' };
  const useCase = (authorisation: AuthorisationCheck = admitAll) =>
    new ReviewRead(createUseCaseGate(markets, authorisation), {
      unitOfWork: new TransactionalUnitOfWork([files, revisions, checks]),
      files,
      revisions,
      changesRequests,
      noteCipher,
      sealer,
      registerChecks: checks,
      registerPolicy: policy,
      taxRecords,
      reviewChecks,
      accessReader: access,
      identifierSchemes: { schemeOf: () => null },
      policy: { reservedWords: () => reservedWordsOf({ slugs: [], claimWords: ['halal'] }) },
      onboardingAreas: {
        openCodes: () => Promise.resolve([]),
        nameOf: (_market, code) => Promise.resolve(code === 'area-1' ? 'Area One' : null),
        namesOf: () => Promise.resolve(new Map([['area-1', 'Area One']])),
        all: () => Promise.resolve([]),
        configured: () => Promise.resolve([]),
      },
      areas: {
        areaFor: () => Promise.reject(new Error('the review reads every postcode at once')),
        lookup: () =>
          areaNow === 'unreadable'
            ? Promise.reject(new Error('areas unreadable'))
            : Promise.resolve(() =>
                areaNow === null || areaNow === 'unreadable'
                  ? null
                  : { code: areaNow.code, sellerOnboardingEnabled: true },
              ),
      },
      areaNames: { edited: () => Promise.resolve(editedNames), forget: () => undefined },
      audit,
      clock,
    });
  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );

  async function addRevision(
    kind: 'onboarding' | 'identity-change',
    revisionNo: number,
    content = CONTENT,
    patch: Partial<BusinessFileRevision> = {},
  ): Promise<BusinessFileRevision> {
    const sealed = await sealer.seal(market, sellerId, content);
    if (!sealed.ok) throw new Error('seal failed');
    const revision = {
      ...newPendingRevision({
        id: ids.next<'BusinessFileRevision'>(),
        sellerId,
        kind,
        revisionNo,
        authorKind: 'seller',
        authorAccountId: ids.next<'Account'>(),
        snapshot: {
          operatingTimezone: 'Australia/Brisbane',
          serviceAreaCode: 'area-1',
          addressTimezone: 'Australia/Brisbane',
          identifierIndex: index,
          taxRegistration: null,
        },
        contentHash: sealed.value.contentHash,
        register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
        operatingPostcode: '4109',
        agreement: TEST_AGREEMENT,
        reviewDueAt: null,
        now: START,
      }),
      ...patch,
    };
    await revisions.add(market, revision, sealed.value);
    return revision;
  }

  beforeEach(() => {
    editedNames = new Map();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    taxRecords = new InMemoryTaxRegistrations();
    changesRequests = new InMemoryChangesRequests();
    noteCipher = new FakeChangeNoteCipher();
    sealer = new FakeSealer();
    checks = new InMemoryRegisterChecks();
    reviewChecks = new InMemoryReviewChecks();
    access = new FakeAccess();
    audit = new RecordingAudit();
    policy = new FixedRegisterLookupPolicy({ [code]: SETTINGS[code]! });
    sellerId = ids.next<'Seller'>();
    files.add(
      SellerFile.create({
        sellerId,
        marketId: market.marketId,
        origin: 'self',
        approvalRequiredAtRegistration: true,
        now: START,
      }),
    );
    access.set(sellerId, 'pending');
  });
  afterEach(() => jest.restoreAllMocks());

  it('answers the pending revision in clear and writes one audit row that holds no content', async () => {
    const revision = await addRevision('onboarding', 1);

    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.access).toBe('pending');
    expect(result.value.previous).toBeNull();
    expect(result.value.current).toMatchObject({
      id: revision.id,
      kind: 'onboarding',
      status: 'pending',
      content: {
        storeName: 'Al Noor Grocer',
        businessName: 'Al Noor Pty Ltd',
        phone: '+61 7 3000 0000',
        contactEmail: 'shop@example.com',
        address: CONTENT.address,
        identifier: { scheme: 'abn', value: '51824753556', display: '51824753556' },
      },
    });
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      action: 'sellers.business-details.viewed',
      targetId: sellerId,
      after: { readKind: 'review', revisionId: revision.id, previousRevisionId: null },
    });
    const logged = JSON.stringify(audit.rows);
    for (const secret of ['Al Noor', '3000 0000', 'example.com', '51824753556', 'George']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('shows what an earlier submission was asked to change; the texts only in a clear answer', async () => {
    const asked = await addRevision('onboarding', 1, CONTENT, { status: 'changes-requested' });
    await addRevision('onboarding', 2);
    files.add(
      SellerFile.restore({
        ...(await files.findById(market, sellerId))!.state,
        changesRevisionId: asked.id,
      }),
    );
    const note = await noteCipher.seal(market, sellerId, 'The street number is missing');
    if (!note.ok) throw new Error('seal failed');
    changesRequests.put(market, sellerId, {
      revisionId: asked.id,
      requestedByAccountId: ids.next<'Account'>(),
      requestedAt: START,
      marks: [{ part: 'address', reason: 'incomplete', note: note.value }],
    });

    const clear = await useCase().execute(admin(), { sellerId, reveal: true });
    expect(clear.ok && clear.value.changesRequested).toEqual({
      requestedAt: START,
      changes: [{ part: 'address', reason: 'incomplete', note: 'The street number is missing' }],
    });
    expect(JSON.stringify(audit.rows)).not.toContain('street number');

    access.set(sellerId, 'suspended');
    const masked = await useCase().execute(admin(), { sellerId });
    expect(masked.ok && masked.value.changesRequested?.changes).toEqual([
      { part: 'address', reason: 'incomplete', note: null },
    ]);
  });

  it('says that a difference about the tax registration holds the approval, until it is confirmed', async () => {
    const revision = await addRevision('onboarding', 1, CONTENT, {
      taxRegistration: { registered: false, effectiveFrom: null, zone: 'Australia/Brisbane' },
    });
    const holdOf = async () => {
      const read = await useCase().execute(admin(), { sellerId });
      return read.ok && read.value.register.taxHold;
    };
    expect(await holdOf()).toBe(false);
    await checks.record(market, sellerId, index, {
      outcome: 'active',
      mismatches: ['indirect-tax-registration'],
      checkedAt: START,
      checkedBy: { kind: 'reviewer', accountId: ids.next<'Account'>() },
      comparedFileVersion: 1,
      tax: { registered: true, registeredFrom: null },
    });
    expect(await holdOf()).toBe(true);
    const periodId = revision.id as string as Id<'TaxRegistrationPeriod'>;
    await taxRecords.saveStanding(
      market,
      sellerId,
      standingAfterConfirmation(newStanding(periodId, index), true, START),
    );
    expect(await holdOf()).toBe(false);
  });

  it('lists the claim words of the store name as a reviewer hint, and none for a plain name', async () => {
    await addRevision('onboarding', 1, { ...CONTENT, storeName: "Sam's Halal Butchery" });
    const flagged = await useCase().execute(admin(), { sellerId });
    expect(flagged.ok && flagged.value.current.storeNameClaimWords).toEqual(['halal']);

    revisions.rows.clear();
    await addRevision('onboarding', 1);
    const plain = await useCase().execute(admin(), { sellerId });
    expect(plain.ok && plain.value.current.storeNameClaimWords).toEqual([]);
  });

  it('names the area: the edited English name, else the configured one, else null', async () => {
    editedNames = new Map();
    await addRevision('onboarding', 1, CONTENT);
    access.set(sellerId, 'pending');
    const configured = await useCase().execute(admin(), { sellerId });
    expect(configured.ok && configured.value.current.serviceAreaName).toBe('Area One');

    editedNames = new Map([['area-1', { en: 'Area Uno' }]]);
    const edited = await useCase().execute(admin(), { sellerId });
    expect(edited.ok && edited.value.current.serviceAreaName).toBe('Area Uno');
    expect(edited.ok && edited.value.current.serviceAreaCode).toBe('area-1');
  });

  it('shows the area the postcode falls in now, and marks a postcode an area change left outside', async () => {
    editedNames = new Map([['area-2', { en: 'Area Two' }]]);
    await addRevision('onboarding', 1, CONTENT);
    access.set(sellerId, 'pending');

    areaNow = { code: 'area-2' };
    const moved = await useCase().execute(admin(), { sellerId });
    expect(moved.ok && moved.value.current).toMatchObject({
      serviceAreaCode: 'area-2',
      serviceAreaName: 'Area Two',
      serviceAreaOutside: false,
    });

    areaNow = null;
    const outside = await useCase().execute(admin(), { sellerId });
    expect(outside.ok && outside.value.current).toMatchObject({
      serviceAreaCode: 'area-1',
      serviceAreaOutside: true,
    });

    // Areas that cannot be read place nothing: the code stored at submission, not outside.
    areaNow = 'unreadable';
    const unknown = await useCase().execute(admin(), { sellerId });
    expect(unknown.ok && unknown.value.current).toMatchObject({
      serviceAreaCode: 'area-1',
      serviceAreaOutside: false,
    });
    areaNow = { code: 'area-1' };
  });

  it('shows the approved revision beside a pending identity change, and nothing older', async () => {
    const first = await addRevision('onboarding', 1, CONTENT, {
      status: 'approved',
      decidedAt: START,
    });
    const second = await addRevision('identity-change', 2, { ...CONTENT, storeName: 'Al Noor 2' });
    access.set(sellerId, 'approved');

    const result = await useCase().execute(admin(), { sellerId, reveal: true });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.masked).toBe(false);
    expect(result.value.current.id).toBe(second.id);
    expect(result.value.current.content.storeName).toBe('Al Noor 2');
    expect(result.value.previous?.id).toBe(first.id);
    expect(audit.rows[0]).toMatchObject({
      after: { revisionId: second.id, previousRevisionId: first.id },
    });
  });

  it('masks the details of an approved seller on the server and writes no audit row until a reveal', async () => {
    await addRevision('onboarding', 1, CONTENT, { status: 'approved', decidedAt: START });
    access.set(sellerId, 'approved');

    const masked = await useCase().execute(admin(), { sellerId });

    expect(masked.ok).toBe(true);
    if (!masked.ok) return;
    expect(masked.value.masked).toBe(true);
    expect(masked.value.current.content.storeName).toBe('Al Noor Grocer');
    const shown = JSON.stringify(masked.value);
    for (const secret of ['Pty Ltd', '3000 0000', 'shop@', '51824753556', 'George', '"Brisbane"']) {
      expect(shown).not.toContain(secret);
    }
    // Allow-list: exactly these keys leave a masked revision, and every content value is masked
    // except the public store name, the tax flag and the tax answer.
    expect(Object.keys(masked.value.current).sort()).toEqual(
      [
        'id',
        'kind',
        'revisionNo',
        'status',
        'createdAt',
        'serviceAreaCode',
        'serviceAreaName',
        'serviceAreaOutside',
        'operatingTimezone',
        'registerAtSubmission',
        'storeNameClaimWords',
        'content',
        'taxRegistration',
      ].sort(),
    );
    expect(masked.value.current.content.phone).toBe('••••000');
    expect(masked.value.current.content.contactEmail).toBe('s••••@example.com');
    expect(audit.rows).toEqual([]);

    const revealed = await useCase().execute(admin(), { sellerId, reveal: true });
    expect(revealed.ok && revealed.value.masked).toBe(false);
    expect(revealed.ok && revealed.value.current.content.phone).toBe('+61 7 3000 0000');
    expect(audit.rows).toHaveLength(1);
  });

  it('masks an email without an at sign completely', async () => {
    await addRevision('onboarding', 1, { ...CONTENT, contactEmail: 'nobody' });
    access.set(sellerId, 'approved');
    const result = await useCase().execute(admin(), { sellerId });
    expect(result.ok && result.value.current.content.contactEmail).toBe('••••');
  });

  it('masks a suspended seller too, and keeps a pending application in clear without a reveal', async () => {
    await addRevision('onboarding', 1);
    const pending = await useCase().execute(admin(), { sellerId });
    expect(pending.ok && pending.value.masked).toBe(false);
    expect(audit.rows).toHaveLength(1);

    access.set(sellerId, 'suspended');
    const suspended = await useCase().execute(admin(), { sellerId });
    expect(suspended.ok && suspended.value.masked).toBe(true);
    expect(audit.rows).toHaveLength(1);
  });

  it('reads the latest revision when none is pending', async () => {
    const rejected = await addRevision('onboarding', 1, CONTENT, { status: 'rejected' });
    access.set(sellerId, 'rejected');

    const result = await useCase().execute(admin(), { sellerId, reveal: true });

    expect(result.ok && result.value.current.id).toBe(rejected.id);
  });

  it('answers file.not-found alike for an unknown id, a malformed id and a seller of another Market', async () => {
    await addRevision('onboarding', 1);
    const otherMarket = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const foreign = ids.next<'Seller'>();
    const answers: string[] = [];
    for (const target of [ids.next<'Seller'>(), 'not-an-id', 42 as never, foreign]) {
      const context =
        target === foreign
          ? testCallContext(
              otherMarket,
              testAuthenticatedActor(otherMarket, {
                population: 'admin',
                accountId: ids.next<'Account'>(),
                sessionId: ids.next<'Session'>(),
                sellerId: null,
              }),
            )
          : admin();
      const result = await useCase().execute(context, { sellerId: target });
      answers.push(JSON.stringify(result));
    }
    expect(new Set(answers).size).toBe(1);
    expect(JSON.parse(answers[0]!)).toEqual({ ok: false, error: { code: 'file.not-found' } });
    expect(audit.rows).toEqual([]);
  });

  it('answers review.no-revision for a seller that has submitted nothing, with no audit row', async () => {
    const result = await useCase().execute(admin(), { sellerId });

    expect(result).toEqual({ ok: false, error: { code: 'review.no-revision' } });
    expect(audit.rows).toEqual([]);
  });

  it('refuses a content that no longer matches its recorded hash, and writes no audit row', async () => {
    await addRevision('onboarding', 1, CONTENT, {
      contentHash: `hmac-sha256:${'0'.repeat(64)}` as never,
    });

    const result = await useCase().execute(admin(), { sellerId });

    expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
    expect(audit.rows).toEqual([]);
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({
        msg: 'sellers.review-read-refused',
        reason: 'content-hash-mismatch',
        marketId: code,
      }),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Al Noor');
  });

  it('returns nothing when the audit row is refused (design 9)', async () => {
    await addRevision('onboarding', 1);
    audit.refuse = true;

    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).not.toContain('Al Noor');
  });

  it('answers sellers.unavailable when identity cannot answer', async () => {
    await addRevision('onboarding', 1);
    access.failing = true;

    const result = await useCase().execute(admin(), { sellerId });

    expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
    expect(audit.rows).toEqual([]);
  });

  it('answers access.denied, not an outage, when identity refuses the actor (Hassan low 4)', async () => {
    await addRevision('onboarding', 1);
    access.refusing = true;

    const result = await useCase().execute(admin(), { sellerId });

    expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(audit.rows).toEqual([]);
  });

  it('is refused by the gate without the key, with no read and no row', async () => {
    await addRevision('onboarding', 1);

    const result = await useCase(denyAll).execute(admin(), { sellerId });

    expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(audit.rows).toEqual([]);
  });

  describe('the register state beside the content', () => {
    it('blocks approval when nothing was checked (manual check needed, AC 32)', async () => {
      await addRevision('onboarding', 1);

      const result = await useCase().execute(admin(), { sellerId });

      expect(result.ok && result.value.register).toMatchObject({
        lookup: 'configured',
        state: 'not-performed',
        blocksApproval: true,
      });
    });

    it('does not block on a fresh active result for the revision identifier', async () => {
      await addRevision('onboarding', 1);
      checks.rows.set(
        `${market.marketId}|${sellerId}|${Buffer.from(index).toString('hex')}`,
        registerCheckAfter(
          null,
          'active',
          [],
          START.add({ minutes: 1 }),
          { kind: 'reviewer', accountId: ids.next<'Account'>() },
          1,
        ),
      );

      const result = await useCase().execute(admin(), { sellerId });

      expect(result.ok && result.value.register).toMatchObject({
        state: 'active',
        blocksApproval: false,
      });
    });

    it('reports a Market with no register as lookup none and blocking', async () => {
      await addRevision('onboarding', 1);
      policy.set(code, { kind: 'none' });

      const result = await useCase().execute(admin(), { sellerId });

      expect(result.ok && result.value.register).toMatchObject({
        lookup: 'none',
        state: 'not-performed',
        blocksApproval: true,
      });
    });
  });
});
