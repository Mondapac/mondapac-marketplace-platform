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
import {
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
  InMemoryTaxProfiles,
} from '../../../../../test/support/sellers-register-fakes';
import {
  FakeAccess,
  FakeChangeNoteCipher,
  FakeDecider,
  FakeSealer,
  InMemoryChangesRequests,
  InMemoryClaims,
  InMemoryFiles,
  InMemoryFlags,
  InMemoryReviewChecks,
  InMemoryRevisions,
  InMemorySlugs,
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { newPendingRevision, type BusinessFileContent } from '../../domain/business-file-revision';
import type { SubmittedTaxAnswer } from '../../domain/tax-answer';
import { identifierIndexKeyOf } from '../../domain/business-identifier';
import { registerCheckAfter } from '../../domain/register-check';
import { SellerFile } from '../../domain/seller-file';
import { parseStoreName } from '../../domain/store-name';
import type { ShopSlug } from '../../domain/shop-slug';
import type { RegisterLookupSettings } from '../ports/register-lookup-policy';
import {
  CONNECTION_WAIT_MS,
  DEFAULT_UNIT_TIMEOUT_MS,
  UNIT_ATTEMPTS,
} from '../../../../platform/unit-of-work/unit-of-work';
import { DECISION_CALL_DEADLINE_MS, RECONCILE_AFTER } from '../../domain/decision-intent';
import type { SellerBusinessActivityRepository } from '../ports/seller-business-activity.repository';
import type {
  ActivityAssignment,
  StoredActivityAssignment,
} from '../../domain/seller-business-activities';
import type { ReviewDecisionDependencies } from '../review/decision-request';
import type {
  ActivityReviewChecklist,
  BusinessActivityChecklists,
} from '../ports/business-activity-directory';
import { CloseDecision } from './close-decision.use-case';
import { ReconcileDecisions } from './reconcile-decisions.use-case';
import { ReviewApprove } from './review-approve.use-case';
import { ReviewRecordManualCheck } from './review-record-manual-check.use-case';
import { ReviewReject } from './review-reject.use-case';
import { ReviewRequestChanges } from './review-request-changes.use-case';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';
import { InMemoryTaxRegistrations } from '../../../../../test/support/sellers-tax-registration-fakes';
import { FakeTaxControls } from '../../../../../test/support/tax-controls-fakes';
import { newStanding, standingAfterConfirmation } from '../../domain/tax-registration-standing';

// The reviewer's decision of slice 7a-decide (sellers design 3.1, 3.4, 3.6, 7.3; AC 10, 21, 22, 31,
// 32), on both Market fixtures, in memory: the two units around the call into `identity`, the
// register guard, the identifier claim, and the two paths that finish a decision whose request
// died (the event handler and the reconciliation job), including their interleavings (Hassan M3).
// PostgreSQL (the row lock, the partial indexes, the CHECKs) is covered by the db specs.

/** Which sellers carry a main business activity; the rest of the port is not used by a decision. */
/** Review checklists by activity id (business activities v2, phase 5); `down` answers unavailable. */
class FakeChecklists implements BusinessActivityChecklists {
  readonly lists = new Map<string, ActivityReviewChecklist>();
  down = false;
  checklistsOf(_context: CallContext, activityIds: readonly Id<'BusinessActivity'>[]) {
    if (this.down) {
      return Promise.resolve(err({ code: 'business-activity-directory.unavailable' } as const));
    }
    const found = new Map<Id<'BusinessActivity'>, ActivityReviewChecklist>();
    for (const id of activityIds) {
      const list = this.lists.get(id);
      if (list !== undefined) found.set(id, list);
    }
    return Promise.resolve(ok(found));
  }
}

class FakeActivities {
  readonly held = new Map<string, StoredActivityAssignment>();
  /** Called after each read: lets a test change the assignment between two reads. */
  afterFind: (() => void) | null = null;
  find(_market: unknown, sellerIds: readonly Id<'Seller'>[]) {
    const found = new Map<Id<'Seller'>, StoredActivityAssignment>();
    for (const id of sellerIds) {
      const row = this.held.get(id);
      if (row !== undefined) found.set(id, row);
    }
    this.afterFind?.();
    return Promise.resolve(found);
  }
  readonly changes: { reason: string; by: string; before: unknown; after: unknown }[] = [];
  snapshot() {
    const held = new Map(this.held);
    const length = this.changes.length;
    return () => {
      this.held.clear();
      for (const [id, row] of held) this.held.set(id, row);
      this.changes.length = length;
    };
  }
  lock() {
    return Promise.resolve(true);
  }
  replace(_market: unknown, sellerId: Id<'Seller'>, next: ActivityAssignment) {
    this.held.set(sellerId, {
      mainActivityId: next.mainActivityId,
      extraActivityIds: next.extraActivityIds,
    });
    return Promise.resolve();
  }
  appendChange(
    _market: unknown,
    entry: { reason: string; by: string; before: unknown; after: unknown },
  ) {
    this.changes.push(entry);
    return Promise.resolve();
  }
}

const START = Temporal.Instant.from('2026-10-10T10:00:00Z');
/** The seller's answer in the submission: registered since July 2024 (ADR-0071 decision 4). */
const REGISTERED: SubmittedTaxAnswer = {
  registered: true,
  effectiveFrom: Temporal.PlainDate.from('2024-07-01'),
  zone: 'Australia/Brisbane',
};
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const REASON = 'The licence number does not match';

const CONFIGURED: RegisterLookupSettings = {
  kind: 'configured',
  adapter: 'fake',
  maxResultAgeDays: 30,
  perAccountLimit: 5,
  perOriginLimit: 30,
  marketDailyBudget: 1000,
  legalSuffixes: [],
  showsRegisteredName: false,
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
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    this.rows.push(entry);
    return Promise.resolve();
  }
}

describe.each(['AU', 'ZZ'] as const)('the reviewer decision in Market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  let clock: FixedClock;
  let ids: SequenceIdGenerator;
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let claims: InMemoryClaims;
  let flags: InMemoryFlags;
  let taxProfiles: InMemoryTaxProfiles;
  let taxRecords: InMemoryTaxRegistrations;
  let taxControls: FakeTaxControls;
  let outbox: RecordingOutbox;
  let slugs: InMemorySlugs;
  let reviewChecks: InMemoryReviewChecks;
  let registerChecks: InMemoryRegisterChecks;
  let access: FakeAccess;
  let decider: FakeDecider;
  let audit: RecordingAudit;
  let changesRequests: InMemoryChangesRequests;
  let noteCipher: FakeChangeNoteCipher;
  let policy: FixedRegisterLookupPolicy;
  let activities: FakeActivities;
  let checklists: FakeChecklists;
  let asked: Map<string, ActivityAssignment>;
  let deps: ReviewDecisionDependencies;
  // The area the revision's postcode falls in now (ADR-0060 decision 7), and the lock modes taken.
  let areaNow: { code: string } | null;
  let areaLocks: string[];
  let sellerId: Id<'Seller'>;
  let revisionId: Id<'BusinessFileRevision'>;
  const index = identifierIndexKeyOf(new Uint8Array(32).fill(9));
  const indexKey = Buffer.from(index).toString('hex');

  const gate = () => createUseCaseGate(markets, admitAll);
  const approve = () => new ReviewApprove(gate(), deps);
  const reject = () => new ReviewReject(gate(), deps);
  const requestChanges = () =>
    new ReviewRequestChanges(gate(), {
      unitOfWork: deps.unitOfWork,
      files,
      revisions,
      changesRequests,
      noteCipher,
      accessReader: access,
      audit,
      outbox,
      clock,
    });
  const closeDecision = () => new CloseDecision(gate(), deps);
  const reconcile = () => new ReconcileDecisions(gate(), deps);
  const manualCheck = () =>
    new ReviewRecordManualCheck(gate(), {
      unitOfWork: deps.unitOfWork,
      files,
      revisions,
      reviewChecks,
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
  const system = (): CallContext => testCallContext(market, 'system', 'reconcile-0001');
  let deliveries = 0;
  const delivery = () => ({
    eventId: `0199eeee-0000-7000-8000-${String(++deliveries).padStart(12, '0')}` as Id<'event'>,
    subscriber: 'sellers.close-decision-approved',
    attempt: 1,
  });

  /** A seller with a submitted onboarding revision N (pending) and a held, unpublished slug. */
  async function submittedSeller(taxRegistration: SubmittedTaxAnswer | null = REGISTERED): Promise<{
    sellerId: Id<'Seller'>;
    revisionId: Id<'BusinessFileRevision'>;
  }> {
    const seller = ids.next<'Seller'>();
    const created = SellerFile.create({
      sellerId: seller,
      marketId: market.marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: START,
    });
    const storeName = parseStoreName(CONTENT.storeName);
    if (!storeName.ok) throw new Error('store name');
    files.add(
      SellerFile.restore({
        ...created.state,
        draft: { ...created.state.draft, storeName: storeName.value },
      }),
    );
    const sealed = await new FakeSealer().seal(market, seller, CONTENT);
    if (!sealed.ok) throw new Error('seal failed');
    const revision = newPendingRevision({
      id: ids.next<'BusinessFileRevision'>(),
      sellerId: seller,
      kind: 'onboarding',
      revisionNo: 1,
      authorKind: 'seller',
      authorAccountId: ids.next<'Account'>(),
      snapshot: {
        operatingTimezone: 'Australia/Brisbane',
        serviceAreaCode: 'area-1',
        addressTimezone: 'Australia/Brisbane',
        identifierIndex: index,
        businessNameFromRegister: false,
        taxRegistration,
      },
      contentHash: sealed.value.contentHash,
      register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
      operatingPostcode: '4109',
      agreement: TEST_AGREEMENT,
      reviewDueAt: null,
      now: START,
    });
    await revisions.add(market, revision, sealed.value);
    await slugs.hold(market, { sellerId: seller, slug: `shop-${seller.slice(-6)}` as ShopSlug });
    access.set(seller, 'pending');
    taxProfiles.addEmpty(market, seller);
    activities.held.set(seller, {
      mainActivityId: 'activity-main' as StoredActivityAssignment['mainActivityId'],
      extraActivityIds: [],
    });
    return { sellerId: seller, revisionId: revision.id };
  }

  /** A fresh active register result for the identifier, obtained after the submission. */
  function activeCheck(seller: Id<'Seller'>) {
    registerChecks.rows.set(
      `${market.marketId}|${seller}|${indexKey}`,
      registerCheckAfter(
        null,
        'active',
        [],
        START.add({ minutes: 1 }),
        { kind: 'reviewer', accountId: ids.next<'Account'>() },
        1,
      ),
    );
  }

  const stateOf = (seller: Id<'Seller'>) => files.stored.get(`${market.marketId}|${seller}`)!;
  const statusOf = async (seller: Id<'Seller'>, revision: Id<'BusinessFileRevision'>) =>
    (await revisions.findById(market, seller, revision))?.status;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    clock = new FixedClock(START.add({ minutes: 10 }));
    ids = new SequenceIdGenerator(clock);
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    claims = new InMemoryClaims();
    flags = new InMemoryFlags();
    taxProfiles = new InMemoryTaxProfiles();
    taxRecords = new InMemoryTaxRegistrations(taxProfiles);
    taxControls = new FakeTaxControls();
    outbox = new RecordingOutbox();
    slugs = new InMemorySlugs();
    reviewChecks = new InMemoryReviewChecks();
    registerChecks = new InMemoryRegisterChecks();
    access = new FakeAccess();
    decider = new FakeDecider();
    audit = new RecordingAudit();
    changesRequests = new InMemoryChangesRequests();
    noteCipher = new FakeChangeNoteCipher();
    activities = new FakeActivities();
    checklists = new FakeChecklists();
    asked = new Map();
    policy = new FixedRegisterLookupPolicy({ [code]: CONFIGURED });
    areaNow = { code: 'area-1' };
    areaLocks = [];
    deps = {
      unitOfWork: new TransactionalUnitOfWork([
        files,
        revisions,
        claims,
        flags,
        slugs,
        taxProfiles,
        taxRecords,
        outbox,
        reviewChecks,
        activities,
        changesRequests,
      ]),
      accessReader: access,
      decider,
      registerChecks,
      registerPolicy: policy,
      reviewChecks,
      businessActivities: activities as unknown as SellerBusinessActivityRepository,
      activityRequests: {
        find: (_market, seller) => {
          const set = asked.get(seller);
          return Promise.resolve(set === undefined ? null : { ...set, requestedAt: START });
        },
        save: () => Promise.reject(new Error('a decision writes no request')),
      },
      audit,
      activityChecklists: checklists,
      areas: {
        areaFor: () =>
          Promise.resolve(
            areaNow === null ? null : { code: areaNow.code, sellerOnboardingEnabled: true },
          ),
        lookup: () => Promise.reject(new Error('a decision reads one postcode')),
      },
      serviceAreaLock: {
        lock: (_market, mode) => {
          areaLocks.push(mode);
          return Promise.resolve();
        },
      },
      files,
      revisions,
      claims,
      flags,
      slugs,
      taxProfiles,
      taxRecords,
      taxControls,
      outbox,
      ids,
      clock,
    };
    ({ sellerId, revisionId } = await submittedSeller());
  });
  afterEach(() => jest.restoreAllMocks());

  describe('approve', () => {
    it('refuses to approve a seller with no main business activity, and decides nothing', async () => {
      activeCheck(sellerId);
      activities.held.delete(sellerId);

      const result = await approve().execute(admin(), { sellerId, revisionId });

      expect(result).toEqual({ ok: false, error: { code: 'review.activity-required' } });
      expect(decider.calls).toHaveLength(0);
      expect(await statusOf(sellerId, revisionId)).toBe('pending');

      activities.held.set(sellerId, {
        mainActivityId: 'activity-main' as StoredActivityAssignment['mainActivityId'],
        extraActivityIds: [],
      });
      const again = await approve().execute(admin(), { sellerId, revisionId });
      expect(again.ok && again.value.decision).toBe('approved');
    });

    describe('the activities the seller asked for', () => {
      const MAIN = '01990000-0000-7000-8000-00000000ac01' as Id<'BusinessActivity'>;
      const EXTRA = '01990000-0000-7000-8000-00000000ac02' as Id<'BusinessActivity'>;
      const ITEM = '01990000-0000-7000-8000-00000000c00a' as Id<'ActivityChecklistItem'>;
      const wanted = { mainActivityId: MAIN, extraActivityIds: [EXTRA] };
      const list = (active: boolean, items: ActivityReviewChecklist['items'] = []) => ({
        code: 'c',
        name: 'Name',
        active,
        items,
      });
      const approveWith = (body: Record<string, unknown>, reviewer = admin()) =>
        approve().execute(reviewer, { sellerId, revisionId, ...body });

      beforeEach(() => {
        activeCheck(sellerId);
        activities.held.delete(sellerId);
        asked.set(sellerId, wanted);
        checklists.lists.set(MAIN, list(true, [{ id: ITEM, text: 'Licence seen' }]));
        checklists.lists.set(EXTRA, list(true));
      });

      it('assigns them with the approval, in the reviewer name, once their items are ticked', async () => {
        expect(await approveWith({ requestedActivities: wanted })).toEqual({
          ok: false,
          error: { code: 'review.checklist-incomplete', missing: [ITEM] },
        });
        expect(activities.held.has(sellerId)).toBe(false);

        const reviewer = admin();
        const by = (reviewer.actor as { readonly accountId: Id<'Account'> }).accountId;
        const body = { requestedActivities: wanted, checklistItemIds: [ITEM] };
        const result = await approveWith(body, reviewer);

        expect(result.ok && result.value.decision).toBe('approved');
        expect(activities.held.get(sellerId)).toEqual(wanted);
        expect(activities.changes).toEqual([
          expect.objectContaining({
            by,
            reason: 'Asked for by the seller, applied at approval',
            before: { mainActivityId: null, extraActivityIds: [] },
            after: wanted,
          }),
        ]);
        expect(audit.rows).toHaveLength(1);
      });

      it('refuses an approval that does not name them, and one for a seller that asked for none', async () => {
        const required = { ok: false, error: { code: 'review.activity-required' } };
        expect(await approveWith({})).toEqual(required);
        asked.delete(sellerId);
        expect(await approveWith({})).toEqual(required);
        expect(
          await approveWith({ requestedActivities: wanted, checklistItemIds: [ITEM] }),
        ).toEqual({ ok: false, error: { code: 'review.checklist-changed' } });
        expect(decider.calls).toHaveLength(0);
      });

      it('refuses a stale page: the seller asks for another set now, or carries one', async () => {
        const changed = { ok: false, error: { code: 'review.checklist-changed' } };
        const body = { requestedActivities: wanted, checklistItemIds: [ITEM] };
        asked.set(sellerId, { mainActivityId: MAIN, extraActivityIds: [] });
        expect(await approveWith(body)).toEqual(changed);

        asked.set(sellerId, wanted);
        activities.held.set(sellerId, { mainActivityId: EXTRA, extraActivityIds: [] });
        expect(await approveWith(body)).toEqual(changed);

        // An admin sets one between the two units.
        activities.held.delete(sellerId);
        activities.afterFind = () => {
          activities.afterFind = null;
          activities.held.set(sellerId, { mainActivityId: EXTRA, extraActivityIds: [] });
        };
        expect(await approveWith(body)).toEqual(changed);
        expect(activities.changes).toHaveLength(0);
        expect(decider.calls).toHaveLength(0);
      });

      it('approves on a retry of the same request after identity refused', async () => {
        const body = { requestedActivities: wanted, checklistItemIds: [ITEM] };
        decider.script.push('seller-access.owner-unverified');
        expect(await approveWith(body)).toEqual({
          ok: false,
          error: { code: 'seller-access.owner-unverified' },
        });
        expect(await approveWith(body)).toMatchObject({ ok: true });
        // Assigned by the first attempt, once.
        expect(activities.changes).toHaveLength(1);
        expect(audit.rows).toHaveLength(1);
      });

      it('refuses that retry when the seller asks for another set by then', async () => {
        const body = { requestedActivities: wanted, checklistItemIds: [ITEM] };
        decider.script.push('seller-access.owner-unverified');
        expect((await approveWith(body)).ok).toBe(false);
        asked.set(sellerId, { mainActivityId: MAIN, extraActivityIds: [] });
        expect(await approveWith(body)).toEqual({
          ok: false,
          error: { code: 'review.checklist-changed' },
        });
        expect(decider.calls).toHaveLength(1);
      });

      it('assigns no activity that is not active any more', async () => {
        checklists.lists.set(EXTRA, list(false));
        expect(
          await approveWith({ requestedActivities: wanted, checklistItemIds: [ITEM] }),
        ).toEqual({ ok: false, error: { code: 'review.activity-required' } });
        expect(activities.held.has(sellerId)).toBe(false);
      });

      it('leaves nothing assigned when the register blocks the approval', async () => {
        registerChecks.rows.clear();
        const result = await approveWith({
          requestedActivities: wanted,
          checklistItemIds: [ITEM],
        });
        expect(!result.ok && result.error.code).toBe('review.manual-register-check-required');
        expect(activities.held.has(sellerId)).toBe(false);
        expect(audit.rows).toHaveLength(0);
      });

      it('names the field of a malformed set, and takes none on a reject', async () => {
        const bad = await approveWith({ requestedActivities: { mainActivityId: 'x' } });
        expect(bad).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [
              { path: 'requestedActivities.mainActivityId', code: 'format' },
              { path: 'requestedActivities.extraActivityIds', code: 'required' },
            ],
          },
        });
        const input = { sellerId, revisionId, reason: REASON, requestedActivities: wanted };
        expect(await reject().execute(admin(), input)).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'requestedActivities', code: 'type' }],
          },
        });
      });
    });

    describe('review checklist (business activities v2, phase 5)', () => {
      const ITEM_A = '01990000-0000-7000-8000-00000000c00a' as Id<'ActivityChecklistItem'>;
      const ITEM_B = '01990000-0000-7000-8000-00000000c00b' as Id<'ActivityChecklistItem'>;
      const ITEM_X = '01990000-0000-7000-8000-00000000c00f' as Id<'ActivityChecklistItem'>;
      const list = (items: Id<'ActivityChecklistItem'>[]): ActivityReviewChecklist => ({
        code: 'c',
        name: 'Name',
        active: true,
        items: items.map((id) => ({ id, text: `Check ${id.slice(-1)}` })),
      });

      beforeEach(() => {
        activeCheck(sellerId);
        activities.held.set(sellerId, {
          mainActivityId: 'activity-main' as StoredActivityAssignment['mainActivityId'],
          extraActivityIds: ['activity-extra' as Id<'BusinessActivity'>],
        });
        checklists.lists.set('activity-main', list([ITEM_A]));
        checklists.lists.set('activity-extra', list([ITEM_B]));
      });

      it('refuses until every item of every activity is ticked, and decides nothing', async () => {
        const none = await approve().execute(admin(), { sellerId, revisionId });
        const some = await approve().execute(admin(), {
          sellerId,
          revisionId,
          checklistItemIds: [ITEM_A],
        });

        expect(none).toEqual({
          ok: false,
          error: { code: 'review.checklist-incomplete', missing: [ITEM_A, ITEM_B] },
        });
        expect(some).toEqual({
          ok: false,
          error: { code: 'review.checklist-incomplete', missing: [ITEM_B] },
        });
        expect(decider.calls).toHaveLength(0);
        expect(await statusOf(sellerId, revisionId)).toBe('pending');
      });

      it('approves with every item ticked and records who ticked them', async () => {
        const reviewer = admin();
        const result = await approve().execute(reviewer, {
          sellerId,
          revisionId,
          checklistItemIds: [ITEM_B.toUpperCase(), ITEM_A],
        });

        expect(result.ok && result.value.decision).toBe('approved');
        const ticks = await reviewChecks.findChecklistTicks(market, sellerId, revisionId);
        expect(ticks.map((tick) => tick.itemId).sort()).toEqual([ITEM_A, ITEM_B]);
        const accountId = (reviewer.actor as { readonly accountId: Id<'Account'> }).accountId;
        expect(ticks.every((tick) => tick.recordedByAccountId === accountId)).toBe(true);
      });

      it('refuses an item the checklist does not hold (a stale page)', async () => {
        const result = await approve().execute(admin(), {
          sellerId,
          revisionId,
          checklistItemIds: [ITEM_A, ITEM_B, ITEM_X],
        });

        expect(result).toEqual({ ok: false, error: { code: 'review.checklist-changed' } });
      });

      it("refuses when the seller's activities change between the checklist read and the decision", async () => {
        activities.afterFind = () => {
          activities.afterFind = null;
          activities.held.set(sellerId, {
            mainActivityId: 'activity-main' as StoredActivityAssignment['mainActivityId'],
            extraActivityIds: [],
          });
        };

        const result = await approve().execute(admin(), {
          sellerId,
          revisionId,
          checklistItemIds: [ITEM_A, ITEM_B],
        });

        expect(result).toEqual({ ok: false, error: { code: 'review.checklist-changed' } });
        expect(decider.calls).toHaveLength(0);
        expect(await reviewChecks.findChecklistTicks(market, sellerId, revisionId)).toEqual([]);
      });

      it('fails closed when catalog cannot answer, and needs no tick for activities without items', async () => {
        checklists.down = true;
        expect(
          await approve().execute(admin(), {
            sellerId,
            revisionId,
            checklistItemIds: [ITEM_A, ITEM_B],
          }),
        ).toEqual({ ok: false, error: { code: 'access.unavailable' } });

        checklists.down = false;
        checklists.lists.clear();
        const result = await approve().execute(admin(), { sellerId, revisionId });
        expect(result.ok && result.value.decision).toBe('approved');
      });

      it('refuses malformed ticks, and ticks on a reject', async () => {
        expect(
          await approve().execute(admin(), { sellerId, revisionId, checklistItemIds: ['x'] }),
        ).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'checklistItemIds', code: 'format' }],
          },
        });
        expect(
          await reject().execute(admin(), {
            sellerId,
            revisionId,
            reason: REASON,
            checklistItemIds: [ITEM_A],
          }),
        ).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'checklistItemIds', code: 'type' }],
          },
        });
      });
    });

    it('refuses when an area change left the postcode in no area, and approves it in another area', async () => {
      activeCheck(sellerId);
      areaNow = null;

      const refused = await approve().execute(admin(), { sellerId, revisionId });

      expect(refused).toEqual({ ok: false, error: { code: 'address.outside-service-area' } });
      expect(areaLocks).toEqual(['shared']);
      expect(decider.calls).toHaveLength(0);
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(claims.rows.size).toBe(0);

      // Sellers follow their postcode: in another area the file already carries that area (the
      // re-stamp wrote it), and the published store reads the area of the revision's postcode
      // live (read-published-stores), so the approved store shows area-2, never the stored code.
      areaNow = { code: 'area-2' };
      const approved = await approve().execute(admin(), { sellerId, revisionId });
      expect(approved.ok && approved.value.decision).toBe('approved');
    });

    it('rejects whatever area the postcode falls in now, without the area-set lock', async () => {
      areaNow = null;
      const rejected = await reject().execute(admin(), {
        sellerId,
        revisionId,
        reason: 'Your address is outside our service areas.',
      });
      expect(rejected.ok && rejected.value.decision).toBe('rejected');
      expect(areaLocks).toEqual([]);
    });

    it('approves revision N: the pointer, the public name, the claim and the public slug, in one settlement', async () => {
      activeCheck(sellerId);

      const result = await approve().execute(admin(), { sellerId, revisionId });

      expect(result).toEqual({ ok: true, value: { decision: 'approved', revisionId } });
      expect(decider.calls).toEqual([{ kind: 'approve', sellerId, basisId: revisionId }]);
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
      expect(stateOf(sellerId)).toMatchObject({ hasApprovedRevision: true, decisionIntent: null });
      expect(files.approvals.get(`${market.marketId}|${sellerId}`)).toEqual({
        revisionId,
        publicStoreName: CONTENT.storeName,
      });
      expect(await claims.holderOf(market, index)).toBe(sellerId);
      expect([...slugs.rows.values()]).toEqual([{ sellerId, state: 'held', everPublic: true }]);
    });

    it('refuses without a current active result until a manual check is recorded (AC 32)', async () => {
      const refused = await approve().execute(admin(), { sellerId, revisionId });
      expect(refused).toEqual({
        ok: false,
        error: { code: 'review.manual-register-check-required' },
      });
      expect(decider.calls).toHaveLength(0);
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(claims.rows.size).toBe(0);

      const recorded = await manualCheck().execute(admin(), {
        sellerId,
        revisionId,
        observedOutcome: 'active',
      });
      expect(recorded).toEqual({ ok: true, value: { revisionId, observedOutcome: 'active' } });
      expect(audit.rows.map((row) => row.action)).toEqual([
        'sellers.register.manual-check-recorded',
      ]);

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toMatchObject({
        ok: true,
        value: { decision: 'approved' },
      });
    });

    it('refuses a negative register reading, by hand or stored, whatever else was recorded (AC 31)', async () => {
      await manualCheck().execute(admin(), { sellerId, revisionId, observedOutcome: 'not-found' });
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'review.register-negative' },
      });

      registerChecks.rows.set(
        `${market.marketId}|${sellerId}|${indexKey}`,
        registerCheckAfter(
          null,
          'cancelled',
          [],
          START.add({ minutes: 2 }),
          { kind: 'reviewer', accountId: ids.next<'Account'>() },
          1,
        ),
      );
      await manualCheck().execute(admin(), { sellerId, revisionId, observedOutcome: 'active' });
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'review.register-negative' },
      });
      expect(decider.calls).toHaveLength(0);

      // Switching the lookup off, or taking its key away, does not make the business active again.
      policy.set(code, { kind: 'none' });
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'review.register-negative' },
      });
      expect(decider.calls).toHaveLength(0);
    });

    it('takes an active result of before for nothing once the lookup is off', async () => {
      activeCheck(sellerId);
      policy.set(code, { kind: 'none' });
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'review.manual-register-check-required' },
      });
    });

    it('refuses when another seller of the Market holds the identifier (AC 21)', async () => {
      const other = await submittedSeller();
      activeCheck(other.sellerId);
      await approve().execute(admin(), other);
      activeCheck(sellerId);

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'review.identifier-claimed' },
      });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
    });

    it('refuses a revision id that is not the pending onboarding revision (AC 10, 22)', async () => {
      activeCheck(sellerId);
      await expect(
        approve().execute(admin(), { sellerId, revisionId: ids.next<'BusinessFileRevision'>() }),
      ).resolves.toEqual({ ok: false, error: { code: 'review.not-current-revision' } });
      await expect(approve().execute(admin(), { sellerId, revisionId: 'nope' })).resolves.toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'revisionId', code: 'format' }] },
      });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
    });

    it('answers file.not-found for an unknown or malformed seller, and wrong-state unless pending', async () => {
      await expect(
        approve().execute(admin(), { sellerId: ids.next<'Seller'>(), revisionId }),
      ).resolves.toEqual({ ok: false, error: { code: 'file.not-found' } });
      await expect(approve().execute(admin(), { sellerId: 'x', revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'file.not-found' },
      });
      access.set(sellerId, 'rejected');
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'seller-access.wrong-state' },
      });
    });

    it("passes identity's refusal on and releases the intent and the claim", async () => {
      activeCheck(sellerId);
      decider.script.push('seller-access.owner-unverified');

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'seller-access.owner-unverified' },
      });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(claims.rows.size).toBe(0);
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
    });

    it('refuses a second decision while one is in flight, and the seller cannot edit or withdraw', async () => {
      activeCheck(sellerId);
      let second: unknown;
      decider.during = async () => {
        second = await reject().execute(admin(), { sellerId, revisionId, reason: REASON });
        decider.during = null;
      };

      await approve().execute(admin(), { sellerId, revisionId });

      expect(second).toEqual({ ok: false, error: { code: 'file.decision-in-progress' } });
      expect(decider.calls.map((call) => call.kind)).toEqual(['approve']);
    });
  });

  describe('reject', () => {
    it('rejects revision N with the reason, which only identity receives', async () => {
      const result = await reject().execute(admin(), { sellerId, revisionId, reason: REASON });

      expect(result).toEqual({ ok: true, value: { decision: 'rejected', revisionId } });
      expect(decider.calls).toEqual([
        { kind: 'reject', sellerId, basisId: revisionId, reason: REASON },
      ]);
      expect(await statusOf(sellerId, revisionId)).toBe('rejected');
      expect(stateOf(sellerId)).toMatchObject({ hasApprovedRevision: false, decisionIntent: null });
      expect(claims.rows.size).toBe(0);
      expect(JSON.stringify([...files.stored.values()])).not.toContain('licence');
    });

    it('needs no register reading and refuses a reason that is not a string', async () => {
      await expect(reject().execute(admin(), { sellerId, revisionId, reason: 7 })).resolves.toEqual(
        {
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'type' }] },
        },
      );
      await expect(
        reject().execute(admin(), { sellerId, revisionId, reason: 'x'.repeat(2001) }),
      ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  describe('a decision whose request did not hear back (design 7.3)', () => {
    beforeEach(() => activeCheck(sellerId));

    it('answers in-progress and the event handler settles it, once', async () => {
      decider.script.push('throw');
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: true,
        value: { decision: 'in-progress', revisionId },
      });
      expect(stateOf(sellerId).decisionIntent).toMatchObject({
        kind: 'approve-requested',
        revisionId,
      });
      expect(await statusOf(sellerId, revisionId)).toBe('pending');

      const recorded = decider.recorded[0]!;
      const event = {
        delivery: delivery(),
        outcome: 'approved' as const,
        sellerId,
        decisionId: recorded.decisionId,
        basisId: revisionId,
      };
      await expect(closeDecision().execute(system(), event)).resolves.toEqual({
        ok: true,
        value: { code: 'close-decision.settled' },
      });
      await expect(closeDecision().execute(system(), event)).resolves.toEqual({
        ok: true,
        value: { code: 'close-decision.already-handled' },
      });
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
      expect(stateOf(sellerId)).toMatchObject({ hasApprovedRevision: true, decisionIntent: null });
    });

    it('settles once when the handler gets in during the call (Hassan M3)', async () => {
      decider.during = async () => {
        const recorded = decider.recorded[0]!;
        await closeDecision().execute(system(), {
          delivery: delivery(),
          outcome: 'approved',
          sellerId,
          decisionId: recorded.decisionId,
          basisId: revisionId,
        });
      };

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: true,
        value: { decision: 'approved', revisionId },
      });
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(flags.open.size).toBe(0);
    });

    it('lets the job settle an intent older than five minutes from the decision identity holds', async () => {
      decider.script.push('throw');
      await approve().execute(admin(), { sellerId, revisionId });

      clock.set(clock.now().add({ minutes: 4 }));
      await expect(reconcile().execute(system(), {})).resolves.toEqual({
        ok: true,
        value: { settled: 0, released: 0, left: 0 },
      });

      clock.set(clock.now().add({ minutes: 2 }));
      await expect(reconcile().execute(system(), {})).resolves.toEqual({
        ok: true,
        value: { settled: 1, released: 0, left: 0 },
      });
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
      expect(stateOf(sellerId).decisionIntent).toBeNull();
    });

    it('lets the job release an intent identity never decided while the seller is pending', async () => {
      decider.script.push('throw');
      await approve().execute(admin(), { sellerId, revisionId });
      decider.recorded.length = 0;
      clock.set(clock.now().add({ minutes: 6 }));

      await expect(reconcile().execute(system(), {})).resolves.toEqual({
        ok: true,
        value: { settled: 0, released: 1, left: 0 },
      });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(claims.rows.size).toBe(0);
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
    });

    it('leaves the intent when identity cannot answer, or holds no decision and is not pending (Hassan C6)', async () => {
      decider.script.push('throw');
      await approve().execute(admin(), { sellerId, revisionId });
      decider.recorded.length = 0;
      clock.set(clock.now().add({ minutes: 6 }));

      decider.byBasisFails = true;
      await expect(reconcile().execute(system(), {})).rejects.toThrow('identity unavailable');
      decider.byBasisFails = false;
      access.set(sellerId, 'approved');
      await expect(reconcile().execute(system(), {})).resolves.toEqual({
        ok: true,
        value: { settled: 0, released: 0, left: 1 },
      });
      expect(stateOf(sellerId).decisionIntent).not.toBeNull();
      expect(await claims.holderOf(market, index)).toBe(sellerId);
    });

    it('answers access.denied, not an outage, when identity refuses the actor (Hassan low 4)', async () => {
      access.refusing = true;

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(decider.recorded).toEqual([]);
    });

    it('refuses the manual check while the decision is in flight', async () => {
      decider.script.push('throw');
      await approve().execute(admin(), { sellerId, revisionId });

      await expect(
        manualCheck().execute(admin(), { sellerId, revisionId, observedOutcome: 'active' }),
      ).resolves.toEqual({ ok: false, error: { code: 'file.decision-in-progress' } });
    });
  });

  describe('ask for changes (ADR-0071 decision 1)', () => {
    const NOTE = 'Canary note: use the name on the certificate';
    const CHANGES = [
      { part: 'address', reason: 'incomplete' },
      { part: 'business-name', reason: 'incorrect', note: NOTE },
    ];
    const ask = (context = admin(), over: Record<string, unknown> = {}) =>
      requestChanges().execute(context, { sellerId, revisionId, changes: CHANGES, ...over });
    const STALE = { ok: false, error: { code: 'conflict.stale' } };

    it('ends the revision, stores the sealed marks and tells the seller by event, without identity', async () => {
      const reviewer = admin();
      const before = stateOf(sellerId);
      const spies = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level),
      );

      const result = await ask(reviewer);

      expect(result).toEqual({ ok: true, value: { decision: 'changes-requested', revisionId } });
      expect(decider.calls).toHaveLength(0);
      expect(access.states.get(sellerId)).toBe('pending');
      expect(await statusOf(sellerId, revisionId)).toBe('changes-requested');
      expect(stateOf(sellerId)).toMatchObject({
        changesRevisionId: revisionId,
        version: before.version + 1,
        draft: before.draft,
        hasApprovedRevision: false,
      });
      const [stored] = [...changesRequests.rows.values()];
      expect(stored).toMatchObject({
        revisionId,
        requestedByAccountId:
          reviewer.actor.kind === 'authenticated' ? reviewer.actor.accountId : null,
        requestedAt: clock.now(),
        marks: [
          { part: 'business-name', reason: 'incorrect' },
          { part: 'address', reason: 'incomplete', note: null },
        ],
      });
      expect(stored!.marks[0]!.note).toMatch(/^sealed:/);
      expect(outbox.events.map((event) => event.type)).toEqual([
        'sellers.business-file-changes-requested.v1',
      ]);
      expect(audit.rows).toMatchObject([
        {
          action: 'sellers.seller-file.changes-requested',
          after: {
            revisionId,
            parts: ['business-name', 'address'],
            reasons: ['incorrect', 'incomplete'],
          },
        },
      ]);
      // The text is in the sealed row only.
      const logged = spies.map((spy): unknown => spy.mock.calls);
      expect(JSON.stringify(logged)).toContain('sellers.review-request-changes');
      expect(JSON.stringify([outbox.events, audit.rows, logged])).not.toContain('Canary');
      expect(JSON.stringify(outbox.events)).not.toContain('business-name');
    });

    it('answers the same request again as done, once, and refuses another one', async () => {
      const reviewer = admin();
      await ask(reviewer);

      expect(await ask(reviewer, { changes: [...CHANGES].reverse() })).toMatchObject({ ok: true });
      expect(await ask(reviewer, { changes: [{ part: 'slug', reason: 'unclear' }] })).toEqual(
        STALE,
      );
      expect(await ask(admin())).toEqual(STALE);
      expect(changesRequests.rows.size).toBe(1);
      expect(outbox.events).toHaveLength(1);
      expect(audit.rows).toHaveLength(1);
    });

    it('keeps one winner against a rejection, an edit and a withdrawal', async () => {
      await reject().execute(admin(), { sellerId, revisionId, reason: REASON });
      access.set(sellerId, 'pending');
      expect(await ask()).toEqual(STALE);
      expect(await statusOf(sellerId, revisionId)).toBe('rejected');

      // The file moves between this request's read and its write: an edit or a withdrawal.
      const other = await submittedSeller();
      files.beforeWrite = () => {
        files.beforeWrite = null;
        const key = `${market.marketId}|${other.sellerId}`;
        const state = files.stored.get(key)!;
        files.stored.set(key, { ...state, version: state.version + 1 });
      };
      expect(await ask(admin(), other)).toEqual(STALE);
      expect(await statusOf(other.sellerId, other.revisionId)).toBe('pending');
      expect(changesRequests.rows.size).toBe(0);
      expect(outbox.events.filter((e) => e.type.includes('changes-requested'))).toEqual([]);

      // Asked first: no later decision on that revision.
      expect(await ask(admin(), other)).toMatchObject({ ok: true });
      activeCheck(other.sellerId);
      decider.calls.length = 0;
      for (const late of [
        await approve().execute(admin(), other),
        await reject().execute(admin(), { ...other, reason: REASON }),
      ]) {
        expect(late).toEqual({ ok: false, error: { code: 'review.not-current-revision' } });
      }
      expect(decider.calls).toHaveLength(0);
    });

    it('waits for a decision in flight, and a late one of a released intent changes nothing', async () => {
      activeCheck(sellerId);
      decider.script.push('throw');
      await approve().execute(admin(), { sellerId, revisionId });
      expect(await ask()).toEqual({ ok: false, error: { code: 'file.decision-in-progress' } });

      const late = decider.recorded.splice(0)[0]!;
      clock.set(clock.now().add({ minutes: 6 }));
      await reconcile().execute(system(), {});
      expect(await ask()).toMatchObject({ ok: true });
      await closeDecision().execute(system(), {
        delivery: delivery(),
        outcome: 'approved',
        sellerId,
        decisionId: late.decisionId,
        basisId: revisionId,
      });

      expect(await statusOf(sellerId, revisionId)).toBe('changes-requested');
      expect(stateOf(sellerId)).toMatchObject({
        hasApprovedRevision: false,
        changesRevisionId: revisionId,
      });
    });

    it('asks only a pending seller, by a person, on a revision of this seller', async () => {
      for (const state of ['approved', 'rejected', 'suspended'] as const) {
        access.set(sellerId, state);
        expect(await ask()).toEqual({ ok: false, error: { code: 'seller-access.wrong-state' } });
      }
      access.set(sellerId, 'pending');
      expect(await ask(system())).toEqual({ ok: false, error: { code: 'access.denied' } });
      const person = admin();
      const asSeller = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
      const actingAs = { ...person, actor: { ...person.actor, actingAs: { sellerId } } };
      for (const refused of [asSeller, actingAs as CallContext]) {
        expect(await ask(refused)).toEqual({ ok: false, error: { code: 'access.denied' } });
      }
      const other = await submittedSeller();
      expect(await ask(admin(), { revisionId: other.revisionId })).toEqual({
        ok: false,
        error: { code: 'review.not-current-revision' },
      });
      for (const unknown of ['nope', ids.next<'Seller'>()]) {
        expect(await ask(admin(), { sellerId: unknown })).toEqual({
          ok: false,
          error: { code: 'file.not-found' },
        });
      }
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
    });

    it('answers sellers.unavailable when identity or the seller key cannot answer', async () => {
      noteCipher.destroyed = true;
      expect(await ask()).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      noteCipher.destroyed = false;
      access.failing = true;
      expect(await ask()).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
    });

    it('names every malformed field and never its value', async () => {
      const result = await ask(admin(), {
        revisionId: 'x',
        changes: [{ part: 'Canary', reason: 'other' }],
      });

      expect(result).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'revisionId', code: 'format' },
            { path: 'changes.0.part', code: 'enum' },
          ],
        },
      });
    });
  });

  it('marks an event without a basisId handled and changes nothing', async () => {
    await expect(
      closeDecision().execute(system(), {
        delivery: delivery(),
        outcome: 'approved',
        sellerId,
        decisionId: ids.next<'AccessDecision'>(),
        basisId: null,
      }),
    ).resolves.toEqual({ ok: true, value: { code: 'close-decision.no-basis' } });
    expect(await statusOf(sellerId, revisionId)).toBe('pending');
  });

  it('refuses the system use cases to a person, and the manual check to a revision not pending', async () => {
    await expect(reconcile().execute(admin(), {})).resolves.toMatchObject({ ok: false });
    await expect(
      manualCheck().execute(admin(), {
        sellerId,
        revisionId: ids.next<'BusinessFileRevision'>(),
        observedOutcome: 'active',
      }),
    ).resolves.toEqual({ ok: false, error: { code: 'review.not-current-revision' } });
    await expect(
      manualCheck().execute(admin(), { sellerId, revisionId, observedOutcome: 'maybe' }),
    ).resolves.toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'observedOutcome', code: 'enum' }] },
    });
  });

  describe('identity refusals and failures after identity decided (Sajad)', () => {
    beforeEach(() => activeCheck(sellerId));

    it.each([
      ['seller-access.reason-required', undefined, { code: 'seller-access.reason-required' }],
      [
        'validation.failed',
        'characters',
        { code: 'validation.failed', fields: [{ path: 'reason', code: 'characters' }] },
      ],
      ['seller.unknown', undefined, { code: 'file.not-found' }],
      ['something.new', undefined, { code: 'access.unavailable' }],
    ] as const)('maps %s and releases the intent', async (code, rule, expected) => {
      decider.reject = (_context, seller, reason, basisId) => {
        decider.calls.push({ kind: 'reject', sellerId: seller, basisId, reason });
        return Promise.resolve(
          rule === undefined ? { kind: 'refused', code } : { kind: 'refused', code, rule },
        );
      };

      await expect(
        reject().execute(admin(), { sellerId, revisionId, reason: REASON }),
      ).resolves.toEqual({ ok: false, error: expected });
      expect(stateOf(sellerId).decisionIntent).toBeNull();
    });

    it('refuses a blank reason before it locks anything', async () => {
      await expect(
        reject().execute(admin(), { sellerId, revisionId, reason: '   ' }),
      ).resolves.toEqual({ ok: false, error: { code: 'seller-access.reason-required' } });
      expect(decider.calls).toEqual([]);
      expect(stateOf(sellerId).version).toBe(1);
    });

    it('answers in-progress when the settlement fails after identity decided', async () => {
      const save = revisions.saveDecision.bind(revisions);
      revisions.saveDecision = () => Promise.reject(new Error('connection lost'));

      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: true,
        value: { decision: 'in-progress', revisionId },
      });
      expect(stateOf(sellerId).decisionIntent).not.toBeNull();

      revisions.saveDecision = save;
      clock.set(clock.now().add({ minutes: 6 }));
      await expect(reconcile().execute(system(), {})).resolves.toMatchObject({
        ok: true,
        value: { settled: 1 },
      });
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
    });
  });

  /** An active answer of the register that says `registered` about the tax registration. */
  function taxCheck(seller: Id<'Seller'>, registered: boolean | null) {
    activeCheck(seller);
    const key = `${market.marketId}|${seller}|${indexKey}`;
    const check = registerChecks.rows.get(key)!;
    registerChecks.rows.set(key, {
      ...check,
      mismatches: registered === false ? ['indirect-tax-registration'] : [],
      tax: { registered, registeredFrom: null },
    });
  }

  describe('a difference with the register holds the approval (ADR-0073 decision 3.3)', () => {
    const refused = { ok: false, error: { code: 'review.tax-registration-differs' } };

    it('refuses the approval, asks identity nothing and leaves the submission as it was', async () => {
      taxCheck(sellerId, false);
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual(refused);
      expect(decider.calls).toHaveLength(0);
      expect(stateOf(sellerId).decisionIntent).toBeNull();
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
      expect((await taxProfiles.findBySellerId(market, sellerId))!.periods).toEqual([]);
    });

    it('approves once an admin confirmed the answer, and still lets the reviewer reject', async () => {
      taxCheck(sellerId, false);
      const periodId = revisionId as string as Id<'TaxRegistrationPeriod'>;
      await taxRecords.saveStanding(
        market,
        sellerId,
        standingAfterConfirmation(newStanding(periodId, index), false, clock.now()),
      );
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toMatchObject({
        value: { decision: 'approved' },
      });
      // The confirmation is the period's own: the approval does not write over it.
      await expect(taxRecords.standing(market, sellerId, periodId)).resolves.toMatchObject({
        settled: { by: 'admin' },
        version: 1,
      });

      const other = await submittedSeller();
      taxCheck(other.sellerId, false);
      await expect(reject().execute(admin(), { ...other, reason: REASON })).resolves.toMatchObject({
        value: { decision: 'rejected' },
      });
    });

    it('refuses when the register speaks after an admin confirmed its silence', async () => {
      taxCheck(sellerId, false);
      await taxRecords.saveStanding(
        market,
        sellerId,
        standingAfterConfirmation(
          newStanding(revisionId as string as Id<'TaxRegistrationPeriod'>, index),
          null,
          clock.now(),
        ),
      );
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual(refused);
    });

    it('does not count a confirmation given for another business number', async () => {
      taxCheck(sellerId, false);
      const other = identifierIndexKeyOf(new Uint8Array(32).fill(4));
      await taxRecords.saveStanding(
        market,
        sellerId,
        standingAfterConfirmation(
          newStanding(revisionId as string as Id<'TaxRegistrationPeriod'>, other),
          false,
          clock.now(),
        ),
      );
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual(refused);
    });
  });

  describe('the first tax period, written by the approval (ADR-0071 decision 4)', () => {
    const periodsOf = async (seller: Id<'Seller'>) =>
      (await taxProfiles.findBySellerId(market, seller))!.periods;
    const taxEvents = () =>
      outbox.events.filter((event) => event.type === 'sellers.tax-registration-recorded.v1');

    it('starts a yes at its date in the zone of the revision, recorded by its author', async () => {
      activeCheck(sellerId);
      await approve().execute(admin(), { sellerId, revisionId });

      const revision = (await revisions.findById(market, sellerId, revisionId))!;
      const periods = await periodsOf(sellerId);
      expect(periods).toHaveLength(1);
      expect(periods[0]).toMatchObject({
        id: revisionId,
        registeredForIndirectTax: true,
        effectiveZone: 'Australia/Brisbane',
        validTo: null,
        recordedBy: { kind: 'seller', accountId: revision.authorAccountId },
      });
      expect(periods[0]!.effectiveFromLocal.toString()).toBe('2024-07-01');
      expect(periods[0]!.validFrom.toString()).toBe('2024-06-30T14:00:00Z');
      expect(periods[0]!.recordedAt.equals(clock.now())).toBe(true);
      expect(taxEvents()).toMatchObject([{ aggregateVersion: 2, payload: { sellerId } }]);
      // The seller file counts its own versions under the seller id.
      expect(taxEvents()[0]!.aggregateId).not.toBe(sellerId);
      expect(flags.open.size).toBe(0);
    });

    it('gives the first period the standing of the check it was approved on', async () => {
      taxCheck(sellerId, true);
      await approve().execute(admin(), { sellerId, revisionId });

      const [period] = await periodsOf(sellerId);
      await expect(taxRecords.standing(market, sellerId, period!.id)).resolves.toMatchObject({
        settled: { by: 'register' },
        difference: null,
        lastCheck: { result: 'matches' },
        version: 1,
      });
    });

    it('leaves the first period not checked when the register did not say', async () => {
      taxCheck(sellerId, null);
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toMatchObject({
        value: { decision: 'approved' },
      });
      const [period] = await periodsOf(sellerId);
      await expect(taxRecords.standing(market, sellerId, period!.id)).resolves.toMatchObject({
        settled: null,
        difference: null,
        lastCheck: { result: 'not-checked' },
      });
    });

    it('starts a no at the approval', async () => {
      const no = await submittedSeller({
        registered: false,
        effectiveFrom: null,
        zone: 'Australia/Brisbane',
      });
      activeCheck(no.sellerId);
      await approve().execute(admin(), no);

      const periods = await periodsOf(no.sellerId);
      expect(periods).toHaveLength(1);
      expect(periods[0]).toMatchObject({ registeredForIndirectTax: false, validTo: null });
      expect(periods[0]!.validFrom.equals(clock.now())).toBe(true);
    });

    it('writes one period when the event handler settles the same approval again', async () => {
      activeCheck(sellerId);
      await approve().execute(admin(), { sellerId, revisionId });
      await expect(
        closeDecision().execute(system(), {
          delivery: delivery(),
          outcome: 'approved',
          sellerId,
          decisionId: decider.recorded[0]!.decisionId,
          basisId: revisionId,
        }),
      ).resolves.toMatchObject({ ok: true });
      expect(await periodsOf(sellerId)).toHaveLength(1);
      expect(taxEvents()).toHaveLength(1);
    });

    it('approves an application older than the question, writes no period and flags the seller', async () => {
      const old = await submittedSeller(null);
      activeCheck(old.sellerId);
      await expect(approve().execute(admin(), old)).resolves.toMatchObject({
        value: { decision: 'approved' },
      });
      expect(await statusOf(old.sellerId, old.revisionId)).toBe('approved');
      expect(await periodsOf(old.sellerId)).toEqual([]);
      expect([...flags.open]).toEqual([
        `${market.marketId}|${old.sellerId}|tax-registration-missing`,
      ]);
      expect(outbox.events).toEqual([]);
    });

    it('keeps the period a seller already has', async () => {
      const profile = (await taxProfiles.findBySellerId(market, sellerId))!;
      profile.record({
        periodId: ids.next<'TaxRegistrationPeriod'>(),
        registeredForIndirectTax: false,
        effectiveFromLocal: null,
        zone: 'Australia/Brisbane',
        by: { kind: 'admin', accountId: ids.next<'Account'>() },
        now: START,
      });
      await taxProfiles.save(market, profile);
      activeCheck(sellerId);
      await approve().execute(admin(), { sellerId, revisionId });

      const periods = await periodsOf(sellerId);
      expect(periods).toHaveLength(1);
      expect(periods[0]!.id).not.toBe(revisionId);
      expect(flags.open.size).toBe(0);
    });

    it('is never half done: a lost race on the profile rolls the approval back, and the job retries', async () => {
      activeCheck(sellerId);
      const save = taxProfiles.save.bind(taxProfiles);
      taxProfiles.save = () => Promise.resolve(false);
      await expect(approve().execute(admin(), { sellerId, revisionId })).resolves.toEqual({
        ok: true,
        value: { decision: 'in-progress', revisionId },
      });
      expect(await statusOf(sellerId, revisionId)).toBe('pending');
      expect(stateOf(sellerId).hasApprovedRevision).toBe(false);
      expect(await periodsOf(sellerId)).toEqual([]);

      taxProfiles.save = save;
      clock.set(clock.now().add({ minutes: 6 }));
      await reconcile().execute(system(), {});
      expect(await statusOf(sellerId, revisionId)).toBe('approved');
      expect(await periodsOf(sellerId)).toHaveLength(1);
    });

    it('writes nothing for a rejection', async () => {
      await reject().execute(admin(), { sellerId, revisionId, reason: 'No such business.' });
      expect(await statusOf(sellerId, revisionId)).toBe('rejected');
      expect(await periodsOf(sellerId)).toEqual([]);
      expect(flags.open.size).toBe(0);
    });
  });

  it('flags both sellers when a late approval meets a claim taken meanwhile (AC 21, design 7.3)', async () => {
    // A's approval times out; identity's decision is not visible to the job, which releases A.
    activeCheck(sellerId);
    decider.script.push('throw');
    await approve().execute(admin(), { sellerId, revisionId });
    const late = decider.recorded.splice(0)[0]!;
    clock.set(clock.now().add({ minutes: 6 }));
    await expect(reconcile().execute(system(), {})).resolves.toMatchObject({
      value: { released: 1 },
    });

    // B takes the same business number.
    const b = await submittedSeller();
    activeCheck(b.sellerId);
    await expect(approve().execute(admin(), b)).resolves.toMatchObject({
      value: { decision: 'approved' },
    });

    // A's late event arrives: recorded (identity approved it), both flagged for an admin.
    await expect(
      closeDecision().execute(system(), {
        delivery: delivery(),
        outcome: 'approved',
        sellerId,
        decisionId: late.decisionId,
        basisId: revisionId,
      }),
    ).resolves.toEqual({ ok: true, value: { code: 'close-decision.settled' } });
    expect(await statusOf(sellerId, revisionId)).toBe('approved');
    expect([...flags.open].sort()).toEqual(
      [
        `${market.marketId}|${sellerId}|identifier-claim-conflict`,
        `${market.marketId}|${b.sellerId}|identifier-claim-conflict`,
      ].sort(),
    );
    expect(await claims.holderOf(market, index)).toBe(b.sellerId);
  });
});

// Hassan M3: identity's decision unit (its default timeout and connection wait, over every attempt)
// ends before the request's deadline, and the deadline well before the job looks at an intent, so
// a late commit in identity can never follow a release by the job.
it("keeps identity's unit inside the call deadline, and the deadline inside the job's wait", () => {
  expect((DEFAULT_UNIT_TIMEOUT_MS + CONNECTION_WAIT_MS) * UNIT_ATTEMPTS).toBeLessThan(
    DECISION_CALL_DEADLINE_MS,
  );
  expect(DECISION_CALL_DEADLINE_MS).toBeLessThan(RECONCILE_AFTER.total('milliseconds'));
});
