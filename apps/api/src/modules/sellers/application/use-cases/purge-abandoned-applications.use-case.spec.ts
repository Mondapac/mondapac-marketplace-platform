import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { InMemoryAuditTrail } from '../../../../../test/support/change-trail-fakes';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import { RecordingOutbox } from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { MemoryObjectStore } from '../../../../platform/storage/disk-object-store';
import { FacadeSellerDraftWork } from '../../infrastructure/facade-seller-draft-work';
import { LateBoundSellerDraftWork } from '../../infrastructure/late-bound-seller-draft-work';
import { FakeRetentionPeriods } from '../../../../../test/support/fake-retention-periods';
import { RuleApplicationRetention } from '../../infrastructure/rule-application-retention';
import type {
  AbandonedApplication,
  AbandonedApplicationStore,
  ApplicationRetention,
  DraftWork,
  PurgeReason,
  SellerStanding,
} from '../ports/abandoned-applications';
import type { TaxEvidenceVault } from '../ports/tax-evidence';
import { ErasePurgedSellerAcceptances } from './erase-purged-seller-acceptances.use-case';
import { ErasePurgedSellerAccess } from './erase-purged-seller-access.use-case';
import {
  PURGE_APPLICATIONS_BATCH,
  PURGE_APPLICATIONS_MAX_FAILURES,
  PURGE_APPLICATIONS_PAGE,
  PurgeAbandonedApplications,
} from './purge-abandoned-applications.use-case';

// Whom the purge takes and, above all, whom it never touches, in memory on both Market fixtures. The
// selection, the lock and the deletes are PostgreSQL's (test/db/sellers-purge-abandoned.db-spec.ts).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-26T12:00:00Z');
const daysAgo = (days: number) => NOW.subtract({ hours: 24 * days });
/** On the UTC calendar: 26 June and 26 December of the years before. */
const HALF_A_YEAR_AGO = Temporal.Instant.from('2026-06-26T12:00:00Z');
const A_YEAR_AGO = Temporal.Instant.from('2025-12-26T12:00:00Z');
const justBefore = (instant: Temporal.Instant) => instant.subtract({ milliseconds: 1 });
const seller = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Seller'>;

/** The files the selection finds, as the table would page them. */
class Files implements AbandonedApplicationStore {
  readonly rows: AbandonedApplication[] = [];
  readonly purged = new Map<string, { reason: PurgeReason; before: string }>();
  readonly erased: string[] = [];
  /** Sellers that changed between the selection and the claim. */
  readonly changed = new Set<string>();
  readonly broken = new Set<string>();
  readonly withEvidence = new Set<string>();
  reads = 0;
  late = 0;

  page: AbandonedApplicationStore['page'] = (_market, { before, evidenceHeld }, after, limit) => {
    this.reads += 1;
    const old = this.rows
      .filter((row) => !this.purged.has(row.sellerId))
      .filter((row) => !evidenceHeld || !this.withEvidence.has(row.sellerId))
      .filter((row) => Temporal.Instant.compare(row.lastChangedAt, before) < 0)
      .sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1))
      .filter((row) => after === null || row.sellerId > after.sellerId);
    return Promise.resolve(old.slice(0, limit));
  };
  purge: AbandonedApplicationStore['purge'] = (_market, application, reason, at) => {
    if (this.broken.has(application.sellerId)) return Promise.reject(new Error('database'));
    if (this.changed.has(application.sellerId)) return Promise.resolve(null);
    if (at.evidenceHeld && this.withEvidence.has(application.sellerId))
      return Promise.resolve(null);
    this.purged.set(application.sellerId, { reason, before: at.before.toString() });
    return Promise.resolve({
      version: application.version + 1,
      imageKeys: [`${application.sellerId}/logo`],
      evidenceKeys: [`${application.sellerId}/evidence`],
    });
  };
  isPurged: AbandonedApplicationStore['isPurged'] = (_market, sellerId) =>
    Promise.resolve(this.purged.has(sellerId));
  markAccessErased: AbandonedApplicationStore['markAccessErased'] = (_market, sellerId) => {
    this.erased.push(sellerId);
    return Promise.resolve();
  };
  countAccessNotErased = () => Promise.resolve(this.late);
}

describe.each(['AU', 'ZZ'] as const)('purge of abandoned applications in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system: CallContext = testCallContext(market, 'system', 'purge-0001');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const clock = new FixedClock(NOW);
  let files: Files;
  let states: Map<string, string>;
  let activity: Map<string, Temporal.Instant>;
  let asked: number[];
  let drafts: Map<Id<'Seller'>, DraftWork>;
  let retention: ApplicationRetention | null;
  let accessFails: boolean;
  let draftsFail: boolean;
  let audit: InMemoryAuditTrail;
  let outbox: RecordingOutbox;
  let objects: MemoryObjectStore;
  let discarded: string[];
  let logged: jest.SpyInstance;
  let useCase: PurgeAbandonedApplications;

  beforeEach(async () => {
    for (const level of ['log', 'warn'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    files = new Files();
    states = new Map();
    activity = new Map();
    asked = [];
    drafts = new Map();
    retention = { unfinished: 6, rejected: 12, evidenceHeld: false };
    accessFails = draftsFail = false;
    audit = new InMemoryAuditTrail(clock);
    outbox = new RecordingOutbox();
    objects = new MemoryObjectStore();
    discarded = [];
    useCase = new PurgeAbandonedApplications(gate, {
      unitOfWork: new FakeUnitOfWork(),
      abandoned: files,
      retention: { retentionOf: () => Promise.resolve(retention) },
      standings: {
        standingsOf: (_context, ids) => {
          if (accessFails) return Promise.reject(new Error('identity'));
          asked.push(ids.length);
          return Promise.resolve(
            new Map(
              ids.flatMap((id) => {
                const state = states.get(id) as SellerStanding['state'] | undefined;
                const lastActivityAt = activity.get(id) ?? daysAgo(9999);
                return state === undefined ? [] : [[id, { state, lastActivityAt }] as const];
              }),
            ),
          );
        },
      },
      draftWork: {
        workOf: () => (draftsFail ? Promise.reject(new Error('catalog')) : Promise.resolve(drafts)),
      },
      objectStore: objects,
      taxEvidenceVault: {
        discard: (key: string) => {
          discarded.push(key);
          return Promise.resolve();
        },
      } as unknown as TaxEvidenceVault,
      audit,
      outbox,
      clock,
    });
    await objects.put(`${seller(1)}/logo`, Buffer.from('x'));
  });
  afterEach(() => jest.restoreAllMocks());

  const add = (n: number, state: string | null, idleDays = 400, workedDaysAgo = idleDays) => {
    files.rows.push({
      sellerId: seller(n),
      version: 4,
      lastChangedAt: daysAgo(idleDays),
      lastWorkAt: daysAgo(workedDaysAgo),
    });
    if (state !== null) states.set(seller(n), state);
    return seller(n);
  };
  const run = async () => {
    const result = await useCase.execute(system);
    if (!result.ok) throw new Error('refused');
    return result.value;
  };
  const nothing = { unfinished: 0, rejected: 0, kept: 0, failed: 0, accessNotErased: 0 };

  // Reads the checked-in Market files.
  it('is on in the Market files, by the months of the law rule', async () => {
    const policy = new RuleApplicationRetention(markets, new FakeRetentionPeriods());
    expect(await policy.retentionOf(system)).toEqual({
      ...{ unfinished: 6, rejected: 12, evidenceHeld: false },
    });
  });

  it('reads and deletes nothing in a Market that has not switched it on', async () => {
    add(1, 'pending', 5000);
    add(2, 'rejected', 5000);
    const periods = new FakeRetentionPeriods();
    for (const applicationRetention of [undefined, { purge: false }]) {
      const off = { get: () => ({ sellers: { applicationRetention } }) };
      retention = await new RuleApplicationRetention(
        off as unknown as MarketRegistry,
        periods,
      ).retentionOf(system);
      expect(retention).toBeNull();
      expect(await run()).toEqual(nothing);
    }
    expect(periods.asked).toEqual([]);
    expect(files.reads).toBe(0);
    expect(files.purged.size).toBe(0);
  });

  it('purges an old draft and an old rejected application, each by its own period', async () => {
    const [draft, rejected] = [add(1, 'pending', 200), add(2, 'rejected', 400)];
    add(3, 'pending', 179);
    add(4, 'rejected', 200);
    expect(await run()).toEqual({ ...nothing, unfinished: 1, rejected: 1, kept: 1 });
    expect([...files.purged]).toEqual([
      [draft, { reason: 'unfinished', before: HALF_A_YEAR_AGO.toString() }],
      [rejected, { reason: 'rejected', before: A_YEAR_AGO.toString() }],
    ]);
    expect(audit.entries).toEqual([
      expect.objectContaining({
        action: 'sellers.seller-file.purged',
        targetId: draft,
        after: expect.objectContaining({ reason: 'unfinished', keptMonths: 6 }) as unknown,
      }),
      expect.objectContaining({ targetId: rejected }),
    ]);
    expect(outbox.events).toMatchObject([
      { aggregateId: draft, aggregateVersion: 5, payload: { sellerId: draft } },
      { aggregateId: rejected, aggregateVersion: 5, payload: { sellerId: rejected } },
    ]);
    expect(objects.objects.size).toBe(0);
    expect(discarded).toEqual([`${draft}/evidence`, `${rejected}/evidence`]);
  });

  it('stops at a hold, and tells a hold on GST evidence from a Market without that rule', async () => {
    const periods = new FakeRetentionPeriods();
    const policy = new RuleApplicationRetention(markets, periods);
    periods.values['tax-status-evidence'] = null;
    expect(await policy.retentionOf(system)).toMatchObject({ evidenceHeld: false });
    periods.held.add('tax-status-evidence');
    expect(await policy.retentionOf(system)).toMatchObject({ unfinished: 6, evidenceHeld: true });
    periods.held.add('seller-applications');
    expect(await policy.retentionOf(system)).toBeNull();
  });

  it('keeps an application with GST evidence while that is on hold, also from the middle of a run', async () => {
    files.withEvidence.add(add(1, 'pending'));
    files.withEvidence.add(add(3, 'rejected'));
    add(2, 'pending');
    retention = { unfinished: 6, rejected: 12, evidenceHeld: true };
    expect(await run()).toEqual({ ...nothing, unfinished: 1 });
    expect([...files.purged.keys()]).toEqual([seller(2)]);

    retention = { ...retention, evidenceHeld: false };
    const purge = files.purge;
    files.purge = (...input) => {
      retention = { unfinished: 6, rejected: 12, evidenceHeld: true };
      return purge(...input);
    };
    expect(await run()).toEqual({ ...nothing, unfinished: 1, kept: 1 });
    expect(files.purged.has(seller(3))).toBe(false);
  });

  it('asks for the period again before each deletion: a new hold stops the next one', async () => {
    for (const n of [1, 2, 3]) add(n, 'pending');
    const purge = files.purge;
    files.purge = (...input) => {
      retention = null;
      return purge(...input);
    };
    expect(await run()).toEqual({ ...nothing, unfinished: 1 });
    expect([...files.purged.keys()]).toEqual([seller(1)]);
  });

  it.each(['approved', 'suspended', null, 'a-new-state'])(
    'keeps a seller whose state is %s, however old',
    async (state) => {
      add(1, state, 5000);
      expect(await run()).toEqual({ ...nothing, kept: 1 });
      expect(files.purged.size + audit.entries.length + outbox.events.length).toBe(0);
      expect(objects.objects.size).toBe(1);
    },
  );

  it('counts work in sellers, on a product draft and on a price as work on the application', async () => {
    add(1, 'pending', 400, 10);
    drafts.set(add(2, 'pending'), { lastWorkAt: daysAgo(10), beyondDraft: false });
    // Exactly the period ago is not yet over it.
    drafts.set(add(3, 'pending'), { lastWorkAt: HALF_A_YEAR_AGO, beyondDraft: false });
    drafts.set(add(4, 'pending'), { lastWorkAt: justBefore(HALF_A_YEAR_AGO), beyondDraft: false });
    drafts.set(add(5, 'pending'), { lastWorkAt: null, beyondDraft: false });
    expect(await run()).toEqual({ ...nothing, unfinished: 2, kept: 3 });
    expect([...files.purged.keys()]).toEqual([seller(4), seller(5)]);
  });

  it('counts what identity knows as work: a new application, a new member, an invitation', async () => {
    activity.set(add(1, 'pending'), HALF_A_YEAR_AGO);
    activity.set(add(2, 'pending'), justBefore(HALF_A_YEAR_AGO));
    activity.set(add(3, 'rejected'), daysAgo(364));
    expect(await run()).toEqual({ ...nothing, unfinished: 1, kept: 2 });
    expect([...files.purged.keys()]).toEqual([seller(2)]);
  });

  it('asks the other modules again just before each deletion', async () => {
    for (const n of [1, 2, 3]) add(n, 'pending');
    const purge = files.purge;
    files.purge = (...input) => {
      // While the first one is deleted, the second is approved and the third gets a draft.
      states.set(seller(2), 'approved');
      drafts.set(seller(3), { lastWorkAt: NOW, beyondDraft: false });
      return purge(...input);
    };
    expect(await run()).toEqual({ ...nothing, unfinished: 1, kept: 2 });
    expect([...files.purged.keys()]).toEqual([seller(1)]);
    expect(asked).toEqual([3, 1, 1, 1]);
  });

  it('keeps a seller with anything that was sent, sold or published', async () => {
    drafts.set(add(1, 'pending', 5000), { lastWorkAt: daysAgo(5000), beyondDraft: true });
    drafts.set(add(2, 'rejected', 5000), { lastWorkAt: null, beyondDraft: true });
    expect(await run()).toEqual({ ...nothing, kept: 2 });
    expect(files.purged.size).toBe(0);
  });

  it('deletes nobody when identity, catalog or pricing cannot answer', async () => {
    add(1, 'pending');
    accessFails = true;
    await expect(useCase.execute(system)).rejects.toThrow('identity');
    accessFails = false;
    draftsFail = true;
    await expect(useCase.execute(system)).rejects.toThrow('catalog');
    expect(files.purged.size).toBe(0);
  });

  it('leaves a seller that acted meanwhile, and goes on after a fault of one', async () => {
    files.changed.add(add(1, 'pending'));
    files.broken.add(add(2, 'pending'));
    add(3, 'pending');
    expect(await run()).toEqual({ ...nothing, unfinished: 1, kept: 1, failed: 1 });
    expect(outbox.events.map((event) => event.aggregateId)).toEqual([seller(3)]);
    expect(objects.objects.size).toBe(1);
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ sellerId: seller(2), error: 'Error' }),
    );
  });

  it('looks behind a full page of kept sellers, and stops at the batch', async () => {
    for (let n = 1; n <= PURGE_APPLICATIONS_PAGE; n += 1) add(n, 'suspended');
    for (let n = 1; n <= PURGE_APPLICATIONS_BATCH + 5; n += 1) add(1000 + n, 'pending');
    expect(await run()).toMatchObject({ unfinished: PURGE_APPLICATIONS_BATCH });
    expect(await run()).toMatchObject({ unfinished: 5 });
    expect(await run()).toMatchObject({ unfinished: 0 });
  });

  it('is not held up by broken files, and stops when there are too many', async () => {
    for (let n = 1; n <= PURGE_APPLICATIONS_BATCH + 1; n += 1) files.broken.add(add(n, 'pending'));
    add(1000, 'pending');
    expect(await run()).toMatchObject({ unfinished: 1, failed: PURGE_APPLICATIONS_BATCH + 1 });
    for (let n = 1; n <= PURGE_APPLICATIONS_MAX_FAILURES; n += 1) {
      files.broken.add(add(2000 + n, 'pending'));
    }
    add(9000, 'pending');
    expect(await run()).toMatchObject({ unfinished: 0, failed: PURGE_APPLICATIONS_MAX_FAILURES });
  });

  it('reports an access that identity has not erased within a day, also without a period', async () => {
    retention = null;
    files.late = 2;
    expect(await run()).toEqual({ ...nothing, accessNotErased: 2 });
    expect(logged).toHaveBeenCalledTimes(1);
  });

  it('is for the system only', async () => {
    add(1, 'pending');
    for (const population of ['admin', 'seller'] as const) {
      const person = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>,
          sessionId: '01990000-0000-7000-8000-0000000000b1' as Id<'Session'>,
          sellerId: population === 'seller' ? seller(1) : null,
        }),
      );
      expect(await useCase.execute(person)).toMatchObject({ ok: false });
    }
    expect(files.purged.size).toBe(0);
  });

  describe('the handlers of the event', () => {
    const purge = () => files.purged.set(seller(1), { reason: 'unfinished', before: '' });

    it('erase the access only of a seller with the mark, and record it', async () => {
      const asked: string[] = [];
      let answer: 'done' | 'not-erasable' = 'done';
      const access = new ErasePurgedSellerAccess(gate, {
        unitOfWork: new FakeUnitOfWork(),
        abandoned: files,
        accessEraser: {
          accountsOf: (_context, sellerId) =>
            Promise.resolve([`${sellerId}-owner` as Id<'Account'>]),
          erase: (_context, sellerId) => {
            asked.push(sellerId);
            return Promise.resolve(answer);
          },
        },
        listEraser: {
          eraseSeller: (_market, sellerId, accountIds) => {
            asked.push(`lists of ${accountIds.join()}`);
            expect(sellerId).toBe(seller(1));
            return Promise.resolve(0);
          },
        },
        clock,
      });
      const erase = () => access.execute(system, { sellerId: seller(1) });
      expect(await erase()).toEqual({ ok: true, value: { code: 'not-purged' } });
      expect(asked).toEqual([]);
      purge();
      answer = 'not-erasable';
      expect(await erase()).toEqual({ ok: true, value: { code: 'not-erasable' } });
      expect(files.erased).toEqual([]);
      answer = 'done';
      expect(await erase()).toEqual({ ok: true, value: { code: 'erased' } });
      expect(files.erased).toEqual([seller(1)]);
      // The lists first, since afterwards nothing knows the accounts, and again once no session lives.
      const lists = `lists of ${seller(1)}-owner`;
      expect(asked.slice(-3)).toEqual([lists, seller(1), lists]);
    });

    it('erase the acceptances only of a seller with the mark, and throw on a refusal', async () => {
      let refused = false;
      const asked: string[] = [];
      const acceptances = new ErasePurgedSellerAcceptances(gate, {
        unitOfWork: new FakeUnitOfWork(),
        abandoned: files,
        acceptances: {
          eraseSellerAcceptances: (_context, sellerId) => {
            asked.push(sellerId);
            return Promise.resolve(
              refused ? err({ code: 'access.denied' as const }) : ok({ erased: 2 }),
            );
          },
        },
      });
      const erase = () => acceptances.execute(system, { sellerId: seller(1) });
      expect(await erase()).toEqual({ ok: true, value: { code: 'not-purged' } });
      expect(asked).toEqual([]);
      purge();
      expect(await erase()).toEqual({ ok: true, value: { code: 'erased' } });
      refused = true;
      await expect(erase()).rejects.toThrow('access.denied');
    });
  });

  describe('the draft work of catalog and pricing', () => {
    const source = (work: DraftWork | null) =>
      new FacadeSellerDraftWork('catalog', {
        sellerDraftWork: () =>
          Promise.resolve(ok(work === null ? new Map() : new Map([[seller(1), work]]))),
      });

    it('is the later time and either flag, throws before it is bound and binds once', async () => {
      const work = new LateBoundSellerDraftWork();
      await expect(work.workOf(system, [seller(1)])).rejects.toThrow('not bound');
      work.bind(
        source({ lastWorkAt: daysAgo(9), beyondDraft: false }),
        source({ lastWorkAt: daysAgo(3), beyondDraft: false }),
        source({ lastWorkAt: null, beyondDraft: true }),
        source(null),
      );
      expect(await work.workOf(system, [seller(1)])).toEqual(
        new Map([[seller(1), { lastWorkAt: daysAgo(3), beyondDraft: true }]]),
      );
      expect(() => work.bind(source(null))).toThrow('already bound');
    });

    it('throws when a module refuses', async () => {
      const refusing = new FacadeSellerDraftWork('pricing', {
        sellerDraftWork: () => Promise.resolve(err({ code: 'batch.too-large' })),
      });
      await expect(refusing.workOf(system, [])).rejects.toThrow('pricing.sellerDraftWork refused');
    });
  });
});
