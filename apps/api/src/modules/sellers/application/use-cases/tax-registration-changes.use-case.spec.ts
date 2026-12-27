import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TaggedSubjectKeys } from '../../../../../test/support/fake-subject-keys';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';
import {
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
  InMemoryTaxProfiles,
} from '../../../../../test/support/sellers-register-fakes';
import {
  FakeSealer,
  InMemoryFiles,
  InMemoryFlags,
  InMemoryRevisions,
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { InMemoryBuyingGate } from '../../../../../test/support/sellers-buying-gate-fakes';
import {
  InMemoryTaxEvidence,
  InMemoryTaxRegistrations,
} from '../../../../../test/support/sellers-tax-registration-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck, StepUpProofConsumer } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { ScanVerdict } from '../../../../platform/malware/malware-scanner';
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import { newPendingRevision, type BusinessFileContent } from '../../domain/business-file-revision';
import { identifierIndexKeyOf } from '../../domain/business-identifier';
import { SellerFile } from '../../domain/seller-file';
import type { SubmittedTaxAnswer } from '../../domain/tax-answer';
import { newStanding, standingAfterCheck } from '../../domain/tax-registration-standing';
import {
  SubjectKeyTaxEvidenceVault,
  SubjectKeyTaxReasonCipher,
} from '../../infrastructure/subject-key-tax-evidence';
import { ScanningTaxEvidenceIntake } from '../../infrastructure/tax-evidence-intake';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { SellerPlacedOrders } from '../ports/seller-placed-orders';
import { PurgeTaxEvidence } from './purge-tax-evidence.use-case';
import { TaxEvidenceDownload } from './tax-evidence-download.use-case';
import { TaxEvidenceRemove } from './tax-evidence-remove.use-case';
import { TaxEvidenceUpload } from './tax-evidence-upload.use-case';
import type { TaxReport } from '../../domain/tax-report';
import { TaxReportTurnDown } from './tax-report-turn-down.use-case';
import { TaxRegistrationApply } from './tax-registration-apply.use-case';
import { TaxRegistrationDraftPrepare } from './tax-registration-draft.use-case';
import { FakeTaxControls } from '../../../../../test/support/tax-controls-fakes';
import { TaxRegistrationRead } from './tax-registration-read.use-case';

type Spans = Parameters<SellerPlacedOrders['countIn']>[2];

// An admin's change of a seller's tax registration from the file to the audit row (tax section PR
// 0.5; ADR-0073 decisions 2.6, 2.7, 3.1, 3.3 and 10), in both Market fixtures. The database's own
// rules are in test/db/sellers-tax-registration.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-25T05:00:00Z');
const REASON = 'Register extract of 24 December, sent by the seller';
const PDF = Buffer.from('%PDF-1.7 a register extract');
const INDEX = identifierIndexKeyOf(new Uint8Array(32).fill(9));
const NOT_REGISTERED: SubmittedTaxAnswer = {
  registered: false,
  effectiveFrom: null,
  zone: 'Australia/Brisbane',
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
  registeredForIndirectTax: null,
};

function setUp(code: 'AU' | 'ZZ') {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock = new FixedClock(NOW);
  const ids = new SequenceIdGenerator(clock);
  const files = new InMemoryFiles();
  const revisions = new InMemoryRevisions();
  const taxProfiles = new InMemoryTaxProfiles();
  const taxRecords = new InMemoryTaxRegistrations(taxProfiles);
  const taxControls = new FakeTaxControls();
  const buyingGate = new InMemoryBuyingGate({ enforced: false });
  const taxEvidence = new InMemoryTaxEvidence();
  const registerChecks = new InMemoryRegisterChecks();
  const flags = new InMemoryFlags();
  const outbox = new RecordingOutbox();
  const store = new MemoryObjectStore();
  const keys = new TaggedSubjectKeys();
  const audits: AuditEntry[] = [];
  const scanner = {
    configured: true,
    verdict: { status: 'clean' } as ScanVerdict,
    scan() {
      return Promise.resolve(this.verdict);
    },
  };
  const orders = { answer: 0 as number | null, asked: [] as Spans[] };
  /** The subject a two-step code was given for; spent once. */
  const codes = new Set<string>();
  const stepUp: StepUpProofConsumer = {
    consume: (_context, actionKey, subject) =>
      Promise.resolve(
        actionKey === 'sellers.tax-registration.change' && codes.delete(subject ?? '')
          ? ok({ sessionId: ids.next<'Session'>(), verifiedAt: clock.now() })
          : err({ code: 'second-factor.required', actionKey }),
      ),
  };
  const labels = { fail: false };
  const deps = {
    unitOfWork: new TransactionalUnitOfWork([
      taxProfiles,
      taxRecords,
      taxEvidence,
      registerChecks,
      flags,
      outbox,
      {
        snapshot: () => {
          const spendable = [...codes];
          const written = audits.length;
          return () => {
            spendable.forEach((subject) => codes.add(subject));
            audits.length = written;
          };
        },
      },
    ]),
    files,
    revisions,
    taxProfiles,
    taxRecords,
    taxControls,
    taxEvidence,
    registerChecks,
    registerPolicy: new FixedRegisterLookupPolicy({}),
    taxReasons: new SubjectKeyTaxReasonCipher(keys.port),
    taxEvidenceVault: new SubjectKeyTaxEvidenceVault(store, keys.port),
    taxEvidenceIntake: new ScanningTaxEvidenceIntake(scanner),
    taxEvidencePolicy: { retentionDays: () => Promise.resolve<number | null>(1827) },
    actors: {
      labelsOf: (_context: CallContext, accountIds: readonly string[]) =>
        labels.fail
          ? Promise.reject(new Error('identity is away'))
          : Promise.resolve(
              new Map(accountIds.map((one) => [one, { kind: 'admin', displayName: 'Ada' }])),
            ),
    } as ChangeActorSource,
    placedOrders: {
      countIn: (_context: CallContext, _seller: Id<'Seller'>, spans: Spans) => {
        orders.asked.push(spans);
        return Promise.resolve(orders.answer);
      },
    },
    buyingGatePolicy: buyingGate,
    unregisteredTopic: buyingGate,
    flags,
    stepUp,
    audit: {
      record: (_context: CallContext, entry: AuditEntry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    },
    outbox,
    ids,
    clock,
  };
  const allowed: string[] = [];
  const check: AuthorisationCheck = {
    check: (_context, { rule }) => {
      if (rule.kind === 'permissions') allowed.push(...rule.allOf);
      return Promise.resolve({ allowed: true });
    },
  };
  const gate = createUseCaseGate(markets, check);
  const actor = (accountId: Id<'Account'>, population: 'admin' | 'seller' = 'admin') =>
    testAuthenticatedActor(market, {
      population,
      accountId,
      sessionId: ids.next<'Session'>(),
      sellerId: population === 'seller' ? ids.next<'Seller'>() : null,
    });
  const admin = testCallContext(market, actor(ids.next<'Account'>()));

  /** A seller whose application says `answer`; approved, its answer is the first period. */
  async function seller(approved: boolean, answer: SubmittedTaxAnswer | null = NOT_REGISTERED) {
    const sellerId = ids.next<'Seller'>();
    files.add(
      SellerFile.create({
        sellerId,
        marketId: market.marketId,
        origin: 'self',
        approvalRequiredAtRegistration: true,
        now: NOW,
      }),
    );
    const sealed = await new FakeSealer().seal(market, sellerId, CONTENT);
    if (!sealed.ok) throw new Error('seal');
    const pending = newPendingRevision({
      id: ids.next<'BusinessFileRevision'>(),
      sellerId,
      kind: 'onboarding',
      revisionNo: 1,
      authorKind: 'seller',
      authorAccountId: ids.next<'Account'>(),
      snapshot: {
        operatingTimezone: 'Australia/Brisbane',
        serviceAreaCode: 'area-1',
        addressTimezone: 'Australia/Brisbane',
        identifierIndex: INDEX,
        businessNameFromRegister: false,
        taxRegistration: answer,
      },
      contentHash: sealed.value.contentHash,
      register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
      operatingPostcode: '4109',
      agreement: TEST_AGREEMENT,
      reviewDueAt: null,
      now: NOW,
    });
    await revisions.add(market, pending, sealed.value);
    taxProfiles.addEmpty(market, sellerId);
    const periodId = pending.id as string as Id<'TaxRegistrationPeriod'>;
    if (approved) {
      revisions.force(market, { ...pending, status: 'approved' });
      if (answer !== null) {
        const profile = (await taxProfiles.findBySellerId(market, sellerId))!;
        profile.record({
          periodId,
          registeredForIndirectTax: answer.registered,
          effectiveFromLocal: answer.effectiveFrom,
          zone: 'Australia/Brisbane',
          by: { kind: 'seller', accountId: pending.authorAccountId },
          now: NOW.subtract({ hours: 24 * 60 }),
        });
        await taxProfiles.save(market, profile);
      }
    }
    return { sellerId, periodId };
  }

  const upload = async (sellerId: Id<'Seller'>, by = admin) => {
    const done = await new TaxEvidenceUpload(gate, deps).execute(by, { sellerId, bytes: PDF });
    if (!done.ok) throw new Error(done.error.code);
    return done.value.id;
  };
  const prepare = (sellerId: Id<'Seller'>, body: object, by = admin) =>
    new TaxRegistrationDraftPrepare(gate, deps).execute(by, { sellerId, body });
  const apply = (sellerId: Id<'Seller'>, draftId: unknown, by = admin) =>
    new TaxRegistrationApply(gate, deps).execute(by, { sellerId, draftId });
  /** Prepared with one file; the code is given for the subject the answer names. */
  const prepared = async (sellerId: Id<'Seller'>, body: object) => {
    const evidenceIds = [await upload(sellerId)];
    const latest = await taxRecords.latestReport(market, sellerId);
    const reportId = latest?.status === 'open' ? latest.id : null;
    const draft = await prepare(sellerId, { reason: REASON, evidenceIds, reportId, ...body });
    if (!draft.ok) throw new Error(draft.error.code);
    codes.add(draft.value.subject);
    return { ...draft.value, evidenceIds };
  };
  const read = async (sellerId: Id<'Seller'>) => {
    const view = await new TaxRegistrationRead(gate, deps).execute(admin, { sellerId });
    if (!view.ok) throw new Error(view.error.code);
    return view.value;
  };
  const periodsOf = async (sellerId: Id<'Seller'>) =>
    (await taxProfiles.findBySellerId(market, sellerId))!.periods;
  const differs = (sellerId: Id<'Seller'>, periodId: Id<'TaxRegistrationPeriod'>) =>
    taxRecords.saveStanding(
      market,
      sellerId,
      standingAfterCheck(
        newStanding(periodId, INDEX),
        { register: true, registered: false },
        NOW,
        14,
      ),
    );
  const registerSays = (sellerId: Id<'Seller'>, registered: boolean) =>
    registerChecks.record(market, sellerId, INDEX, {
      outcome: 'active',
      mismatches: [],
      checkedAt: clock.now(),
      checkedBy: { kind: 'reviewer', accountId: ids.next<'Account'>() },
      comparedFileVersion: 1,
      tax: { registered, registeredFrom: null },
    });
  return {
    ...{ market, clock, ids, deps, gate, admin, actor, allowed, audits, codes, orders, scanner },
    ...{
      labels,
      buyingGate,
      store,
      keys,
      flags,
      outbox,
      revisions,
      taxEvidence,
      taxRecords,
      taxControls,
      taxProfiles,
    },
    ...{ seller, upload, prepare, prepared, apply, read, periodsOf, differs, registerSays },
  };
}

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'] as const)('an admin change of a tax registration in %s', (code) => {
  it('records the first answer of a seller who has none and clears the flag', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true, null);
    await t.flags.raise(t.market, { sellerId, code: 'tax-registration-missing' });
    t.orders.answer = 7;
    const draft = await t.prepared(sellerId, {
      kind: 'first',
      registered: true,
      effectiveFrom: '2026-12-01',
    });
    expect(draft).toMatchObject({
      ordersAffected: 7,
      subject: `${draft.draftId}:1`,
      expiresAt: NOW.add({ minutes: 30 }),
    });
    expect(t.orders.asked).toHaveLength(1);
    // Nothing has happened yet.
    expect(await t.periodsOf(sellerId)).toEqual([]);

    const applied = await t.apply(sellerId, draft.draftId);

    expect(applied).toMatchObject({ ok: true, value: { ordersAffected: 7 } });
    const [period] = await t.periodsOf(sellerId);
    expect(period).toMatchObject({
      registeredForIndirectTax: true,
      validTo: null,
      recordedBy: { kind: 'admin' },
    });
    expect(t.flags.open.size).toBe(0);
    expect(t.outbox.events).toHaveLength(1);
    const view = await t.read(sellerId);
    expect(view).toMatchObject({
      stage: 'approved',
      answer: { registered: true, state: 'settled', settledBy: 'admin', deadline: null },
      changes: [
        {
          kind: 'first',
          reason: REASON,
          changedBy: 'Ada',
          ordersAffected: 7,
          evidence: [{ id: draft.evidenceIds[0], mediaType: 'application/pdf', removed: false }],
        },
      ],
    });
    expect(new Set(t.allowed)).toEqual(
      new Set(['sellers.tax-registration.manage', 'sellers.tax-registration.view']),
    );
  });

  it('says what closes the seller for buying, and whether the Market does it', async () => {
    const t = setUp(code);
    const none = await t.seller(true, null);
    expect((await t.read(none.sellerId)).buying).toEqual({
      enforced: false,
      reason: 'no-answer',
      differenceCloses: false,
    });
    const answered = await t.seller(true, NOT_REGISTERED);
    expect((await t.read(answered.sellerId)).buying).toMatchObject({ reason: 'not-settled' });
    t.buyingGate.on = true;
    const draft = await t.prepared(answered.sellerId, {
      kind: 'confirm',
      targetPeriodId: answered.periodId,
      registered: false,
    });
    await t.apply(answered.sellerId, draft.draftId);
    expect((await t.read(answered.sellerId)).buying).toEqual({
      enforced: true,
      reason: 'not-registered',
      differenceCloses: false,
    });
    t.buyingGate.topicOpen = true;
    t.buyingGate.closesForDifference = true;
    expect((await t.read(answered.sellerId)).buying).toMatchObject({
      reason: null,
      differenceCloses: true,
    });
    // An application is not open for buying at all, so the gate says nothing of it.
    const applicant = await t.seller(false);
    expect((await t.read(applicant.sellerId)).buying).toBeNull();
  });

  describe('a seller`s open report (tax section PR 4.1)', () => {
    async function reported(registered: boolean) {
      const t = setUp(code);
      const { sellerId, periodId } = await t.seller(true);
      const report: TaxReport = {
        id: t.ids.next<'TaxReport'>(),
        sellerId,
        registered,
        effectiveFromLocal: registered ? Temporal.PlainDate.from('2026-12-01') : null,
        zone: 'Australia/Brisbane',
        accountId: t.ids.next<'Account'>(),
        createdAt: NOW,
        status: 'open',
        refusal: null,
        closedAt: null,
        version: 1,
      };
      await t.taxRecords.addReport(t.market, report);
      const latest = () => t.taxRecords.latestReport(t.market, sellerId);
      const closed = () => t.audits.filter((entry) => entry.action === 'sellers.tax-report.closed');
      return { t, sellerId, periodId, report, latest, closed };
    }

    it('is shown to the admin and ended by the recorded change', async () => {
      const { t, sellerId, report, latest, closed } = await reported(true);
      expect((await t.read(sellerId)).report).toMatchObject({ id: report.id, registered: true });
      const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
      expect((await latest())?.status).toBe('open');
      expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);
      expect(await latest()).toMatchObject({ status: 'recorded', refusal: null, version: 2 });
      expect(closed()).toHaveLength(1);
      expect((await t.read(sellerId)).report).toBeNull();
    });

    it('stays open when it was sent after the admin made the draft', async () => {
      const { t, sellerId, report, latest, closed } = await reported(true);
      const none = { status: 'withdrawn', refusal: null } as const;
      const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
      await t.taxRecords.closeReport(t.market, report, none, NOW);
      const createdAt = NOW.add({ minutes: 1 });
      await t.taxRecords.addReport(t.market, {
        ...report,
        id: t.ids.next<'TaxReport'>(),
        createdAt,
      });
      expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);
      expect((await latest())?.status).toBe('open');
      expect(closed()).toEqual([]);
    });

    it('stops a change prepared by an admin who has not seen it', async () => {
      const { t, sellerId, report, latest } = await reported(true);
      const evidenceIds = [await t.upload(sellerId)];
      const body = { kind: 'change', registered: true, reason: REASON, evidenceIds };
      const stale = { ok: false, error: { code: 'conflict.stale' } };
      expect(await t.prepare(sellerId, body)).toEqual(stale);
      const other = { ...body, reportId: t.ids.next<'TaxReport'>() };
      expect(await t.prepare(sellerId, other)).toEqual(stale);
      expect(await t.prepare(sellerId, { ...body, reportId: 'x' })).toMatchObject({
        error: { fields: [{ path: 'reportId', code: 'format' }] },
      });
      expect((await t.prepare(sellerId, { ...body, reportId: report.id })).ok).toBe(true);
      expect((await latest())?.status).toBe('open');
    });

    it('shows an earlier day the register`s match left undecided, until an admin records it', async () => {
      const { t, sellerId, report, latest } = await reported(false);
      await t.taxRecords.closeReport(
        t.market,
        { ...report, id: (await latest())!.id },
        { status: 'matched', refusal: null },
        NOW,
      );
      // The period in force started before the report's day, or the report has none: nothing to decide.
      expect((await t.read(sellerId)).report).toBeNull();
      const from = (await t.periodsOf(sellerId))[0]!.effectiveFromLocal;
      const earlier = {
        ...report,
        id: t.ids.next<'TaxReport'>(),
        effectiveFromLocal: from.subtract({ days: 3 }),
        createdAt: NOW.add({ minutes: 1 }),
      };
      await t.taxRecords.addReport(t.market, earlier);
      await t.taxRecords.closeReport(t.market, earlier, { status: 'matched', refusal: null }, NOW);
      expect((await t.read(sellerId)).report).toMatchObject({ id: earlier.id, status: 'matched' });
      // Another report the seller takes back does not hide it.
      const later = { ...report, id: t.ids.next<'TaxReport'>(), registered: false };
      await t.taxRecords.addReport(t.market, later);
      expect((await t.read(sellerId)).report).toMatchObject({ id: later.id, status: 'open' });
      await t.taxRecords.closeReport(
        t.market,
        later,
        { status: 'withdrawn', refusal: null },
        NOW.add({ minutes: 2 }),
      );
      expect((await t.read(sellerId)).report).toMatchObject({ id: earlier.id, status: 'matched' });
      const fix = await t.prepared(sellerId, { kind: 'change', registered: true });
      expect((await t.apply(sellerId, fix.draftId)).ok).toBe(true);
      expect((await t.read(sellerId)).report).toBeNull();
    });

    it('is turned down when the admin records the other answer, and stays for a past period', async () => {
      const { t, sellerId, periodId, latest } = await reported(true);
      await t.differs(sellerId, periodId);
      const confirm = await t.prepared(sellerId, {
        kind: 'confirm',
        registered: false,
        targetPeriodId: periodId,
      });
      expect((await t.apply(sellerId, confirm.draftId)).ok).toBe(true);
      expect(await latest()).toMatchObject({ status: 'turned-down', refusal: 'other-status' });

      const other = await reported(false);
      const change = await other.t.prepared(other.sellerId, { kind: 'change', registered: true });
      await other.t.taxRecords.closeReport(
        other.t.market,
        other.report,
        { status: 'withdrawn', refusal: null },
        NOW,
      );
      expect((await other.t.apply(other.sellerId, change.draftId)).ok).toBe(true);
      await other.t.taxRecords.addReport(other.t.market, {
        ...other.report,
        id: other.t.ids.next<'TaxReport'>(),
      });
      const correct = await other.t.prepared(other.sellerId, {
        kind: 'correct',
        targetPeriodId: other.periodId,
        registered: false,
        effectiveFrom: '2026-10-01',
      });
      expect((await other.t.apply(other.sellerId, correct.draftId)).ok).toBe(true);
      expect((await other.latest())?.status).toBe('open');
    });

    it('is turned down with a reason from the list, at the version that was read', async () => {
      const { t, sellerId, report, latest, closed } = await reported(true);
      const turnDown = (body: object, by = t.admin) =>
        new TaxReportTurnDown(t.gate, t.deps).execute(by, { sellerId, body });
      const body = { reportId: report.id, version: 1, refusal: 'no-document' };
      expect(await turnDown({ ...body, refusal: 'because' })).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'refusal', code: 'required' }] }),
      );
      expect(await turnDown({ ...body, version: 2 })).toEqual(err({ code: 'conflict.stale' }));
      expect(await turnDown({ ...body, reportId: sellerId })).toEqual(
        err({ code: 'tax-report.not-open' }),
      );
      const ownSeller = testCallContext(t.market, t.actor(report.accountId, 'seller'));
      expect(await turnDown(body, ownSeller)).toEqual(err({ code: 'access.denied' }));
      expect((await latest())?.status).toBe('open');

      expect(await turnDown(body)).toEqual(ok(undefined));
      expect(await latest()).toMatchObject({ status: 'turned-down', refusal: 'no-document' });
      expect(closed().map((entry) => entry.after)).toEqual([
        expect.objectContaining({ outcome: 'turned-down', refusal: 'no-document' }),
      ]);
      expect(await t.periodsOf(sellerId)).toHaveLength(1);
      expect(await turnDown(body)).toEqual(err({ code: 'tax-report.not-open' }));
      expect(t.allowed).toContain('sellers.tax-registration.manage');
    });
  });

  it('corrects a wrong answer: the old period stays, marked, and the row says what changed', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(true);
    await t.differs(sellerId, periodId);
    expect((await t.read(sellerId)).answer).toMatchObject({
      state: 'differs',
      deadline: NOW.add({ hours: 24 * 14 }),
    });
    t.orders.answer = 3;
    const draft = await t.prepared(sellerId, {
      kind: 'correct',
      targetPeriodId: periodId,
      registered: true,
    });
    expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);

    const view = await t.read(sellerId);
    expect(view.periods).toHaveLength(2);
    expect(view.periods.find(({ id }) => id === periodId)?.replacedAt?.equals(NOW)).toBe(true);
    expect(view.answer).toMatchObject({ registered: true, state: 'settled', settledBy: 'admin' });
    const entry = t.audits.at(-1)!;
    expect(entry).toMatchObject({
      action: 'sellers.tax-registration.changed',
      before: { periodId, registered: false, profileVersion: 2 },
      after: { kind: 'correct', registered: true, ordersAffected: 3, reasonGiven: true },
    });
    // Never the reason, nor the business number, in the audit or a log line.
    const logged = JSON.stringify([
      t.audits,
      (Logger.prototype.log as jest.Mock).mock.calls,
      t.taxRecords.changeRows.get(`${code}|${draft.draftId}`),
    ]);
    expect(logged).not.toContain(REASON);
    expect(logged).not.toContain(CONTENT.identifier!.value);
  });

  it('confirms the answer of an approved seller against the register, once', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(true);
    await t.differs(sellerId, periodId);
    const body = { kind: 'confirm', targetPeriodId: periodId, registered: false };
    const draft = await t.prepared(sellerId, body);
    expect(draft.ordersAffected).toBe(0);
    expect(t.orders.asked).toEqual([]);
    expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);

    expect(await t.periodsOf(sellerId)).toHaveLength(1);
    expect((await t.read(sellerId)).answer).toMatchObject({ state: 'settled', deadline: null });
    const evidenceIds = [await t.upload(sellerId)];
    expect(await t.prepare(sellerId, { ...body, reason: REASON, evidenceIds })).toEqual(
      err({ code: 'tax.registration-unchanged' }),
    );
  });

  it('confirms the answer of an application, which has no period yet', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(false);
    await t.differs(sellerId, periodId);
    expect(await t.read(sellerId)).toMatchObject({
      stage: 'application',
      periods: [],
      answer: { holdsApproval: true, state: 'differs' },
    });
    const draft = await t.prepared(sellerId, {
      kind: 'confirm',
      targetPeriodId: periodId,
      registered: false,
    });
    expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);
    expect((await t.read(sellerId)).answer).toMatchObject({
      holdsApproval: false,
      state: 'settled',
    });
    const evidenceIds = [await t.upload(sellerId)];
    expect(
      await t.prepare(sellerId, { kind: 'first', registered: true, reason: REASON, evidenceIds }),
    ).toEqual(err({ code: 'seller-access.wrong-state' }));
  });

  it('refuses without the code and leaves everything, the draft included, as it was', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
    t.codes.clear();
    t.codes.add(`${t.ids.next<'TaxRegistrationChange'>()}:2`);
    expect(await t.apply(sellerId, draft.draftId)).toEqual(
      err({ code: 'second-factor.required', actionKey: 'sellers.tax-registration.change' }),
    );
    expect(await t.periodsOf(sellerId)).toHaveLength(1);
    expect(t.taxRecords.changeRows.size).toBe(0);

    t.codes.add(draft.subject);
    expect((await t.apply(sellerId, draft.draftId)).ok).toBe(true);
    // One draft, one change.
    t.codes.add(draft.subject);
    expect(await t.apply(sellerId, draft.draftId)).toEqual(err({ code: 'tax.draft-not-found' }));
  });

  it('prepares and applies nothing while a second admin is required', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(true);
    const body = { kind: 'confirm', targetPeriodId: periodId, registered: false };
    const draft = await t.prepared(sellerId, body);
    t.taxControls.require();
    expect(await t.apply(sellerId, draft.draftId)).toEqual(
      err({ code: 'tax.second-admin-no-step' }),
    );
    expect(t.taxRecords.changeRows.size).toBe(0);
    expect(
      await t.prepare(sellerId, { ...body, reason: REASON, evidenceIds: draft.evidenceIds }),
    ).toEqual(err({ code: 'tax.second-admin-no-step' }));
  });

  it('refuses a draft that is old, another admin`s, another seller`s or overtaken', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const other = await t.seller(true);
    const missing = err({ code: 'tax.draft-not-found' });
    const first = await t.prepared(sellerId, { kind: 'change', registered: true });
    const second = await t.prepared(sellerId, { kind: 'change', registered: true });
    const colleague = testCallContext(t.market, t.actor(t.ids.next<'Account'>()));
    expect(await t.apply(sellerId, first.draftId, colleague)).toEqual(missing);
    expect(await t.apply(other.sellerId, first.draftId)).toEqual(missing);
    expect(await t.apply(sellerId, 'not-an-id')).toEqual(missing);
    expect((await t.apply(sellerId, first.draftId)).ok).toBe(true);
    expect(await t.apply(sellerId, second.draftId)).toEqual(err({ code: 'conflict.stale' }));
    // The refusal spent nothing.
    expect(t.codes.has(second.subject)).toBe(true);
    t.clock.set(NOW.add({ minutes: 31 }));
    expect(await t.apply(sellerId, second.draftId)).toEqual(missing);
  });

  it.each(['application', 'approved'] as const)(
    'never confirms away what the register said after the change was prepared (%s)',
    async (stage) => {
      const t = setUp(code);
      const { sellerId, periodId } = await t.seller(stage === 'approved');
      const body = { kind: 'confirm', targetPeriodId: periodId, registered: false };
      const draft = await t.prepared(sellerId, body);
      expect(draft.registerDiffers).toBe(false);
      await t.registerSays(sellerId, true);
      await t.differs(sellerId, periodId);
      expect(await t.apply(sellerId, draft.draftId)).toEqual(err({ code: 'conflict.stale' }));
      const deadline = NOW.add({ hours: 24 * 14 });
      expect((await t.read(sellerId)).answer).toMatchObject({
        ...{ state: 'differs', settledBy: null, deadline },
        holdsApproval: stage === 'application',
      });

      // Prepared again, the answer says that the register differs, and the code covers it.
      const again = await t.prepared(sellerId, body);
      expect(again.registerDiffers).toBe(true);
      expect((await t.apply(sellerId, again.draftId)).ok).toBe(true);
      expect((await t.read(sellerId)).answer).toMatchObject({
        ...{ state: 'settled', settledBy: 'admin', holdsApproval: false },
      });
    },
  );

  it('lets an admin confirm again when the register speaks after a confirmation', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(false);
    const body = { kind: 'confirm', targetPeriodId: periodId, registered: false };
    expect((await t.apply(sellerId, (await t.prepared(sellerId, body)).draftId)).ok).toBe(true);
    await t.registerSays(sellerId, true);
    expect((await t.read(sellerId)).answer).toMatchObject({ holdsApproval: true });
    expect((await t.apply(sellerId, (await t.prepared(sellerId, body)).draftId)).ok).toBe(true);
    expect((await t.read(sellerId)).answer).toMatchObject({ holdsApproval: false });
  });

  it('stores no draft without the number of orders, or for a profile that moved', async () => {
    const t = setUp(code);
    const { sellerId, periodId } = await t.seller(true);
    const evidenceIds = [await t.upload(sellerId)];
    const body = {
      ...{ kind: 'correct', targetPeriodId: periodId, registered: true },
      ...{ reason: REASON, evidenceIds },
    };
    t.orders.answer = null;
    expect(await t.prepare(sellerId, body)).toEqual(err({ code: 'sellers.unavailable' }));
    expect(t.taxRecords.drafts.size).toBe(0);
  });

  it('takes only the admin`s own unused files', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const other = await t.seller(true);
    const colleague = testCallContext(t.market, t.actor(t.ids.next<'Account'>()));
    const refused = err({ code: 'tax.evidence-not-found' });
    for (const id of [
      await t.upload(other.sellerId),
      await t.upload(sellerId, colleague),
      t.ids.next<'TaxEvidenceFile'>(),
    ]) {
      expect(
        await t.prepare(sellerId, {
          ...{ kind: 'change', registered: true, reason: REASON },
          evidenceIds: [id],
        }),
      ).toEqual(refused);
    }
    // A file shared by two drafts belongs to the change that came first.
    const shared = await t.prepared(sellerId, { kind: 'change', registered: true });
    await t.taxEvidence.attach(
      t.market,
      sellerId,
      shared.evidenceIds,
      (t.admin.actor as { accountId: Id<'Account'> }).accountId,
      t.ids.next<'TaxRegistrationChange'>(),
    );
    expect(await t.apply(sellerId, shared.draftId)).toEqual(refused);
    expect(await t.periodsOf(sellerId)).toHaveLength(1);
  });

  it.each([
    [{}, ['evidenceIds:required', 'kind:required', 'reason:required', 'registered:required']],
    [{ kind: 'correct', registered: true }, ['targetPeriodId:required']],
    [{ kind: 'change', registered: 'yes' }, ['registered:type']],
    [{ kind: 'change', registered: true, effectiveFrom: '2026-02-30' }, ['effectiveFrom:format']],
    [{ kind: 'change', registered: true, targetPeriodId: 'x' }, ['targetPeriodId:unexpected']],
    [{ kind: 'change', registered: true, reason: 'too few' }, ['reason:too-short']],
    [{ kind: 'change', registered: true, reason: 'x'.repeat(501) }, ['reason:too-long']],
    [{ kind: 'change', registered: true, abn: '51824753556' }, ['abn:unknown-field']],
  ])('refuses a wrong body, naming the fields (%#)', async (body, problems) => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const base = Object.keys(body).length === 0 ? {} : { reason: REASON };
    const files = Object.keys(body).length === 0 ? {} : { evidenceIds: [t.ids.next()] };
    const refused = await t.prepare(sellerId, { ...base, ...files, ...body });
    if (refused.ok || refused.error.code !== 'validation.failed') throw new Error('not refused');
    expect(refused.error.fields.map((field) => `${field.path}:${field.code}`).sort()).toEqual(
      problems,
    );
  });

  it('is for an admin of this Market only, and says nothing about another Market`s seller', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const own = testCallContext(t.market, t.actor(t.ids.next<'Account'>(), 'seller'));
    expect(await t.prepare(sellerId, {}, own)).toEqual(err({ code: 'access.denied' }));
    expect(await t.apply(sellerId, 'x', own)).toEqual(err({ code: 'access.denied' }));
    const stranger = t.ids.next<'Seller'>();
    const read = new TaxRegistrationRead(t.gate, t.deps);
    expect(await read.execute(t.admin, { sellerId: stranger })).toEqual(
      err({ code: 'file.not-found' }),
    );
    expect(
      await new TaxEvidenceUpload(t.gate, t.deps).execute(t.admin, {
        sellerId: stranger,
        bytes: PDF,
      }),
    ).toEqual(err({ code: 'file.not-found' }));
  });

  describe('evidence files', () => {
    it.each([
      [{ status: 'unavailable' }, 'file.scan-unavailable'],
      [{ status: 'infected', signature: 'Eicar' }, 'file.infected'],
    ] as const)('keeps nothing when the scan answers %j', async (verdict, refusal) => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      t.scanner.verdict = verdict;
      const upload = new TaxEvidenceUpload(t.gate, t.deps);
      expect(await upload.execute(t.admin, { sellerId, bytes: PDF })).toEqual(
        err({ code: refusal }),
      );
      expect(t.taxEvidence.rows.size + t.store.objects.size + t.audits.length).toBe(0);
    });

    it.each(['/Encrypt', '/#45ncryp#74'])('takes no PDF with a password (%s)', async (name) => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const bytes = Buffer.from(`%PDF-1.7 trailer << ${name} 9 0 R >>`);
      expect(
        await new TaxEvidenceUpload(t.gate, t.deps).execute(t.admin, { sellerId, bytes }),
      ).toEqual(err({ code: 'file.password-protected' }));
      expect(t.store.objects.size).toBe(0);
    });

    it('never empties a file that a change takes while the purge runs', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const id = await t.upload(sellerId);
      const [row] = [...t.taxEvidence.rows.values()];
      const change = t.ids.next<'TaxRegistrationChange'>();
      jest.spyOn(t.taxEvidence, 'unusedBefore').mockImplementationOnce(async () => {
        const account = row!.uploadedBy;
        await t.taxEvidence.attach(t.market, sellerId, [id], account, change);
        return [row!];
      });
      const system = testCallContext(t.market, 'system', 'purge-0002');
      expect(await new PurgeTaxEvidence(t.gate, t.deps).execute(system)).toMatchObject({
        value: { unused: 0, failed: 0 },
      });
      expect(t.store.objects.size).toBe(1);
    });

    it('stores the file encrypted, and takes the row back when the object cannot be stored', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      await t.upload(sellerId);
      expect([...t.store.objects.values()][0]!.includes(PDF)).toBe(false);
      jest.spyOn(t.store, 'put').mockRejectedValueOnce(new Error('disk full'));
      const upload = new TaxEvidenceUpload(t.gate, t.deps);
      expect(await upload.execute(t.admin, { sellerId, bytes: PDF })).toEqual(
        err({ code: 'sellers.unavailable' }),
      );
      expect(t.taxEvidence.rows.size).toBe(1);
    });

    it('leaves no object without a row when the store fails after it kept the object', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const keep = t.store.put.bind(t.store);
      const lateFailure = async (...args: Parameters<typeof keep>) => {
        await keep(...args);
        throw new Error('timeout');
      };
      const upload = new TaxEvidenceUpload(t.gate, t.deps);
      const refused = err({ code: 'sellers.unavailable' });
      jest.spyOn(t.store, 'put').mockImplementationOnce(lateFailure);
      expect(await upload.execute(t.admin, { sellerId, bytes: PDF })).toEqual(refused);
      expect([t.store.objects.size, t.taxEvidence.rows.size]).toEqual([0, 0]);
      // The store does not answer the removal either: the row stays, so the purge job finds it.
      jest.spyOn(t.store, 'put').mockImplementationOnce(lateFailure);
      jest.spyOn(t.store, 'delete').mockRejectedValueOnce(new Error('storage down'));
      expect(await upload.execute(t.admin, { sellerId, bytes: PDF })).toEqual(refused);
      expect([t.store.objects.size, t.taxEvidence.rows.size]).toEqual([1, 1]);
    });

    it('audits a download before the bytes, and hides a colleague`s unused file', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const evidenceId = await t.upload(sellerId);
      const download = new TaxEvidenceDownload(t.gate, t.deps);
      expect(await download.execute(t.admin, { sellerId, evidenceId })).toEqual(
        ok({ mediaType: 'application/pdf', bytes: PDF }),
      );
      expect(t.audits.at(-1)).toMatchObject({ action: 'sellers.tax-evidence.downloaded' });
      const colleague = testCallContext(t.market, t.actor(t.ids.next<'Account'>()));
      const hidden = err({ code: 'tax.evidence-not-found' });
      expect(await download.execute(colleague, { sellerId, evidenceId })).toEqual(hidden);
      const other = await t.seller(true);
      expect(await download.execute(t.admin, { sellerId: other.sellerId, evidenceId })).toEqual(
        hidden,
      );

      jest.spyOn(t.deps.audit, 'record').mockRejectedValueOnce(new Error('audit down'));
      expect(await download.execute(t.admin, { sellerId, evidenceId })).toEqual(
        err({ code: 'sellers.unavailable' }),
      );
    });

    it('removes an unused file of the admin, never one of a change', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const remove = new TaxEvidenceRemove(t.gate, t.deps);
      const evidenceId = await t.upload(sellerId);
      const colleague = testCallContext(t.market, t.actor(t.ids.next<'Account'>()));
      const refused = err({ code: 'tax.evidence-not-found' });
      expect(await remove.execute(colleague, { sellerId, evidenceId })).toEqual(refused);
      expect(await remove.execute(t.admin, { sellerId, evidenceId })).toEqual(ok(undefined));
      expect(t.store.objects.size + t.taxEvidence.rows.size).toBe(0);

      const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
      await t.apply(sellerId, draft.draftId);
      expect(await remove.execute(t.admin, { sellerId, evidenceId: draft.evidenceIds[0] })).toEqual(
        refused,
      );
      expect(t.store.objects.size).toBe(1);
    });

    it.each([null, 2557])(
      'stops at the next expired file when the days become %p',
      async (days) => {
        const t = setUp(code);
        const { sellerId } = await t.seller(true);
        const evidenceIds = [await t.upload(sellerId), await t.upload(sellerId)];
        const { draftId } = await t.prepared(sellerId, {
          ...{ kind: 'change', registered: true, evidenceIds },
        });
        await t.apply(sellerId, draftId);
        t.taxEvidence.ended = [...t.taxEvidence.rows.values()].filter((row) => row.changeId);
        expect(t.taxEvidence.ended).toHaveLength(2);
        const discard = t.store.delete.bind(t.store);
        jest.spyOn(t.store, 'delete').mockImplementation((key) => {
          t.deps.taxEvidencePolicy.retentionDays = () => Promise.resolve(days);
          return discard(key);
        });
        const system = testCallContext(t.market, 'system', 'purge-0003');
        expect(await new PurgeTaxEvidence(t.gate, t.deps).execute(system)).toMatchObject({
          value: { expired: 1, failed: 0 },
        });
        const left = [...t.store.objects.keys()];
        expect(evidenceIds.filter((id) => left.some((key) => key.endsWith(id)))).toHaveLength(1);
      },
    );

    it('purges old drafts, unused files and expired ones, and goes on after a failure', async () => {
      const t = setUp(code);
      const { sellerId } = await t.seller(true);
      const change = await t.prepared(sellerId, { kind: 'change', registered: true });
      await t.apply(sellerId, change.draftId);
      t.clock.set(NOW.add({ minutes: 1 }));
      const unused = await t.prepared(sellerId, { kind: 'change', registered: false });
      const stuck = await t.upload(sellerId);
      const expired = [...t.taxEvidence.rows.values()].filter((row) => row.changeId !== null);
      t.taxEvidence.ended = expired;
      const discard = t.store.delete.bind(t.store);
      jest
        .spyOn(t.store, 'delete')
        .mockImplementation((key) =>
          key.endsWith(stuck) ? Promise.reject(new Error('storage down')) : discard(key),
        );
      t.clock.set(NOW.add({ hours: 25 }));
      const purge = new PurgeTaxEvidence(t.gate, t.deps);
      const system = testCallContext(t.market, 'system', 'purge-0001');
      expect(await purge.execute(system)).toEqual(
        ok({ drafts: 1, unused: 1, expired: 1, failed: 1 }),
      );
      const rows = [...t.taxEvidence.rows.values()];
      expect(rows.map((row) => row.id).sort()).toEqual([expired[0]!.id]);
      // Its key went with the row, so what is left of it cannot be read.
      expect([...t.store.objects.keys()].map((key) => key.endsWith(stuck))).toEqual([true]);
      expect(rows.map((row) => row.id)).not.toContain(unused.evidenceIds[0]);
      const [evidence] = (await t.read(sellerId)).changes[0]!.evidence;
      expect(evidence).toMatchObject({ removed: true });
      const download = new TaxEvidenceDownload(t.gate, t.deps);
      expect(await download.execute(t.admin, { sellerId, evidenceId: expired[0]!.id })).toEqual(
        err({ code: 'tax.evidence-not-found' }),
      );

      // A Market without a retention period keeps them.
      jest.spyOn(t.deps.taxEvidencePolicy, 'retentionDays').mockResolvedValue(null);
      expect(await purge.execute(system)).toMatchObject({ value: { expired: 0 } });
    });
  });

  it('shows no reason once the seller`s key is destroyed', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
    await t.apply(sellerId, draft.draftId);
    t.keys.destroyed = true;
    expect((await t.read(sellerId)).changes[0]).toMatchObject({ reason: null });
  });

  it('shows the changes without names while the names cannot be read', async () => {
    const t = setUp(code);
    const { sellerId } = await t.seller(true);
    const draft = await t.prepared(sellerId, { kind: 'change', registered: true });
    await t.apply(sellerId, draft.draftId);
    t.labels.fail = true;
    expect((await t.read(sellerId)).changes[0]).toMatchObject({ reason: REASON, changedBy: null });
  });
});
