import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { noRunOnce } from '../../../../../test/support/fake-run-once';
import {
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
  InMemoryTaxProfiles,
  validIdentifiers,
  FakeRegisterNameHasher,
  NOTHING_BLOCKED,
} from '../../../../../test/support/sellers-register-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import {
  FakeAccess,
  FakeChangeNoteCipher,
  FakeSealer,
  InMemoryActivityRequests,
  InMemoryChangesRequests,
  InMemoryRevisions,
  InMemorySlugs,
  RecordingOutbox,
} from '../../../../../test/support/sellers-submit-fakes';
import { InMemoryTaxRegistrations } from '../../../../../test/support/sellers-tax-registration-fakes';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { addressToJson, parseAddress } from '../../domain/address';
import { identifierIndexKeyOf } from '../../domain/business-identifier';
import type { RateReservation } from '../../domain/rate-limits';
import { registerCheckAfter } from '../../domain/register-check';
import { registerCheckIsCurrent } from '../register/register-lookup';
import type { Sealed, SealedField } from '../../domain/sealed';
import { SellerFile } from '../../domain/seller-file';
import { SellerTaxProfile } from '../../domain/tax-registration';
import { HmacIdentifierIndex } from '../../infrastructure/hmac-identifier-index';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import { MarketConfigIdentifierSchemes } from '../../infrastructure/identifier-schemes';
import { abnScheme } from '../../infrastructure/identifier-schemes/abn';
import { zzCorpNoScheme } from '../../infrastructure/identifier-schemes/zz-corp-no';
import { MarketConfigSellerFormats } from '../../infrastructure/market-config-seller-formats';
import { MarketConfigSellerPolicy } from '../../infrastructure/market-config-seller-policy';
import { MarketConfigRegisterLookups } from '../../infrastructure/register-lookups';
import {
  FAKE_REGISTER_ADAPTER,
  FakeRegisterLookup,
} from '../../infrastructure/register-lookups/fake';
import type { RegisterAnswer } from '../ports/business-register-lookup';
import type { RateCounter, RateCounterRepository } from '../ports/rate-counter.repository';
import type { RegisterLookupSettings } from '../ports/register-lookup-policy';
import type { SealedFieldValues, SellerFileCipher } from '../ports/seller-file-cipher';
import type { SellerFileRepository } from '../ports/seller-file.repository';
import { MyFileRead } from './my-file-read.use-case';
import { MyFileSaveIdentifier } from './my-file-save-identifier.use-case';
import { ReviewRegisterCheckRead } from './review-register-check-read.use-case';
import type { BusinessFileRevision } from '../../domain/business-file-revision';
import type { TaxCheckReader } from '../ports/tax-check.reader';
import { RECHECK_SPARE, RecheckRegisters } from './recheck-registers.use-case';
import { recheckRegistersJob } from '../../presentation/jobs/recheck-registers.job';
import { ReviewRegisterRelookup } from './review-register-relookup.use-case';
import { FakeTaxControls } from '../../../../../test/support/tax-controls-fakes';
import { OwnTaxRegistrationRead } from './own-tax-registration-read.use-case';
import { OwnTaxReportCreate } from './own-tax-report-create.use-case';
import { OwnTaxReportWithdraw } from './own-tax-report-withdraw.use-case';
import { TaxRegistrationCheck } from './tax-registration-check.use-case';

// The register lookup of slice 4a (sellers design 3.4, 7.7, 6.5; data design 3.4), on both Market
// fixtures: the seller's save asks the Market's register through the `fake` adapter (no network),
// the quotas are reserved before the call and fail closed, results are kept per file and value,
// the seller sees one of three words and never a register value, and a reviewer reads the state.
// PostgreSQL, the real cipher and the HTTP layer are covered by test/db and the e2e suites.

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const ORIGIN = '203.0.113.7';

/** The register-lookup values per Market, as Market configuration will carry them (design 4.1). */
const SETTINGS = {
  AU: {
    kind: 'configured',
    adapter: FAKE_REGISTER_ADAPTER,
    maxResultAgeDays: 30,
    perAccountLimit: 5,
    perOriginLimit: 30,
    marketDailyBudget: 1000,
    legalSuffixes: ['pty ltd', 'limited'],
    showsRegisteredName: false,
  },
  ZZ: {
    kind: 'configured',
    adapter: FAKE_REGISTER_ADAPTER,
    maxResultAgeDays: 3,
    perAccountLimit: 2,
    perOriginLimit: 3,
    marketDailyBudget: 50,
    legalSuffixes: ['kk'],
    showsRegisteredName: false,
  },
} as const satisfies Record<string, RegisterLookupSettings>;

const FIXTURES = {
  AU: {
    rules: abnScheme,
    length: 11,
    address: { line1: '1 George St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
    postcode: '4000',
    otherPostcode: '2000',
  },
  ZZ: {
    rules: zzCorpNoScheme,
    length: 9,
    address: { street: '1 Main', district: 'Central', prefecture: 'ZB', postalCode: '1000001' },
    postcode: '1000001',
    otherPostcode: '2000500',
  },
} as const;

const market = (code: string): MarketContext => testMarketContext(code, 'default');

/** Valid numbers of the Market's scheme whose last digit is one of `last`, never repeated. */
function numbersFor(code: 'AU' | 'ZZ', count: number, last: readonly string[], skip = 0) {
  const { rules, length } = FIXTURES[code];
  return validIdentifiers(rules, length, count, last, skip);
}

/** Active-answer numbers (last digit 3 to 9), then one per outcome of the fake's table. */
const activeNumbers = (code: 'AU' | 'ZZ', count: number, skip = 0) =>
  numbersFor(code, count, ['3', '4', '5', '6', '7', '8', '9'], skip);
const notFoundNumber = (code: 'AU' | 'ZZ') => numbersFor(code, 1, ['0'])[0]!;
const cancelledNumber = (code: 'AU' | 'ZZ') => numbersFor(code, 1, ['1'])[0]!;
const unavailableNumber = (code: 'AU' | 'ZZ') => numbersFor(code, 1, ['2'])[0]!;

class FakeFiles implements SellerFileRepository {
  readonly stored = new Map<string, SellerFile['state']>();
  add(file: SellerFile): void {
    this.stored.set(`${file.state.marketId}|${file.state.sellerId}`, file.state);
  }
  addWithRoots(): Promise<boolean> {
    return Promise.reject(new Error('not used here'));
  }
  draftZones(): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    return Promise.reject(new Error('not used here'));
  }
  existingIds(): Promise<ReadonlySet<Id<'Seller'>>> {
    return Promise.reject(new Error('not used here'));
  }
  findById(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerFile | null> {
    const state = this.stored.get(`${market.marketId}|${sellerId}`);
    return Promise.resolve(state === undefined ? null : SellerFile.restore(state));
  }
  /** When set, the next `saveDraft` loses to a concurrent writer (optimistic version check). */
  conflictOnNextSave = false;
  hold(market: MarketContext, file: SellerFile): Promise<boolean> {
    const current = this.stored.get(`${market.marketId}|${file.state.sellerId}`);
    return Promise.resolve(current?.version === file.persistedVersion);
  }

  recordDecision(): Promise<boolean> {
    return Promise.reject(new Error('not used here'));
  }

  staleDecisionIntents(): Promise<readonly Id<'Seller'>[]> {
    return Promise.reject(new Error('not used here'));
  }

  recordChange(): Promise<boolean> {
    return Promise.reject(new Error('not used here'));
  }

  saveDraft(market: MarketContext, file: SellerFile): Promise<boolean> {
    if (this.conflictOnNextSave) {
      this.conflictOnNextSave = false;
      return Promise.resolve(false);
    }
    const key = `${market.marketId}|${file.state.sellerId}`;
    const current = this.stored.get(key);
    if (current === undefined || current.version !== file.persistedVersion) {
      return Promise.resolve(false);
    }
    this.stored.set(key, file.state);
    return Promise.resolve(true);
  }
}

/** Seals as a readable tag bound to Market, seller and field. */
class FakeCipher implements SellerFileCipher {
  seal<F extends SealedField>(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    field: F,
    value: SealedFieldValues[F],
  ): Promise<Result<Sealed<F>, { code: 'subject-key.destroyed' }>> {
    const plain = typeof value === 'string' ? value : addressToJson(value);
    const body = Buffer.from(plain).toString('base64url');
    return Promise.resolve(ok(`v1.${market.marketId}.${sellerId}.${field}.${body}` as Sealed<F>));
  }
  open<F extends SealedField>(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    field: F,
    sealed: Sealed<F>,
  ): Promise<Result<string, { code: 'subject-key.destroyed' }>> {
    const prefix = `v1.${market.marketId}.${sellerId}.${field}.`;
    if (!sealed.startsWith(prefix)) return Promise.reject(new Error('integrity'));
    return Promise.resolve(ok(Buffer.from(sealed.slice(prefix.length), 'base64url').toString()));
  }
}

class FakeCounters implements RateCounterRepository {
  readonly rows = new Map<string, { count: number; windowStartedAt: Temporal.Instant }>();
  failing = false;
  reserve(
    market: MarketContext,
    counters: readonly RateCounter[],
    now: Temporal.Instant,
  ): Promise<readonly RateReservation[]> {
    if (this.failing) return Promise.reject(new Error('counter store down'));
    return Promise.resolve(
      counters.map(({ limit, keyHash }) => {
        const key = `${market.marketId}|${limit.kind}|${Buffer.from(keyHash).toString('hex')}`;
        let row = this.rows.get(key);
        const ended =
          row !== undefined &&
          Temporal.Instant.compare(
            row.windowStartedAt.add({ minutes: limit.windowMinutes }),
            now,
          ) <= 0;
        if (row === undefined || ended) row = { count: 0, windowStartedAt: now };
        row = { ...row, count: row.count + 1 };
        this.rows.set(key, row);
        return { kind: limit.kind, count: row.count, windowStartedAt: row.windowStartedAt };
      }),
    );
  }
  release(): Promise<boolean> {
    return Promise.reject(new Error('not used here'));
  }

  purgeStartedBefore(): Promise<number> {
    return Promise.reject(new Error('not used here'));
  }
  /** How many counters of a kind exist (the keys are hashes, so only kinds can be read). */
  kinds(kind: string): number {
    return [...this.rows.keys()].filter((key) => key.split('|')[1] === kind).length;
  }
  /** The highest count among the counters of a kind. */
  top(kind: string): number {
    return Math.max(
      0,
      ...[...this.rows.entries()]
        .filter(([key]) => key.split('|')[1] === kind)
        .map(([, row]) => row.count),
    );
  }
}

interface Options {
  /** Overrides the Market's settings; `none` gives a Market with no register (AC 34). */
  readonly settings?: Partial<Record<'AU' | 'ZZ', RegisterLookupSettings>>;
  readonly answers?: ReadonlyMap<string, RegisterAnswer>;
}

function setUp(code: 'AU' | 'ZZ', options: Options = {}) {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const files = new FakeFiles();
  const cipher = new FakeCipher();
  const counters = new FakeCounters();
  const registerChecks = new InMemoryRegisterChecks();
  const taxProfiles = new InMemoryTaxProfiles();
  const fake = new FakeRegisterLookup(options.answers);
  const registerPolicy = new FixedRegisterLookupPolicy(
    options.settings === undefined ? { [code]: SETTINGS[code] } : { ...options.settings },
  );
  const unitOfWork: UnitOfWork = { run: (_market, work) => work(), runOnce: noRunOnce };
  const formats = new MarketConfigSellerFormats(markets);
  const policy = new MarketConfigSellerPolicy(markets);
  const identifierIndex = new HmacIdentifierIndex(new Uint8Array(32).fill(9));
  const counterKeys = new HmacRateCounterKeys(new Uint8Array(32).fill(7));
  const registerLookups = new MarketConfigRegisterLookups(
    registerPolicy,
    new Map([[FAKE_REGISTER_ADAPTER, fake]]),
  );
  const revisions = new InMemoryRevisions();
  const outbox = new RecordingOutbox();
  const access = new FakeAccess();
  const common = { unitOfWork, counters, counterKeys, clock, revisions, outbox };
  const identifierSchemes = new MarketConfigIdentifierSchemes(markets);
  const audits: { readonly by: string | null; readonly entry: AuditEntry }[] = [];
  const relookupDeps = {
    unitOfWork,
    files,
    registerChecks,
    registerLookups,
    registerPolicy,
    counters,
    counterKeys,
    taxProfiles,
    revisions,
    taxRecords: new InMemoryTaxRegistrations(taxProfiles),
    taxControls: new FakeTaxControls(),
    addressFormats: formats,
    identifierSchemes,
    cipher,
    audit: {
      record: (context: CallContext, entry: AuditEntry) => {
        const { actor } = context;
        audits.push({ by: actor.kind === 'authenticated' ? actor.accountId : null, entry });
        return Promise.resolve();
      },
    },
    outbox,
    ids,
    clock,
  };
  // The statements behind these reads are in test/db/sellers-tax-registration.db-spec.ts.
  const taxChecks = {
    load: { approved: 1, askedLastHour: 0, askedLastDay: 0 },
    due: [] as Id<'Seller'>[],
    asked: [] as { answeredBefore: string; triedBefore: string; limit: number }[],
    openChecks: () => Promise.reject(new Error('not used here')),
    recheckLoad: () => Promise.resolve(taxChecks.load),
    dueForRecheck: (
      _market: MarketContext,
      due: Parameters<TaxCheckReader['dueForRecheck']>[1],
    ): Promise<readonly Id<'Seller'>[]> => {
      taxChecks.asked.push({
        answeredBefore: due.answeredBefore.toString(),
        triedBefore: due.triedBefore.toString(),
        limit: due.limit,
      });
      const left = taxChecks.due.filter((sellerId) => !due.except.includes(sellerId));
      return Promise.resolve(left.slice(0, due.limit));
    },
  };
  return {
    audits,
    outbox,
    taxChecks,
    recheck: new RecheckRegisters(gate, { ...relookupDeps, taxChecks }),
    relookupDeps,
    relookup: new ReviewRegisterRelookup(gate, relookupDeps),
    taxCheck: new TaxRegistrationCheck(gate, relookupDeps),
    ownTax: new OwnTaxRegistrationRead(gate, relookupDeps),
    report: new OwnTaxReportCreate(gate, relookupDeps),
    withdrawReport: new OwnTaxReportWithdraw(gate, relookupDeps),
    revisions,
    taxRecords: relookupDeps.taxRecords,
    clock,
    ids,
    files,
    cipher,
    counters,
    registerChecks,
    taxProfiles,
    fake,
    identifierIndex,
    saveIdentifier: new MyFileSaveIdentifier(gate, {
      nameHasher: new FakeRegisterNameHasher(),
      contentFilter: NOTHING_BLOCKED,
      ...common,
      files,
      policy,
      identifierSchemes,
      identifierIndex,
      cipher,
      registerChecks,
      registerLookups,
      registerPolicy,
      taxProfiles,
      addressFormats: formats,
    }),
    access,
    read: new MyFileRead(gate, {
      unitOfWork,
      files,
      revisions,
      changesRequests: new InMemoryChangesRequests(),
      noteCipher: new FakeChangeNoteCipher(),
      sealer: new FakeSealer(),
      activityRequests: new InMemoryActivityRequests(),
      slugs: new InMemorySlugs(),
      accessReader: access,
      policy,
      identifierSchemes,
      cipher,
      addressFormats: formats,
      zones: formats,
      areas: { areaFor: () => Promise.resolve(null), lookup: () => Promise.resolve(() => null) },
      registerChecks,
      registerPolicy,
      clock,
    }),
    registerPolicy,
    review: new ReviewRegisterCheckRead(gate, {
      unitOfWork,
      files,
      revisions,
      registerChecks,
      registerPolicy,
      clock,
    }),
  };
}

type Setup = ReturnType<typeof setUp>;

function seller(t: Setup, code: string) {
  const sellerId = t.ids.next<'Seller'>();
  t.files.add(
    SellerFile.create({
      sellerId,
      marketId: market(code).marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: START,
    }),
  );
  t.access.set(sellerId, 'pending');
  const accountId = t.ids.next<'Account'>();
  const context: CallContext = testCallContext(
    market(code),
    testAuthenticatedActor(market(code), {
      population: 'seller',
      accountId,
      sessionId: t.ids.next<'Session'>(),
      sellerId,
    }),
  );
  return { sellerId, accountId, context };
}

function reviewer(t: Setup, code: string): CallContext {
  return testCallContext(
    market(code),
    testAuthenticatedActor(market(code), {
      population: 'admin',
      accountId: t.ids.next<'Account'>(),
      sessionId: t.ids.next<'Session'>(),
      sellerId: null,
    }),
  );
}

const logged: string[] = [];
beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
      logged.push(JSON.stringify(args[0]));
    });
  }
});
beforeEach(() => {
  logged.length = 0;
});
afterAll(() => jest.restoreAllMocks());

const indexOf = (t: Setup, code: 'AU' | 'ZZ', normalised: string) =>
  identifierIndexKeyOf(
    t.identifierIndex.of(market(code), FIXTURES[code].rules.scheme, normalised as never),
  );

describe.each(['AU', 'ZZ'] as const)('the register lookup in %s', (code) => {
  const settings = SETTINGS[code];
  const save = (
    t: Setup,
    context: CallContext,
    identifier: unknown,
    origin: string | null = ORIGIN,
  ) => t.saveIdentifier.execute(context, { identifier, origin });

  describe('a Market with no register (the `none` adapter, AC 34)', () => {
    it('reserves no lookup quota, calls nothing, writes no result and says nothing', async () => {
      const t = setUp(code, { settings: {} });
      const { context } = seller(t, code);
      const [number] = activeNumbers(code, 1);

      const saved = await save(t, context, number);

      expect(saved.ok && saved.value.registerResult).toBeNull();
      expect(t.fake.calls).toHaveLength(0);
      expect(t.registerChecks.count(market(code))).toBe(0);
      for (const kind of ['lookup.account', 'lookup.origin', 'lookup.market']) {
        expect(t.counters.kinds(kind)).toBe(0);
      }
    });

    it('needs no origin to save', async () => {
      const t = setUp(code, { settings: {} });
      const { context } = seller(t, code);
      const saved = await save(t, context, activeNumbers(code, 1)[0], null);
      expect(saved.ok).toBe(true);
    });
  });

  describe('the seller save', () => {
    it('asks the register once for a new value and keeps the result per file and value', async () => {
      const t = setUp(code);
      const { sellerId, accountId, context } = seller(t, code);
      const [number] = activeNumbers(code, 1);

      const saved = await save(t, context, number);

      expect(saved.ok && saved.value.registerResult).toBe('matched');
      expect(t.fake.calls).toEqual([
        { marketId: market(code).marketId, scheme: FIXTURES[code].rules.scheme },
      ]);
      const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number!));
      expect(row).toMatchObject({
        outcome: 'active',
        mismatches: [],
        definiteNegativeAt: null,
        checkedAt: START,
        checkedBy: { kind: 'seller', accountId },
      });
      // The three quotas were reserved before the call.
      expect(t.counters.top('lookup.account')).toBe(1);
      expect(t.counters.top('lookup.origin')).toBe(1);
      expect(t.counters.top('lookup.market')).toBe(1);
    });

    it('says the same one message for a number not found and a number cancelled', async () => {
      for (const number of [notFoundNumber(code), cancelledNumber(code)]) {
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        const saved = await save(t, context, number);
        expect(saved.ok && saved.value.registerResult).toBe('not-matched');
        const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number));
        expect(row?.definiteNegativeAt).toEqual(START);
      }
    });

    it('says could-not-be-checked for an unavailable register, a failing adapter and a failing store', async () => {
      const number = unavailableNumber(code);
      const t = setUp(code);
      const { sellerId, context } = seller(t, code);
      expect((await save(t, context, number)).ok).toBe(true);
      const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number));
      expect(row?.outcome).toBe('unavailable');
      expect(row?.definiteNegativeAt).toBeNull();

      const broken = setUp(code);
      broken.fake.failWith = new Error(`boom ${activeNumbers(code, 1)[0]}`);
      const owner = seller(broken, code);
      const [active] = activeNumbers(code, 1);
      const result = await save(broken, owner.context, active);
      expect(result.ok && result.value.registerResult).toBe('could-not-be-checked');
      expect(
        (
          await broken.registerChecks.find(
            market(code),
            owner.sellerId,
            indexOf(broken, code, active!),
          )
        )?.outcome,
      ).toBe('unavailable');
      // The adapter's message may quote the request: only its class name is logged.
      expect(logged.join('\n')).not.toContain(active);

      // A result store that is down fails before any call or save.
      const down = setUp(code);
      down.registerChecks.failing = true;
      const other = seller(down, code);
      expect(await save(down, other.context, active)).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      expect(down.fake.calls).toHaveLength(0);
    });

    it('does not ask again for the same value, and tells the stored result', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const [number] = activeNumbers(code, 1);
      await save(t, context, number);

      const again = await save(t, context, number);

      expect(again.ok && again.value.registerResult).toBe('matched');
      expect(t.fake.calls).toHaveLength(1);
      expect(t.counters.top('lookup.account')).toBe(1);
    });

    it('asks again for a value that comes back, because the draft changed in between, and leaves a cleared value without a result line', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const [first, second] = activeNumbers(code, 2);
      await save(t, context, first);
      await save(t, context, second);
      expect(t.fake.calls).toHaveLength(2);

      const cleared = await save(t, context, '  ');
      expect(cleared.ok && cleared.value.registerResult).toBeNull();

      // The result of `first` was compared against an older version of the draft. Even with the
      // clock standing still (an edit in the same instant), the version tells them apart.
      const back = await save(t, context, first);
      if (settings.perAccountLimit > 2) {
        expect(back.ok && back.value.registerResult).toBe('matched');
        expect(t.fake.calls).toHaveLength(3);
      } else {
        // The Market's account limit is already spent by the two values: the repeat counts.
        expect(!back.ok && back.error.code).toBe('lookup.limit');
        expect(t.fake.calls).toHaveLength(2);
      }
    });

    it('asks again when the result is older than the maximum age, and never for a definite negative', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const [number] = activeNumbers(code, 1);
      await save(t, context, number);
      t.clock.set(START.add({ hours: settings.maxResultAgeDays * 24, seconds: 1 }));

      await save(t, context, number);
      expect(t.fake.calls).toHaveLength(2);

      const negative = notFoundNumber(code);
      const owner = seller(t, code);
      await save(t, owner.context, negative);
      t.clock.set(START.add({ hours: settings.maxResultAgeDays * 24 * 10 }));
      const again = await save(t, owner.context, negative);
      expect(again.ok && again.value.registerResult).toBe('not-matched');
      expect(t.fake.calls).toHaveLength(3);
    });

    it('still says that a number was not found once the lookup is off, and asks nothing', async () => {
      const t = setUp(code);
      const refused = seller(t, code);
      await save(t, refused.context, notFoundNumber(code));
      const matched = seller(t, code);
      await save(t, matched.context, activeNumbers(code, 1)[0]);
      t.registerPolicy.set(code, { kind: 'none' });

      const again = await save(t, refused.context, notFoundNumber(code));
      expect(again.ok && again.value.registerResult).toBe('not-matched');
      const page = await t.read.execute(refused.context, {});
      expect(page.ok && page.value.registerResult).toBe('not-matched');
      const { sellerId } = refused;
      expect(await t.review.execute(reviewer(t, code), { sellerId })).toMatchObject({
        value: { lookup: 'none', state: 'negative', blocksSubmit: true, blocksApproval: true },
      });
      // An earlier match says nothing any more.
      const other = await t.read.execute(matched.context, {});
      expect(other.ok && other.value.registerResult).toBeNull();
      expect(t.fake.calls).toHaveLength(2);
    });

    it('does not share a result across sellers: the same value is asked again for another seller', async () => {
      const t = setUp(code);
      const [number] = activeNumbers(code, 1);
      const a = seller(t, code);
      const b = seller(t, code);

      await save(t, a.context, number);
      await save(t, b.context, number);

      expect(t.fake.calls).toHaveLength(2);
      expect(t.registerChecks.count(market(code))).toBe(2);
    });

    it('refuses a value the Market`s scheme does not accept before it asks anything', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const other = FIXTURES[code === 'AU' ? 'ZZ' : 'AU'];
      const foreign = numbersFor(code === 'AU' ? 'ZZ' : 'AU', 1, ['3'])[0]!;
      expect(other.rules.validate(foreign).ok).toBe(true);

      const saved = await save(t, context, foreign);

      expect(saved).toEqual({ ok: false, error: { code: 'identifier.format' } });
      expect(t.fake.calls).toHaveLength(0);
      expect(t.counters.kinds('lookup.account')).toBe(0);
    });
  });

  describe('quotas: reserved before the call, fail closed', () => {
    it('refuses the save of a new value above the per-account limit, creates no result and calls nothing', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      const numbers = activeNumbers(code, settings.perAccountLimit + 2);
      for (const number of numbers.slice(0, settings.perAccountLimit)) {
        expect((await save(t, owner.context, number)).ok).toBe(true);
      }
      const callsBefore = t.fake.calls.length;
      const refused = numbers[settings.perAccountLimit]!;

      const result = await save(t, owner.context, refused);

      expect(result).toEqual({
        ok: false,
        error: { code: 'lookup.limit', retryAfterSeconds: expect.any(Number) as unknown },
      });
      expect(
        !result.ok && 'retryAfterSeconds' in result.error && result.error.retryAfterSeconds,
      ).toBe(24 * 3600);
      // Not saved, no result row, no call, and the Market budget did not pay for the refusal.
      expect(t.fake.calls).toHaveLength(callsBefore);
      expect(t.registerChecks.count(market(code))).toBe(settings.perAccountLimit);
      expect(t.counters.top('lookup.market')).toBe(settings.perAccountLimit);
      const read = await t.read.execute(owner.context, {});
      expect(read.ok && read.value.identifier?.value).toBe(numbers[settings.perAccountLimit - 1]);
      // The value the file holds, saved again, is no change: its result is current and no quota
      // is spent, so it is still answered at the limit.
      const known = await save(t, owner.context, numbers[settings.perAccountLimit - 1]);
      expect(known.ok && known.value.registerResult).toBe('matched');
      expect(t.fake.calls).toHaveLength(callsBefore);
      // A value that comes back after other saves was compared against an older version of the
      // draft (slice 5, Hassan M1 residual): its result is stale, so it is due again and counts
      // against the limit like any lookup (data design 21: repeat lookups count).
      const back = await save(t, owner.context, numbers[0]);
      expect(back).toEqual({
        ok: false,
        error: { code: 'lookup.limit', retryAfterSeconds: expect.any(Number) as unknown },
      });
    });

    it('counts the limit per account, so another seller account is not refused by it', async () => {
      const t = setUp(code);
      const a = seller(t, code);
      const b = seller(t, code);
      const numbers = activeNumbers(code, settings.perAccountLimit + 1);
      for (const number of numbers.slice(0, settings.perAccountLimit))
        await save(t, a.context, number);
      expect((await save(t, a.context, numbers.at(-1))).ok).toBe(false);
      expect((await save(t, b.context, numbers.at(-1))).ok).toBe(true);
    });

    it('refuses above the per-origin limit with request.throttled and saves nothing', async () => {
      const t = setUp(code);
      const numbers = activeNumbers(code, settings.perOriginLimit + 1);
      for (const number of numbers.slice(0, settings.perOriginLimit)) {
        expect((await save(t, seller(t, code).context, number)).ok).toBe(true);
      }
      const last = seller(t, code);

      const refused = await save(t, last.context, numbers.at(-1));

      expect(refused).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: expect.any(Number) as unknown },
      });
      expect(t.fake.calls).toHaveLength(settings.perOriginLimit);
      const read = await t.read.execute(last.context, {});
      expect(read.ok && read.value.identifier).toBeNull();
      // Another origin is not affected.
      expect((await save(t, last.context, numbers.at(-1), '198.51.100.9')).ok).toBe(true);
    });

    it('fails closed when the origin cannot be read, and when the counter store is down', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const [number] = activeNumbers(code, 1);

      expect(await save(t, context, number, null)).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(t.fake.calls).toHaveLength(0);

      t.counters.failing = true;
      const down = await t.saveIdentifier.execute(context, { identifier: number, origin: ORIGIN });
      expect(down).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(t.fake.calls).toHaveLength(0);
      expect(t.registerChecks.count(market(code))).toBe(0);
    });

    it('writes no result and makes no call once the Market budget is spent, and logs the 80% alert once', async () => {
      const budget = 5;
      const t = setUp(code, {
        settings: {
          [code]: {
            ...settings,
            perAccountLimit: 10,
            perOriginLimit: 10,
            marketDailyBudget: budget,
          },
        },
      });
      const numbers = activeNumbers(code, budget + 1);
      for (const number of numbers.slice(0, budget)) await save(t, seller(t, code).context, number);
      expect(t.fake.calls).toHaveLength(budget);
      expect(logged.filter((line) => line.includes('market-budget-80-percent'))).toHaveLength(1);

      const over = seller(t, code);
      const result = await save(t, over.context, numbers.at(-1));

      expect(result.ok && result.value.registerResult).toBe('could-not-be-checked');
      expect(t.fake.calls).toHaveLength(budget);
      const row = await t.registerChecks.find(
        market(code),
        over.sellerId,
        indexOf(t, code, numbers.at(-1)!),
      );
      expect(row).toBeNull();
    });

    it('spends no quota on a save the aggregate refuses (an approved file)', async () => {
      const t = setUp(code);
      const { sellerId, context } = seller(t, code);
      const key = `${code}|${sellerId}`;
      t.files.stored.set(key, { ...t.files.stored.get(key)!, hasApprovedRevision: true });

      const refused = await save(t, context, activeNumbers(code, 1)[0]);

      expect(refused).toEqual({ ok: false, error: { code: 'file.change-request-required' } });
      expect(t.counters.kinds('lookup.account')).toBe(0);
      expect(t.fake.calls).toHaveLength(0);
    });
  });

  describe('the comparison with the draft (flags for the reviewer only)', () => {
    it('flags the name, the tax answer and the postcode that differ, and shows the seller only the word', async () => {
      const [number] = activeNumbers(code, 1);
      const t = setUp(code, {
        answers: new Map<string, RegisterAnswer>([
          [
            number!,
            {
              outcome: 'active',
              values: {
                businessName: 'Somebody Else Limited',
                registeredForIndirectTax: true,
                postcode: FIXTURES[code].otherPostcode,
                entityKind: null,
                indirectTaxRegisteredFrom: null,
              },
            },
          ],
        ]),
      });
      const { sellerId, context } = seller(t, code);
      const format = new MarketConfigSellerFormats(markets).formatOf(market(code))!;
      const address = parseAddress(FIXTURES[code].address, format, 'address');
      if (!address.ok) throw new Error('fixture address');
      const key = `${code}|${sellerId}`;
      const state = t.files.stored.get(key)!;
      const sealedOf = <F extends SealedField>(field: F, plain: string) =>
        `v1.${code}.${sellerId}.${field}.${Buffer.from(plain).toString('base64url')}` as Sealed<F>;
      t.files.stored.set(key, {
        ...state,
        draft: {
          ...state.draft,
          businessName: sealedOf('business-name', 'Al Noor Pty Ltd'),
          address: sealedOf('address', addressToJson(address.value)),
        },
      });
      const profile = SellerTaxProfile.restore({
        sellerId,
        marketId: market(code).marketId,
        version: 1,
        periods: [],
      });
      const zone = code === 'AU' ? 'Australia/Brisbane' : 'Pacific/Auckland';
      const recorded = profile.record({
        periodId: t.ids.next<'TaxRegistrationPeriod'>(),
        registeredForIndirectTax: false,
        effectiveFromLocal: null,
        zone,
        by: { kind: 'seller', accountId: t.ids.next<'Account'>() },
        now: START,
      });
      expect(recorded.ok).toBe(true);
      t.taxProfiles.profiles.set(key, profile);

      const saved = await save(t, context, number);

      expect(saved.ok && saved.value.registerResult).toBe('matched');
      const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number!));
      expect(row?.mismatches).toEqual(['business-name', 'indirect-tax-registration', 'postcode']);
      // The seller's answer holds no flag and no register value.
      const text = JSON.stringify(saved);
      expect(text).not.toContain('mismatch');
      expect(text).not.toContain('Somebody');
      const read = await t.read.execute(context, {});
      expect(JSON.stringify(read)).not.toContain('Somebody');
      expect(JSON.stringify(read)).not.toContain('mismatch');
    });

    it('flags nothing for a value the draft does not have yet', async () => {
      const [number] = activeNumbers(code, 1);
      const t = setUp(code, {
        answers: new Map<string, RegisterAnswer>([
          [
            number!,
            {
              outcome: 'active',
              values: {
                businessName: 'Anyone',
                registeredForIndirectTax: true,
                postcode: '9',
                entityKind: null,
                indirectTaxRegisteredFrom: null,
              },
            },
          ],
        ]),
      });
      const { sellerId, context } = seller(t, code);
      await save(t, context, number);
      const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number!));
      expect(row?.mismatches).toEqual([]);
    });

    describe('a draft that changed after the check (Hassan M1)', () => {
      const edit = (t: Setup, sellerId: Id<'Seller'>, name: string, at: Temporal.Instant) => {
        const key = `${code}|${sellerId}`;
        const state = t.files.stored.get(key)!;
        const sealed =
          `v1.${code}.${sellerId}.business-name.${Buffer.from(name).toString('base64url')}` as Sealed<'business-name'>;
        t.files.stored.set(key, {
          ...state,
          draft: { ...state.draft, businessName: sealed },
          lastChangedAt: at,
          version: state.version + 1,
        });
      };

      it('is not a clean active: the check made with a blank name goes stale, blocks approval and shows no flag to the seller', async () => {
        const [number] = activeNumbers(code, 1);
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        await save(t, context, number);
        const clean = await t.review.execute(reviewer(t, code), { sellerId });
        expect(clean.ok && clean.value).toMatchObject({ state: 'active', blocksApproval: false });

        t.clock.set(START.add({ hours: 1 }));
        edit(t, sellerId, 'Some Other Trader Pty Ltd', t.clock.now());

        const view = await t.review.execute(reviewer(t, code), { sellerId });
        expect(view.ok && view.value).toMatchObject({
          state: 'stale',
          staleReason: 'draft-changed',
          mismatches: [],
          blocksSubmit: false,
          blocksApproval: true,
        });
        const text = JSON.stringify(view);
        expect(text).not.toContain('Fake Trading');
        expect(text).not.toContain(number!);
        const read = await t.read.execute(context, {});
        expect(read.ok && read.value.registerResult).toBeNull();
      });

      it('stays active once the seller submits: the submission moves the file, not its content', async () => {
        const [number, other] = activeNumbers(code, 2);
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        await save(t, context, number);
        const index = indexOf(t, code, number!);
        const checked = (await t.registerChecks.find(market(code), sellerId, index))!;
        t.clock.set(START.add({ hours: 1 }));
        const key = `${code}|${sellerId}`;
        const state = t.files.stored.get(key)!;
        t.files.stored.set(key, {
          ...state,
          lastChangedAt: t.clock.now(),
          version: state.version + 1,
        });
        const submit = (identifierIndex: typeof index) =>
          t.revisions.force(market(code), {
            id: t.ids.next<'BusinessFileRevision'>(),
            sellerId,
            status: 'pending',
            identifierIndex,
            createdAt: t.clock.now(),
            register: { outcome: 'active', mismatches: [], checkedAt: checked.checkedAt },
          } as unknown as BusinessFileRevision);

        // A submission of another number says nothing about this one.
        submit(indexOf(t, code, other!));
        const another = await t.review.execute(reviewer(t, code), { sellerId });
        expect(another.ok && another.value).toMatchObject({ state: 'stale', blocksApproval: true });

        t.revisions.rows.clear();
        submit(index);
        const view = await t.review.execute(reviewer(t, code), { sellerId });
        expect(view.ok && view.value).toMatchObject({
          state: 'active',
          staleReason: null,
          blocksApproval: false,
        });
      });

      it('is stale when a name is saved while the register call is waiting (the race)', async () => {
        const [number] = activeNumbers(code, 1);
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        t.fake.whileWaiting = () => {
          t.clock.set(START.add({ minutes: 1 }));
          edit(t, sellerId, 'Some Other Trader Pty Ltd', t.clock.now());
          t.clock.set(START.add({ minutes: 2 }));
        };

        const saved = await save(t, context, number);

        expect(saved.ok).toBe(true);
        const view = await t.review.execute(reviewer(t, code), { sellerId });
        expect(view.ok && view.value).toMatchObject({
          state: 'stale',
          staleReason: 'draft-changed',
          mismatches: [],
          blocksApproval: true,
        });
        const file = t.files.stored.get(`${code}|${sellerId}`)!;
        const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number!));
        expect(row?.outcome).toBe('active');
        expect(Temporal.Instant.compare(row!.checkedAt, file.lastChangedAt)).toBeLessThan(0);
      });

      it('is stale when only the file version differs (same instant, same content timestamps)', async () => {
        const [number] = activeNumbers(code, 1);
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        await save(t, context, number);
        const clean = await t.review.execute(reviewer(t, code), { sellerId });
        expect(clean.ok && clean.value).toMatchObject({ state: 'active', blocksApproval: false });
        const cleanRead = await t.read.execute(context, {});
        expect(cleanRead.ok && cleanRead.value.registerResult).toBe('matched');

        const key = `${code}|${sellerId}`;
        const state = t.files.stored.get(key)!;
        // An edit the instants cannot see: the version moves, lastChangedAt does not.
        t.files.stored.set(key, { ...state, version: state.version + 1 });

        const view = await t.review.execute(reviewer(t, code), { sellerId });
        expect(view.ok && view.value).toMatchObject({
          state: 'stale',
          staleReason: 'draft-changed',
          mismatches: [],
          blocksApproval: true,
        });
        const read = await t.read.execute(context, {});
        expect(read.ok && read.value.registerResult).toBeNull();
      });

      it('asks again on the next save of the same value, with the same quotas, and now flags the name', async () => {
        const [number] = activeNumbers(code, 1);
        const t = setUp(code);
        const { sellerId, context } = seller(t, code);
        await save(t, context, number);
        t.clock.set(START.add({ hours: 1 }));
        edit(t, sellerId, 'Some Other Trader Pty Ltd', t.clock.now());

        const again = await save(t, context, number);

        expect(again.ok && again.value.registerResult).toBe('matched');
        expect(t.fake.calls).toHaveLength(2);
        expect(t.counters.top('lookup.account')).toBe(2);
        const row = await t.registerChecks.find(market(code), sellerId, indexOf(t, code, number!));
        expect(row?.mismatches).toEqual(['business-name']);
        const view = await t.review.execute(reviewer(t, code), { sellerId });
        expect(view.ok && view.value).toMatchObject({ state: 'active', staleReason: null });
        // Unchanged since the second check: no third call.
        await save(t, context, number);
        expect(t.fake.calls).toHaveLength(2);
      });

      it('leaves a definite negative sticky and an unavailable result as it was', async () => {
        const t = setUp(code);
        const a = seller(t, code);
        await save(t, a.context, notFoundNumber(code));
        const b = seller(t, code);
        await save(t, b.context, unavailableNumber(code));
        t.clock.set(START.add({ hours: 1 }));
        edit(t, a.sellerId, 'Some Other Trader Pty Ltd', t.clock.now());
        edit(t, b.sellerId, 'Some Other Trader Pty Ltd', t.clock.now());
        const calls = t.fake.calls.length;

        await save(t, a.context, notFoundNumber(code));
        await save(t, b.context, unavailableNumber(code));

        expect(t.fake.calls).toHaveLength(calls);
        const negative = await t.review.execute(reviewer(t, code), { sellerId: a.sellerId });
        const unavailable = await t.review.execute(reviewer(t, code), { sellerId: b.sellerId });
        expect(negative.ok && negative.value).toMatchObject({
          state: 'negative',
          staleReason: null,
        });
        expect(unavailable.ok && unavailable.value).toMatchObject({ state: 'unavailable' });
      });
    });
  });

  describe('registerCheckIsCurrent (slice 5 reads it) and its boundary', () => {
    const settingsOf = SETTINGS[code];
    /** A result compared against file version `version` (slice 5, Hassan M1 residual). */
    const checkOf = (
      outcome: 'active' | 'not-found' | 'unavailable',
      checkedAt: Temporal.Instant,
      version: number,
    ) =>
      registerCheckAfter(null, outcome, [], checkedAt, { kind: 'job', accountId: null }, version);
    const fileChangedAt = (t: Setup, at: Temporal.Instant, version?: number) => {
      const { sellerId } = seller(t, code);
      const stored = t.files.stored.get(`${code}|${sellerId}`)!;
      return SellerFile.restore({
        ...stored,
        lastChangedAt: at,
        version: version ?? stored.version,
      });
    };

    it('is true for a fresh active result and for a definite negative', () => {
      const t = setUp(code);
      const file = fileChangedAt(t, START);
      const v = file.state.version;
      expect(registerCheckIsCurrent(file, checkOf('active', START, v), START, settingsOf)).toBe(
        true,
      );
      expect(registerCheckIsCurrent(file, checkOf('not-found', START, v), START, settingsOf)).toBe(
        true,
      );
      // A negative never ages and is not moved by an edit, nor by another file version.
      const much = START.add({ hours: settingsOf.maxResultAgeDays * 24 * 10 });
      const edited = fileChangedAt(t, START.add({ hours: 1 }), v + 3);
      expect(registerCheckIsCurrent(edited, checkOf('not-found', START, v), much, settingsOf)).toBe(
        true,
      );
    });

    it('is false with no result, for unavailable, for an aged result and for a changed draft', () => {
      const t = setUp(code);
      const file = fileChangedAt(t, START);
      const v = file.state.version;
      expect(registerCheckIsCurrent(file, null, START, settingsOf)).toBe(false);
      expect(
        registerCheckIsCurrent(file, checkOf('unavailable', START, v), START, settingsOf),
      ).toBe(false);
      const aged = START.add({ hours: settingsOf.maxResultAgeDays * 24, seconds: 1 });
      expect(registerCheckIsCurrent(file, checkOf('active', START, v), aged, settingsOf)).toBe(
        false,
      );
      const edited = fileChangedAt(t, START.add({ hours: 1 }));
      expect(registerCheckIsCurrent(edited, checkOf('active', START, v), START, settingsOf)).toBe(
        false,
      );
    });

    it('counts a change at the very instant of the check as current, and one nanosecond later as stale', () => {
      const t = setUp(code);
      const equal = fileChangedAt(t, START);
      const v = equal.state.version;
      const check = checkOf('active', START, v);
      const later = fileChangedAt(t, START.add({ nanoseconds: 1 }));
      expect(registerCheckIsCurrent(equal, check, START, settingsOf)).toBe(true);
      expect(registerCheckIsCurrent(later, check, START, settingsOf)).toBe(false);
    });

    it('is false when the file is at another version than the one compared, whatever the instants say (Hassan M1 residual a, b)', () => {
      const t = setUp(code);
      const file = fileChangedAt(t, START);
      const v = file.state.version;
      // An edit in the same instant as the snapshot, and one whose stamp is not later than the
      // check (a clock behind): the instants say "current", the version says "changed".
      const sameInstant = fileChangedAt(t, START, v + 1);
      const behindClock = fileChangedAt(t, START.subtract({ seconds: 5 }), v + 1);
      const check = checkOf('active', START, v);
      expect(registerCheckIsCurrent(file, check, START, settingsOf)).toBe(true);
      expect(registerCheckIsCurrent(sameInstant, check, START, settingsOf)).toBe(false);
      expect(registerCheckIsCurrent(behindClock, check, START, settingsOf)).toBe(false);
      // Fail closed in the other direction too: a result that claims a later version.
      expect(registerCheckIsCurrent(file, checkOf('active', START, v + 1), START, settingsOf)).toBe(
        false,
      );
    });
  });

  describe('the seller view (my-file.read)', () => {
    it('tells the result of the saved number, and nothing when none is saved or the result is out of date', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      const empty = await t.read.execute(context, {});
      expect(empty.ok && empty.value.registerResult).toBeNull();

      const [number] = activeNumbers(code, 1);
      await save(t, context, number);
      const read = await t.read.execute(context, {});
      expect(read.ok && read.value.registerResult).toBe('matched');

      t.clock.set(START.add({ hours: settings.maxResultAgeDays * 24, seconds: 1 }));
      const old = await t.read.execute(context, {});
      expect(old.ok && old.value.registerResult).toBeNull();
    });

    it('shows no register line in a Market with none, even if a result row exists', async () => {
      const t = setUp(code, { settings: {} });
      const { sellerId, context } = seller(t, code);
      const [number] = activeNumbers(code, 1);
      await save(t, context, number);
      const read = await t.read.execute(context, {});
      expect(read.ok && read.value.registerResult).toBeNull();
      expect(t.registerChecks.count(market(code))).toBe(0);
      expect(sellerId).toBeDefined();
    });

    it('does not read another seller`s result: a seller of the same Market sees only its own file', async () => {
      const t = setUp(code);
      const a = seller(t, code);
      const b = seller(t, code);
      const [number] = activeNumbers(code, 1);
      await save(t, a.context, number);
      const read = await t.read.execute(b.context, {});
      expect(read.ok && read.value.registerResult).toBeNull();
    });
  });

  describe('who may read or save (the gate, ownership and a lost race)', () => {
    /** A check that admits only an admin account holding the reviewer permission. */
    const holders = new Set<string>();
    const strict: AuthorisationCheck = {
      check: (context) =>
        Promise.resolve(
          context.actor.kind === 'authenticated' &&
            context.actor.population === 'admin' &&
            holders.has(context.actor.accountId)
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    };
    const strictReview = (t: Setup) =>
      new ReviewRegisterCheckRead(createUseCaseGate(markets, strict), {
        unitOfWork: { run: (_market, work) => work(), runOnce: noRunOnce },
        files: t.files,
        revisions: t.revisions,
        registerChecks: t.registerChecks,
        registerPolicy: new FixedRegisterLookupPolicy({ [code]: SETTINGS[code] }),
        clock: t.clock,
      });
    const actorOf = (t: Setup, population: 'admin' | 'customer') =>
      testCallContext(
        market(code),
        testAuthenticatedActor(market(code), {
          population,
          accountId: t.ids.next<'Account'>(),
          sessionId: t.ids.next<'Session'>(),
          sellerId: null,
        }),
      );

    it('refuses a customer session and an admin session without the reviewer permission', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, activeNumbers(code, 1)[0]);
      const review = strictReview(t);

      for (const population of ['customer', 'admin'] as const) {
        const denied = await review.execute(actorOf(t, population), { sellerId: owner.sellerId });
        expect(denied).toEqual({ ok: false, error: { code: 'access.denied' } });
      }
      const holder = actorOf(t, 'admin');
      holders.add(holder.actor.kind === 'authenticated' ? holder.actor.accountId : '');
      const allowed = await review.execute(holder, { sellerId: owner.sellerId });
      expect(allowed.ok && allowed.value.state).toBe('active');
    });

    it("does not let one seller's account save an identifier on a file it does not own", async () => {
      const t = setUp(code);
      const victim = seller(t, code);
      const intruder = seller(t, code);
      // The intruder's session names a seller that has no file: nothing is created or touched.
      const stray = testCallContext(
        market(code),
        testAuthenticatedActor(market(code), {
          population: 'seller',
          accountId: intruder.accountId,
          sessionId: t.ids.next<'Session'>(),
          sellerId: t.ids.next<'Seller'>(),
        }),
      );

      const saved = await save(t, stray, activeNumbers(code, 1)[0]);

      expect(saved).toEqual({ ok: false, error: { code: 'file.not-found' } });
      expect(t.fake.calls).toHaveLength(0);
      expect(t.registerChecks.count(market(code))).toBe(0);
      const untouched = await t.files.findById(market(code), victim.sellerId);
      expect(untouched?.state.version).toBe(1);
    });

    it('keeps the spent quota and writes no result when the save loses to conflict.stale', async () => {
      const t = setUp(code);
      const { context } = seller(t, code);
      t.files.conflictOnNextSave = true;

      const saved = await save(t, context, activeNumbers(code, 1)[0]);

      expect(saved).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(t.counters.top('lookup.account')).toBe(1);
      expect(t.counters.top('lookup.origin')).toBe(1);
      expect(t.fake.calls).toHaveLength(0);
      expect(t.registerChecks.count(market(code))).toBe(0);
    });
  });

  describe('the reviewer view (review.register-check-read)', () => {
    it('reads the state, flags, instant and checker of the current number; never a value', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      const [number] = activeNumbers(code, 1);
      const before = await t.review.execute(reviewer(t, code), { sellerId: owner.sellerId });
      expect(before).toEqual({
        ok: true,
        value: {
          lookup: 'configured',
          registerNameStored: false,
          identifierSaved: false,
          state: 'not-performed',
          mismatches: [],
          staleReason: null,
          checkedAt: null,
          checkedBy: null,
          blocksSubmit: false,
          blocksApproval: true,
        },
      });

      await save(t, owner.context, number);
      const after = await t.review.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(after).toEqual({
        ok: true,
        value: {
          lookup: 'configured',
          registerNameStored: false,
          identifierSaved: true,
          state: 'active',
          mismatches: [],
          staleReason: null,
          checkedAt: START.toString(),
          checkedBy: 'seller',
          blocksSubmit: false,
          blocksApproval: false,
        },
      });
      const text = JSON.stringify(after);
      expect(text).not.toContain(number!);
      expect(text).not.toContain('Fake Trading');
    });

    it('shows a definite negative as blocking both the submission and the approval', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, notFoundNumber(code));
      const view = await t.review.execute(reviewer(t, code), { sellerId: owner.sellerId });
      expect(view.ok && view.value).toMatchObject({
        state: 'negative',
        blocksSubmit: true,
        blocksApproval: true,
      });
    });

    it('shows unavailable and stale as blocking approval only', async () => {
      const t = setUp(code);
      const a = seller(t, code);
      await save(t, a.context, unavailableNumber(code));
      const unavailable = await t.review.execute(reviewer(t, code), { sellerId: a.sellerId });
      expect(unavailable.ok && unavailable.value).toMatchObject({
        state: 'unavailable',
        blocksSubmit: false,
        blocksApproval: true,
      });

      const b = seller(t, code);
      await save(t, b.context, activeNumbers(code, 1)[0]);
      t.clock.set(START.add({ hours: settings.maxResultAgeDays * 24, seconds: 1 }));
      const stale = await t.review.execute(reviewer(t, code), { sellerId: b.sellerId });
      expect(stale.ok && stale.value).toMatchObject({
        state: 'stale',
        staleReason: 'aged',
        blocksSubmit: false,
        blocksApproval: true,
      });
    });

    it('says `none` for a Market with no register, with the state not-performed', async () => {
      const t = setUp(code, { settings: {} });
      const owner = seller(t, code);
      await save(t, owner.context, activeNumbers(code, 1)[0]);
      const view = await t.review.execute(reviewer(t, code), { sellerId: owner.sellerId });
      expect(view.ok && view.value).toMatchObject({
        lookup: 'none',
        identifierSaved: true,
        state: 'not-performed',
      });
    });

    it('answers file.not-found, byte-identical, for an unknown id, a malformed id, a non-string and another Market`s seller', async () => {
      const t = setUp(code);
      const other = code === 'AU' ? 'ZZ' : 'AU';
      const stranger = seller(t, other);
      const unknown = t.ids.next<'Seller'>();
      const answers = await Promise.all(
        [unknown, 'not-an-id', 42, null, undefined, stranger.sellerId].map((sellerId) =>
          t.review.execute(reviewer(t, code), { sellerId }),
        ),
      );
      for (const answer of answers) {
        expect(answer).toEqual(err({ code: 'file.not-found' }));
      }
    });
  });

  describe('the reviewer asks again (review.register-relookup, design 6.5, 7.7)', () => {
    /** A register whose answer for one number a test changes between two calls. */
    const changing = (number: string, first: RegisterAnswer) => {
      const answers = new Map<string, RegisterAnswer>([[number, first]]);
      return {
        t: setUp(code, { answers }),
        answer: (next: RegisterAnswer) => answers.set(number, next),
      };
    };
    const ACTIVE: RegisterAnswer = {
      outcome: 'active',
      values: {
        businessName: null,
        registeredForIndirectTax: null,
        postcode: null,
        entityKind: null,
        indirectTaxRegisteredFrom: null,
      },
    };
    const rowOf = (t: Setup, sellerId: Id<'Seller'>, number: string) =>
      t.registerChecks.find(market(code), sellerId, indexOf(t, code, number));

    it('clears a sticky "not found" and a "cancelled" when the register now says active', async () => {
      for (const outcome of ['not-found', 'cancelled'] as const) {
        const [number] = activeNumbers(code, 1);
        const { t, answer } = changing(number!, { outcome });
        const owner = seller(t, code);
        await save(t, owner.context, number);
        // A negative never ages, and the seller saving the same number again asks nothing.
        t.clock.set(START.add({ hours: 24 }));
        await save(t, owner.context, number);
        expect(t.fake.calls).toHaveLength(1);
        answer(ACTIVE);
        const admin = reviewer(t, code);

        const asked = await t.relookup.execute(admin, { sellerId: owner.sellerId });

        expect(asked).toEqual(ok({ answer: 'active', state: 'active' }));
        const adminId = admin.actor.kind === 'authenticated' ? admin.actor.accountId : null;
        expect(await rowOf(t, owner.sellerId, number!)).toMatchObject({
          outcome: 'active',
          definiteNegativeAt: null,
          checkedAt: START.add({ hours: 24 }),
          checkedBy: { kind: 'reviewer', accountId: adminId },
        });
        const view = await t.review.execute(admin, { sellerId: owner.sellerId });
        expect(view.ok && view.value).toMatchObject({
          state: 'active',
          checkedBy: 'reviewer',
          blocksSubmit: false,
          blocksApproval: false,
        });
        expect(t.audits).toEqual([
          {
            by: adminId,
            entry: expect.objectContaining({
              action: 'sellers.register.relookup-requested',
              before: { state: 'negative' },
              after: { answer: 'active', state: 'active' },
            }) as unknown,
          },
        ]);
      }
    });

    it('asks whatever the age of the last answer, and a new "not found" replaces an active one', async () => {
      const [number] = activeNumbers(code, 1);
      const { t, answer } = changing(number!, ACTIVE);
      const owner = seller(t, code);
      await save(t, owner.context, number);
      answer({ outcome: 'not-found' });

      const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(asked).toEqual(ok({ answer: 'not-found', state: 'negative' }));
      expect(t.fake.calls).toHaveLength(2);
    });

    it('leaves the earlier answer as it was when the register cannot be reached, and audits the try', async () => {
      const cases = [
        [{ outcome: 'not-found' }, 'negative'],
        [ACTIVE, 'active'],
      ] as const;
      for (const [first, state] of cases) {
        for (const broken of [false, true]) {
          const [number] = activeNumbers(code, 1);
          const { t, answer } = changing(number!, first);
          const owner = seller(t, code);
          await save(t, owner.context, number);
          const earlier = await rowOf(t, owner.sellerId, number!);
          if (broken) t.fake.failWith = new Error('connection reset');
          else answer({ outcome: 'unavailable' });

          const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

          expect(asked).toEqual(ok({ answer: 'unavailable', state }));
          expect(await rowOf(t, owner.sellerId, number!)).toEqual(earlier);
          expect(t.audits.map(({ entry }) => entry.after)).toEqual([
            { answer: 'unavailable', state },
          ]);
        }
      }
    });

    it('records "could not be reached" when there was no real answer before', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, unavailableNumber(code));
      t.clock.set(START.add({ minutes: 5 }));

      const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(asked).toEqual(ok({ answer: 'unavailable', state: 'unavailable' }));
      expect(await rowOf(t, owner.sellerId, unavailableNumber(code))).toMatchObject({
        checkedAt: START.add({ minutes: 5 }),
        checkedBy: { kind: 'reviewer' },
      });
    });

    it('allows 30 calls a day per admin, whichever the seller, and counts another admin apart', async () => {
      const t = setUp(code);
      const owners = [seller(t, code), seller(t, code)];
      const [number] = activeNumbers(code, 1);
      for (const owner of owners) await save(t, owner.context, number);
      const before = t.fake.calls.length;
      const admin = reviewer(t, code);
      for (let n = 0; n < 30; n += 1) {
        const asked = await t.relookup.execute(admin, { sellerId: owners[n % 2]!.sellerId });
        expect(asked.ok).toBe(true);
      }

      const refused = await t.relookup.execute(admin, { sellerId: owners[0]!.sellerId });

      expect(refused).toEqual(err({ code: 'lookup.limit', retryAfterSeconds: 86_400 }));
      expect(t.fake.calls).toHaveLength(before + 30);
      expect(t.audits).toHaveLength(30);
      // A reviewer's calls never spend the sellers' own limits.
      expect(t.counters.top('lookup.account')).toBe(1);
      expect(t.counters.top('lookup.origin')).toBe(2);
      const colleague = await t.relookup.execute(reviewer(t, code), {
        sellerId: owners[0]!.sellerId,
      });
      expect(colleague.ok).toBe(true);
      t.clock.set(START.add({ hours: 24 }));
      expect((await t.relookup.execute(admin, { sellerId: owners[0]!.sellerId })).ok).toBe(true);
    });

    it('refuses with the wait, asks nothing and changes nothing once the Market budget is spent', async () => {
      const t = setUp(code, { settings: { [code]: { ...settings, marketDailyBudget: 1 } } });
      const owner = seller(t, code);
      const number = notFoundNumber(code);
      await save(t, owner.context, number);
      const earlier = await rowOf(t, owner.sellerId, number);

      const refused = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(refused).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 86_400 }));
      expect(t.fake.calls).toHaveLength(1);
      expect(await rowOf(t, owner.sellerId, number)).toEqual(earlier);
      expect(t.audits).toHaveLength(0);
    });

    it('fails closed when the counters are down', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, notFoundNumber(code));
      t.counters.failing = true;
      expect(await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId })).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(t.fake.calls).toHaveLength(1);
    });

    it('refuses before any quota: no register, no number, an approved seller, a decision under way', async () => {
      const none = setUp(code, { settings: {} });
      const unlisted = seller(none, code);
      await save(none, unlisted.context, activeNumbers(code, 1)[0]);
      expect(
        await none.relookup.execute(reviewer(none, code), { sellerId: unlisted.sellerId }),
      ).toEqual(err({ code: 'review.no-register-lookup' }));

      const t = setUp(code);
      const empty = seller(t, code);
      const admin = reviewer(t, code);
      expect(await t.relookup.execute(admin, { sellerId: empty.sellerId })).toEqual(
        err({ code: 'file.incomplete', missing: ['identifier'] }),
      );

      const owner = seller(t, code);
      await save(t, owner.context, notFoundNumber(code));
      const key = `${code}|${owner.sellerId}`;
      const state = t.files.stored.get(key)!;
      t.files.stored.set(key, { ...state, hasApprovedRevision: true });
      expect(await t.relookup.execute(admin, { sellerId: owner.sellerId })).toEqual(
        err({ code: 'seller-access.wrong-state' }),
      );
      t.files.stored.set(key, {
        ...state,
        decisionIntent: { kind: 'approve-requested' } as unknown as typeof state.decisionIntent,
      });
      expect(await t.relookup.execute(admin, { sellerId: owner.sellerId })).toEqual(
        err({ code: 'file.decision-in-progress' }),
      );
      for (const setup of [none, t]) expect(setup.counters.kinds('lookup.admin')).toBe(0);
      expect(t.fake.calls).toHaveLength(1);
    });

    describe('"Check now" on an approved seller (ADR-0073 decision 3.1)', () => {
      const saying = (registered: boolean | null): RegisterAnswer => ({
        outcome: 'active',
        values: {
          businessName: null,
          registeredForIndirectTax: registered,
          postcode: null,
          entityKind: null,
          indirectTaxRegisteredFrom: registered === true ? '2020-07-01' : null,
        },
      });

      /** An approved seller, not registered since the start, whose register answers `answers`. */
      async function approved(
        answers: Map<string, RegisterAnswer>,
        number: string,
        t = setUp(code, { answers }),
      ) {
        const owner = seller(t, code);
        await save(t, owner.context, number);
        const key = `${code}|${owner.sellerId}`;
        const id = t.ids.next<'BusinessFileRevision'>();
        t.files.stored.set(key, { ...t.files.stored.get(key)!, hasApprovedRevision: true });
        t.revisions.force(market(code), {
          id,
          sellerId: owner.sellerId,
          status: 'approved',
          operatingTimezone: 'Australia/Brisbane',
          identifierIndex: indexOf(t, code, number),
        } as BusinessFileRevision);
        t.taxProfiles.addEmpty(market(code), owner.sellerId);
        const profile = (await t.taxProfiles.findBySellerId(market(code), owner.sellerId))!;
        const periodId = id as string as Id<'TaxRegistrationPeriod'>;
        profile.record({
          periodId,
          registeredForIndirectTax: false,
          effectiveFromLocal: null,
          zone: 'Australia/Brisbane',
          by: { kind: 'seller', accountId: owner.accountId },
          now: START,
        });
        await t.taxProfiles.save(market(code), profile);
        const standing = () => t.taxRecords.standing(market(code), owner.sellerId, periodId);
        const check = (minutes: number) => {
          t.clock.set(START.add({ minutes }));
          return t.taxCheck.execute(reviewer(t, code), { sellerId: owner.sellerId });
        };
        return { t, owner, standing, check };
      }

      it('stores the deadline at the first difference, and a match clears it', async () => {
        const [number] = activeNumbers(code, 1);
        const answers = new Map([[number!, saying(true)]]);
        const { t, owner, standing, check } = await approved(answers, number!);

        expect((await check(5)).ok).toBe(true);
        const deadline = START.add({ minutes: 5, hours: 24 * 14 });
        expect((await standing())?.difference?.deadline.equals(deadline)).toBe(true);
        // The register's own start date and the time of each check are kept.
        const kept = await t.registerChecks.latestLog(
          market(code),
          owner.sellerId,
          indexOf(t, code, number!),
          1,
        );
        expect(kept[0]).toMatchObject({
          checkedAt: START.add({ minutes: 5 }),
          tax: { registered: true, registeredFrom: Temporal.PlainDate.from('2020-07-01') },
        });

        // The seller is told once: only the check that opened the difference is announced.
        const announced = () => t.outbox.events.map(({ type, payload }) => ({ type, payload }));
        const differs = {
          type: 'sellers.tax-registration-differs.v1',
          payload: { sellerId: owner.sellerId },
        };
        expect(announced()).toEqual([differs]);

        answers.set(number!, saying(null));
        await check(6);
        expect(await standing()).toMatchObject({ lastCheck: { result: 'not-checked' } });
        expect((await standing())?.difference?.deadline.equals(deadline)).toBe(true);

        answers.set(number!, saying(false));
        await check(7);
        expect(await standing()).toMatchObject({ settled: { by: 'register' }, difference: null });
        expect(t.audits).toHaveLength(3);
        expect(announced()).toEqual([differs]);

        answers.set(number!, saying(true));
        await check(8);
        expect(announced()).toEqual([differs, differs]);
      });

      describe('a seller`s own report (tax section PR 4.1)', () => {
        const NEXT_DAY = START.add({ hours: 24 });
        /** An approved seller, not registered so far, a day later; the register answers `answer`. */
        async function reporting(answer: RegisterAnswer) {
          const [number] = activeNumbers(code, 1);
          const answers = new Map([[number!, answer]]);
          const made = await approved(answers, number!);
          const { t, owner } = made;
          t.clock.set(NEXT_DAY);
          t.fake.calls.length = 0;
          t.outbox.events.length = 0;
          const own = async () => {
            const read = await t.ownTax.execute(owner.context, {});
            if (!read.ok) throw new Error(read.error.code);
            return read.value;
          };
          const periods = async () =>
            (await t.taxProfiles.findBySellerId(market(code), owner.sellerId))!.periods;
          const report = (body: object, by = owner.context) => t.report.execute(by, { body });
          return { ...made, number: number!, answers, own, periods, report };
        }
        const FROM = START.toZonedDateTimeISO('Australia/Brisbane').toPlainDate().toString();
        const YES = { registered: true, effectiveFrom: FROM };

        it('takes effect from this moment when the register gives the same answer', async () => {
          const r = await reporting(saying(true));
          const sent = await r.report(YES);
          expect(sent).toMatchObject({ ok: true, value: { status: 'matched', version: 2 } });
          expect(await r.periods()).toMatchObject([
            { registeredForIndirectTax: false, validTo: NEXT_DAY },
            {
              registeredForIndirectTax: true,
              validFrom: NEXT_DAY,
              validTo: null,
              recordedBy: { kind: 'seller', accountId: r.owner.accountId },
            },
          ]);
          expect(await r.own()).toMatchObject({
            zone: 'Australia/Brisbane',
            answer: { registered: true, state: 'settled', settleBy: null },
            report: { status: 'matched', refusal: null, closedAt: NEXT_DAY },
          });
          // The change is announced; no difference is, and no reviewer's question is audited.
          expect(r.t.outbox.events.map((event) => event.type)).toEqual([
            'sellers.tax-registration-recorded.v1',
          ]);
          expect(r.t.audits.map(({ by, entry }) => [by, entry.action])).toEqual([
            [r.owner.accountId, 'sellers.tax-report.sent'],
            [r.owner.accountId, 'sellers.tax-report.closed'],
          ]);
          expect(JSON.stringify(r.t.audits)).not.toContain(r.number);
        });

        it.each([
          ['gives the other answer', saying(false)],
          ['hides the status', saying(null)],
          ['did not answer', { outcome: 'unavailable' }],
          ['calls the number cancelled', { outcome: 'cancelled' }],
        ] as const)('has no effect while the register %s', async (_name, answer) => {
          const r = await reporting(answer);
          const sent = await r.report(YES);
          expect(sent).toMatchObject({
            ok: true,
            value: { status: 'open', registered: true, version: 1 },
          });
          expect(r.t.fake.calls).toHaveLength(1);
          expect(await r.periods()).toHaveLength(1);
          expect((await r.own()).answer?.registered).toBe(false);
          expect(r.t.outbox.events).toEqual([]);
        });

        it('stands without a register, when the budget is spent and when the call fails', async () => {
          for (const broken of ['no register', 'no budget', 'no storing'] as const) {
            const r = await reporting(saying(true));
            const { registerPolicy, taxControls } = r.t.relookupDeps;
            if (broken === 'no register') registerPolicy.settingsOf = () => ({ kind: 'none' });
            if (broken === 'no budget') {
              registerPolicy.settingsOf = () => ({ ...settings, marketDailyBudget: 1 });
              // Another admin's question of the same day takes the only call.
              await r.t.taxCheck.execute(reviewer(r.t, code), { sellerId: r.owner.sellerId });
            }
            if (broken === 'no storing') {
              taxControls.differenceDays = () => Promise.reject(new Error('down'));
            }
            const before = r.t.fake.calls.length;
            expect(await r.report(YES)).toMatchObject({ ok: true, value: { status: 'open' } });
            expect(r.t.fake.calls).toHaveLength(broken === 'no storing' ? before + 1 : before);
            expect(await r.periods()).toHaveLength(1);
          }
        });

        it('takes effect later, when an admin`s or the monthly check gives the same answer', async () => {
          const r = await reporting({ outcome: 'unavailable' });
          await r.report(YES);
          r.answers.set(r.number, saying(true));
          r.t.clock.set(NEXT_DAY.add({ minutes: 5 }));
          r.t.taxChecks.due = [r.owner.sellerId];
          r.t.taxChecks.load = { approved: 1000, askedLastHour: 0, askedLastDay: 0 };
          await r.t.recheck.execute(testCallContext(market(code), 'system'), undefined);
          expect(await r.own()).toMatchObject({
            answer: { registered: true, state: 'settled' },
            report: { status: 'matched' },
          });
          expect(r.t.audits.at(-1)).toMatchObject({
            by: null,
            entry: { action: 'sellers.tax-report.closed' },
          });
        });

        it('settles the answer in force without a new period, and says so only once it differs', async () => {
          const r = await reporting(saying(true));
          await r.t.taxCheck.execute(reviewer(r.t, code), { sellerId: r.owner.sellerId });
          expect((await r.own()).answer).toMatchObject({ state: 'differs' });
          expect(await r.report({ registered: false })).toMatchObject({
            ok: true,
            value: { status: 'open', effectiveFromLocal: null },
          });
          r.answers.set(r.number, saying(false));
          r.t.clock.set(NEXT_DAY.add({ minutes: 5 }));
          await r.t.taxCheck.execute(reviewer(r.t, code), { sellerId: r.owner.sellerId });
          expect(await r.periods()).toHaveLength(1);
          expect(await r.own()).toMatchObject({
            answer: { registered: false, state: 'settled' },
            report: { status: 'matched' },
          });
          expect(await r.report({ registered: false })).toEqual(
            err({ code: 'tax.registration-unchanged' }),
          );
        });

        it('leaves the first period of a seller without an answer to an admin', async () => {
          const r = await reporting(saying(true));
          r.t.taxProfiles.addEmpty(market(code), r.owner.sellerId);
          expect(await r.report(YES)).toMatchObject({ ok: true, value: { status: 'open' } });
          expect(r.t.fake.calls).toHaveLength(1);
          expect(await r.periods()).toHaveLength(0);
        });

        it('stands when what became of it cannot be read, and is refused in an acting-as session', async () => {
          const r = await reporting(saying(false));
          const actor = {
            ...r.owner.context.actor,
            actingAs: { adminAccountId: r.owner.accountId },
          };
          const acting = { ...r.owner.context, actor } as unknown as typeof r.owner.context;
          expect(await r.report(YES, acting)).toEqual(err({ code: 'access.denied' }));
          const latest = r.t.taxRecords.latestReport.bind(r.t.taxRecords);
          let reads = 0;
          r.t.taxRecords.latestReport = (...args) => {
            reads += 1;
            return reads < 3 ? latest(...args) : Promise.reject(new Error('down'));
          };
          const sent = await r.report(YES);
          expect(sent).toMatchObject({ ok: true, value: { status: 'open' } });
          const body = { reportId: sent.ok ? sent.value.id : '', version: 1 };
          expect(await r.t.withdrawReport.execute(acting, { body })).toEqual(
            err({ code: 'access.denied' }),
          );
          expect(reads).toBeGreaterThanOrEqual(2);
        });

        it('is one at a time, three a day, and can be taken back', async () => {
          const r = await reporting(saying(false));
          const withdraw = (body: object, by = r.owner.context) =>
            r.t.withdrawReport.execute(by, { body });
          for (let n = 0; n < 3; n += 1) {
            const sent = await r.report(YES);
            if (!sent.ok) throw new Error(sent.error.code);
            const reportId = sent.value.id;
            expect(await r.report(YES)).toEqual(err({ code: 'tax-report.open-exists' }));
            expect(await withdraw({ reportId, version: 2 })).toEqual(
              err({ code: 'conflict.stale' }),
            );
            // Another seller meets nothing, as for an id that never was.
            expect(await withdraw({ reportId, version: 1 }, seller(r.t, code).context)).toEqual(
              err({ code: 'tax-report.not-open' }),
            );
            expect(await withdraw({ reportId, version: 1 })).toEqual(ok(undefined));
            expect(await withdraw({ reportId, version: 2 })).toEqual(
              err({ code: 'tax-report.not-open' }),
            );
          }
          expect(await r.report(YES)).toEqual(err({ code: 'tax-report.too-many' }));
          expect((await r.own()).report?.status).toBe('withdrawn');
          expect(r.t.fake.calls).toHaveLength(3);
          r.t.clock.advance(Temporal.Duration.from({ hours: 25 }));
          expect((await r.report(YES)).ok).toBe(true);
        });

        it('refuses a body it does not know, and an admin`s session', async () => {
          const r = await reporting(saying(true));
          const fields = async (body: object) => {
            const refused = await r.report(body);
            return refused.ok || refused.error.code !== 'validation.failed'
              ? null
              : refused.error.fields;
          };
          expect(await fields({})).toEqual([{ path: 'registered', code: 'required' }]);
          expect(await fields({ registered: true })).toEqual([
            { path: 'effectiveFrom', code: 'required' },
          ]);
          expect(await fields({ registered: true, effectiveFrom: '2026-02-30' })).toEqual([
            { path: 'effectiveFrom', code: 'format' },
          ]);
          expect(await fields({ ...YES, sellerId: 'x' })).toEqual([
            { path: 'sellerId', code: 'unknown-field' },
          ]);
          expect(await r.report(YES, reviewer(r.t, code))).toEqual(err({ code: 'access.denied' }));
          expect(await r.periods()).toHaveLength(1);
        });
      });

      describe('sellers.recheck-registers, the monthly job', () => {
        const system = testCallContext(market(code), 'system');
        const IN_A_MONTH = START.add({ hours: 24 * 31 });
        const run = async (t: Setup) => {
          const done = await t.recheck.execute(system, undefined);
          if (!done.ok) throw new Error('refused');
          return done.value;
        };
        /** `count` approved sellers of one Market, all due, whose register answers `answer`. */
        async function due(count: number, answer: RegisterAnswer) {
          const numbers = activeNumbers(code, count);
          const answers = new Map(numbers.map((number) => [number, answer]));
          const t = setUp(code, { answers });
          const sellers = [];
          for (const number of numbers) {
            const { owner, standing } = await approved(answers, number, t);
            sellers.push({ number, sellerId: owner.sellerId, standing });
            t.clock.advance(Temporal.Duration.from({ hours: 24 }));
          }
          t.clock.set(IN_A_MONTH);
          t.counters.rows.clear();
          t.fake.calls.length = 0;
          t.taxChecks.due = sellers.map((one) => one.sellerId);
          // So many sellers that an hour's part of the month's work is the whole list.
          const hours = settings.maxResultAgeDays * 16;
          t.taxChecks.load = { approved: count * hours, askedLastHour: 0, askedLastDay: 0 };
          return { t, answers, sellers };
        }

        it('does nothing in a Market without a register or without its key', async () => {
          const t = setUp(code, { settings: {} });
          t.taxChecks.due = [seller(t, code).sellerId];
          expect(await run(t)).toEqual({
            asked: 0,
            answered: 0,
            failed: 0,
            stopped: 'no-register',
          });
          expect(t.taxChecks.asked).toEqual([]);
          expect(t.counters.rows.size).toBe(0);
          await recheckRegistersJob(t.recheck).run(system as never);
        });

        it('opens a difference, tells the seller, and leaves no audit row of a person', async () => {
          const { t, sellers } = await due(1, saying(true));
          const [one] = sellers;
          expect(await run(t)).toEqual({ asked: 1, answered: 1, failed: 0, stopped: null });

          const deadline = IN_A_MONTH.add({ hours: 24 * 14 });
          expect((await one!.standing())?.difference?.deadline.equals(deadline)).toBe(true);
          expect(t.outbox.events.map((event) => event.payload)).toEqual([
            { sellerId: one!.sellerId },
          ]);
          const index = indexOf(t, code, one!.number);
          expect(await t.registerChecks.latestLog(market(code), one!.sellerId, index, 1)).toEqual([
            expect.objectContaining({ checkedBy: { kind: 'job', accountId: null } }),
          ]);
          expect(t.audits).toEqual([]);
          expect(t.counters.top('lookup.market')).toBe(1);
          expect(t.counters.kinds('lookup.admin')).toBe(0);
          // Asked for the sellers without an answer for the Market's maximum age, or a try for a day.
          expect(t.taxChecks.asked).toHaveLength(1);
          expect(t.taxChecks.asked).toEqual([
            {
              answeredBefore: IN_A_MONTH.subtract({
                hours: 24 * settings.maxResultAgeDays,
              }).toString(),
              triedBefore: IN_A_MONTH.subtract({ hours: 24 }).toString(),
              limit: 1 + RECHECK_SPARE,
            },
          ]);
        });

        it('settles a seller whose answer the register confirms, and tells nobody', async () => {
          const { t, sellers } = await due(1, saying(false));
          await run(t);
          expect(await sellers[0]!.standing()).toMatchObject({
            settled: { by: 'register' },
            difference: null,
          });
          expect(t.outbox.events).toEqual([]);
        });

        it.each([
          ['did not answer', { outcome: 'unavailable' }],
          ['hides the status', saying(null)],
        ] as const)('marks nobody when the register %s', async (_name, answer) => {
          const { t, sellers } = await due(1, saying(false));
          await run(t);
          const { settled } = (await sellers[0]!.standing())!;
          const index = indexOf(t, code, sellers[0]!.number);
          const before = await t.registerChecks.find(market(code), sellers[0]!.sellerId, index);

          t.clock.advance(Temporal.Duration.from({ hours: 24 * 31 }));
          t.fake.whileWaiting = null;
          (t.fake as unknown as { answers: Map<string, RegisterAnswer> }).answers.set(
            sellers[0]!.number,
            answer,
          );
          expect((await run(t)).asked).toBe(1);

          expect(await sellers[0]!.standing()).toMatchObject({
            settled,
            difference: null,
            lastCheck: { result: 'not-checked' },
          });
          expect(t.outbox.events).toEqual([]);
          if (answer.outcome === 'unavailable') {
            expect(await t.registerChecks.find(market(code), sellers[0]!.sellerId, index)).toEqual(
              before,
            );
          }
        });

        it('stops after three calls in a row without an answer', async () => {
          const { t } = await due(5, { outcome: 'unavailable' });
          // Above the hourly part of a small budget the batch is cut: enough for this case.
          t.relookupDeps.registerPolicy.settingsOf = () => ({
            ...settings,
            marketDailyBudget: 1000,
          });
          expect(await run(t)).toEqual({
            asked: 3,
            answered: 0,
            failed: 0,
            stopped: 'register-down',
          });
          expect(t.fake.calls).toHaveLength(3);
        });

        it('stops at the Market budget and when its counters are down', async () => {
          const { t } = await due(2, saying(false));
          t.relookupDeps.registerPolicy.settingsOf = () => ({ ...settings, marketDailyBudget: 50 });
          for (let n = 0; n < 50; n += 1) {
            await t.relookup.execute(reviewer(t, code), { sellerId: t.taxChecks.due[0] });
          }
          t.counters.failing = true;
          expect((await run(t)).stopped).toBe('budget');
          expect(t.fake.calls).toEqual([]);
        });

        it('stops in time, so that it ends before its lock does', async () => {
          const { t } = await due(2, saying(false));
          t.relookupDeps.registerPolicy.settingsOf = () => ({
            ...settings,
            marketDailyBudget: 1000,
          });
          t.fake.whileWaiting = () => t.clock.advance(Temporal.Duration.from({ seconds: 91 }));
          expect(await run(t)).toMatchObject({ asked: 1, stopped: 'time' });
        });

        it('goes on past a seller it cannot ask about, and the run is logged as failed', async () => {
          const { t, sellers } = await due(1, saying(false));
          const broken = seller(t, code).sellerId;
          const deciding = sellers[0]!.sellerId;
          t.taxChecks.due = [broken, deciding];
          expect(await run(t)).toEqual({ asked: 1, answered: 1, failed: 1, stopped: null });
          await expect(recheckRegistersJob(t.recheck).run(system as never)).rejects.toThrow(
            '1 sellers failed',
          );
          const key = `${code}|${deciding}`;
          t.files.stored.set(key, {
            ...t.files.stored.get(key)!,
            decisionIntent: { kind: 'approve-requested' } as never,
          });
          t.taxChecks.due = [deciding];
          expect(await run(t)).toEqual({ asked: 0, answered: 0, failed: 0, stopped: null });
        });

        it('reaches a healthy seller behind any number of broken ones, and reserves no call for those', async () => {
          const { t, sellers } = await due(1, saying(false));
          const broken = Array.from(
            { length: 2 * RECHECK_SPARE + 5 },
            () => seller(t, code).sellerId,
          );
          t.taxChecks.due = [...broken, sellers[0]!.sellerId];
          expect(await run(t)).toEqual({
            asked: 1,
            answered: 1,
            failed: broken.length,
            stopped: null,
          });
          expect(t.counters.top('lookup.market')).toBe(1);
        });

        it('logs a call whose answer could not be stored, so that the seller waits its turn', async () => {
          const { t, sellers } = await due(1, saying(true));
          const [one] = sellers;
          const index = indexOf(t, code, one!.number);
          t.relookupDeps.taxControls.differenceDays = () => Promise.reject(new Error('down'));
          expect(await run(t)).toEqual({ asked: 0, answered: 0, failed: 1, stopped: null });
          expect(await t.registerChecks.latestLog(market(code), one!.sellerId, index, 1)).toEqual([
            expect.objectContaining({
              outcome: 'unavailable',
              checkedBy: { kind: 'job', accountId: null },
            }),
          ]);
          expect((await one!.standing())?.difference ?? null).toBeNull();
          expect(t.outbox.events).toEqual([]);
        });

        it('asks nobody once the hour has done its part', async () => {
          const { t } = await due(1, saying(false));
          t.taxChecks.load = { approved: 10, askedLastHour: 1, askedLastDay: 1 };
          expect((await run(t)).asked).toBe(0);
          expect(t.taxChecks.asked).toEqual([]);
        });

        it('never puts the number or an answer in a log', async () => {
          const { t, sellers } = await due(1, saying(true));
          logged.length = 0;
          await recheckRegistersJob(t.recheck).run(system as never);
          const text = logged.join('\n');
          expect(text).toContain('sellers.recheck-registers');
          expect(text).not.toContain(sellers[0]!.number);
          expect(text).not.toContain('registered');

          // Nor that the register knows no such number.
          const other = await due(1, { outcome: 'cancelled' });
          logged.length = 0;
          await recheckRegistersJob(other.t.recheck).run(system as never);
          expect(logged.join('\n')).not.toMatch(/negative|cancelled/u);
        });
      });

      it('is not for a seller at sign-up, nor for a seller session', async () => {
        const t = setUp(code);
        const owner = seller(t, code);
        await save(t, owner.context, activeNumbers(code, 1)[0]);
        expect(await t.taxCheck.execute(reviewer(t, code), { sellerId: owner.sellerId })).toEqual(
          err({ code: 'seller-access.wrong-state' }),
        );
        expect(await t.taxCheck.execute(owner.context, { sellerId: owner.sellerId })).toEqual(
          err({ code: 'access.denied' }),
        );
      });
    });

    it('answers file.not-found, byte-identical, for an unknown or malformed id and another Market`s seller', async () => {
      const t = setUp(code);
      const stranger = seller(t, code === 'AU' ? 'ZZ' : 'AU');
      for (const sellerId of [
        t.ids.next<'Seller'>(),
        'not-an-id',
        42,
        undefined,
        stranger.sellerId,
      ]) {
        expect(await t.relookup.execute(reviewer(t, code), { sellerId })).toEqual(
          err({ code: 'file.not-found' }),
        );
      }
      expect(t.counters.kinds('lookup.admin')).toBe(0);
    });

    it('answers conflict.stale when the seller saves another number while the register is asked', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      const number = notFoundNumber(code);
      const [other] = activeNumbers(code, 1);
      await save(t, owner.context, number);
      t.fake.whileWaiting = async () => {
        t.fake.whileWaiting = null;
        await save(t, owner.context, other);
      };

      const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(asked).toEqual(err({ code: 'conflict.stale' }));
      // The new number keeps its own answer.
      expect(await rowOf(t, owner.sellerId, other!)).toMatchObject({
        outcome: 'active',
        checkedBy: { kind: 'seller' },
      });
    });

    it('never lets a late answer replace one that was stored while it waited', async () => {
      const [number] = activeNumbers(code, 1);
      const { t, answer } = changing(number!, { outcome: 'unavailable' });
      const owner = seller(t, code);
      await save(t, owner.context, number);
      // The slow call gets "active"; a second reviewer's call starts later and stores "not found".
      t.fake.whileWaiting = async () => {
        t.fake.whileWaiting = null;
        t.clock.set(START.add({ seconds: 2 }));
        answer({ outcome: 'not-found' });
        const second = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });
        expect(second).toEqual(ok({ answer: 'not-found', state: 'negative' }));
        answer(ACTIVE);
      };

      const slow = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(slow).toEqual(err({ code: 'conflict.stale' }));
      expect((await rowOf(t, owner.sellerId, number!))?.outcome).toBe('not-found');
      expect(t.audits.map(({ entry }) => entry.after)).toEqual([
        { answer: 'not-found', state: 'negative' },
        { answer: 'active', state: 'negative' },
      ]);
    });

    it('warns with the seller when a negative arrives while an approval is under way', async () => {
      const [number] = activeNumbers(code, 1);
      const { t, answer } = changing(number!, ACTIVE);
      const owner = seller(t, code);
      await save(t, owner.context, number);
      answer({ outcome: 'cancelled' });
      t.fake.whileWaiting = () => {
        const key = `${code}|${owner.sellerId}`;
        t.files.stored.set(key, { ...t.files.stored.get(key)!, hasApprovedRevision: true });
      };

      const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });

      expect(asked).toEqual(ok({ answer: 'cancelled', state: 'negative' }));
      const warning = logged.find((line) => line.includes('negative-during-decision'));
      expect(warning).toContain(owner.sellerId);
    });

    it('logs who asked for whom when the answer and its audit row cannot be stored', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, notFoundNumber(code));
      t.registerChecks.failing = true;
      const admin = reviewer(t, code);

      const asked = await t.relookup.execute(admin, { sellerId: owner.sellerId });

      expect(asked).toEqual(err({ code: 'sellers.unavailable' }));
      const line = logged.find((text) => text.includes('not-audited'));
      expect(line).toContain(owner.sellerId);
      expect(line).toContain(admin.actor.kind === 'authenticated' ? admin.actor.accountId : '-');
    });

    it('is refused without the reviewer permission, and to a seller', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      await save(t, owner.context, notFoundNumber(code));
      const deny: AuthorisationCheck = {
        check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
      };
      const strict = new ReviewRegisterRelookup(createUseCaseGate(markets, deny), t.relookupDeps);
      for (const context of [reviewer(t, code), owner.context]) {
        expect(await strict.execute(context, { sellerId: owner.sellerId })).toEqual(
          err({ code: 'access.denied' }),
        );
      }
      expect(t.fake.calls).toHaveLength(1);
    });

    it('never puts the number, its index or a register value in a log or an audit row', async () => {
      const t = setUp(code);
      const owner = seller(t, code);
      const [number] = activeNumbers(code, 1);
      await save(t, owner.context, number);
      t.fake.failWith = new Error(`boom ${number}`);
      await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });
      t.fake.failWith = null;
      const asked = await t.relookup.execute(reviewer(t, code), { sellerId: owner.sellerId });
      const text = [...logged, JSON.stringify([t.audits, asked])].join('\n');
      expect(text).toContain('sellers.review-register-relookup');
      expect(text).not.toContain(number);
      expect(text).not.toContain(Buffer.from(indexOf(t, code, number!)).toString('hex'));
      expect(text).not.toContain('Fake Trading');
    });
  });

  it('never writes the number, its keyed index or a register value to a log', async () => {
    const t = setUp(code);
    const owner = seller(t, code);
    const [number] = activeNumbers(code, 1);
    await save(t, owner.context, number);
    await save(t, owner.context, notFoundNumber(code));
    await t.review.execute(reviewer(t, code), { sellerId: owner.sellerId });
    const text = logged.join('\n');
    expect(text.length).toBeGreaterThan(0);
    expect(text).not.toContain(number);
    expect(text).not.toContain(notFoundNumber(code));
    expect(text).not.toContain(Buffer.from(indexOf(t, code, number!)).toString('hex'));
    expect(text).not.toContain('Fake Trading');
  });
});
