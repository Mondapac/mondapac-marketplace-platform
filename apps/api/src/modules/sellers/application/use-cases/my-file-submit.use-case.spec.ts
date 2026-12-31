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
import { CHANGE_PARTS } from '../../domain/changes-request';
import {
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
  InMemoryTaxProfiles,
  validIdentifiers,
  FakeRegisterNameHasher,
  NOTHING_BLOCKED,
} from '../../../../../test/support/sellers-register-fakes';
import {
  FakeAccess,
  FakeChangeNoteCipher,
  FakeSealer,
  InMemoryActivityRequests,
  InMemoryChangesRequests,
  InMemoryCounters,
  InMemoryFiles,
  InMemoryRevisions,
  InMemorySlugs,
  ReadableCipher,
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { configReviewAnswer } from '../../../../../test/support/review-answer-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { SellerFile, type SellerFileDraft } from '../../domain/seller-file';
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
import type { RegisterLookupSettings } from '../ports/register-lookup-policy';
import type { ServiceAreas } from '../ports/seller-market-formats';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import { MyFileRead } from './my-file-read.use-case';
import { MyFileSaveAddress } from './my-file-save-address.use-case';
import { MyFileSaveGeneral } from './my-file-save-general.use-case';
import { MyFileSaveIdentifier } from './my-file-save-identifier.use-case';
import { MyFileSaveSlug } from './my-file-save-slug.use-case';
import { MyFileSubmit } from './my-file-submit.use-case';
import { MyFileWithdraw } from './my-file-withdraw.use-case';
import {
  AGREED,
  FakeSellerDocuments,
  TEST_AGREEMENT,
} from '../../../../../test/support/seller-agreement';

// The submission, the withdrawal and the withdraw-on-edit of slice 5b (sellers design 3.1, 6.2,
// 6.5, 7.3, 7.4), on both Market fixtures, in memory. The fakes keep the compare-and-set rules, the
// unique keys and a rollback on `err`, so a refusal after a write is shown to leave nothing behind.
// The races of Hassan's review run as hooks inside the fakes. PostgreSQL (row locks, the real
// unique keys, grants) is covered by test/db/sellers-submit.db-spec.ts.

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const ORIGIN = '203.0.113.7';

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
    perOriginLimit: 30,
    marketDailyBudget: 1000,
    legalSuffixes: ['kk'],
    showsRegisteredName: false,
  },
} as const satisfies Record<string, RegisterLookupSettings>;

/** Per Market: an address, the field to edit, the scheme and the required-ness of the number. */
const FIXTURES = {
  AU: {
    address: { line1: '1 George St', suburb: 'Brisbane', state: 'QLD', postcode: '4000' },
    editLine: 'line1',
    rules: abnScheme,
    length: 11,
    required: true,
  },
  ZZ: {
    address: { street: '1 Main', district: 'Central', prefecture: 'ZB', postalCode: '1000001' },
    editLine: 'street',
    rules: zzCorpNoScheme,
    length: 9,
    required: false,
  },
} as const;

/** By when an application sent at START is answered: the end of Tuesday the 13th in both Markets. */
const DUE = {
  // 20:00 on a Thursday, after the cut-off: Monday and Tuesday.
  AU: Temporal.Instant.from('2026-10-13T13:59:59Z'),
  // 19:00 on a Thursday, after the cut-off: Saturday, Monday and Tuesday.
  ZZ: Temporal.Instant.from('2026-10-13T14:59:59Z'),
};

const GENERAL = {
  storeName: 'Al Noor Grocer',
  businessName: 'Al Noor Pty Ltd',
  phone: '+61 7 3000 0000',
  contactEmail: 'shop@example.com',
};

const market = (code: string): MarketContext => testMarketContext(code, 'default');

function setUp(code: 'AU' | 'ZZ', register: 'configured' | 'none' = 'configured') {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const files = new InMemoryFiles();
  const revisions = new InMemoryRevisions();
  const changesRequests = new InMemoryChangesRequests();
  const noteCipher = new FakeChangeNoteCipher();
  const outbox = new RecordingOutbox();
  const slugs = new InMemorySlugs();
  const counters = new InMemoryCounters();
  const registerChecks = new InMemoryRegisterChecks();
  const taxProfiles = new InMemoryTaxProfiles();
  const unitOfWork = new TransactionalUnitOfWork([
    files,
    revisions,
    outbox,
    slugs,
    counters,
    registerChecks,
  ]);
  const cipher = new ReadableCipher();
  const sealer = new FakeSealer();
  const activityRequests = new InMemoryActivityRequests();
  const access = new FakeAccess();
  const fake = new FakeRegisterLookup();
  const registerPolicy = new FixedRegisterLookupPolicy(
    register === 'configured' ? { [code]: SETTINGS[code] } : {},
  );
  const registerLookups = new MarketConfigRegisterLookups(
    registerPolicy,
    new Map([[FAKE_REGISTER_ADAPTER, fake]]),
  );
  const formats = new MarketConfigSellerFormats(markets);
  const realPolicy = new MarketConfigSellerPolicy(markets);
  const extraReserved: { slug: string | null } = { slug: null };
  const policy: SellerMarketPolicy = {
    approvalRequired: (m) => realPolicy.approvalRequired(m),
    businessIdentifier: (m) => realPolicy.businessIdentifier(m),
    timezone: (m) => realPolicy.timezone(m),
    reservedWords: (m) => {
      const words = realPolicy.reservedWords(m);
      if (words === null || extraReserved.slug === null) return words;
      return { ...words, slugs: new Set([...words.slugs, extraReserved.slug]) };
    },
  };
  const areaState: { open: boolean; area: boolean; code: string } = {
    open: true,
    area: true,
    code: 'test-area',
  };
  const placed = () =>
    areaState.area ? { code: areaState.code, sellerOnboardingEnabled: areaState.open } : null;
  const areas: ServiceAreas = {
    areaFor: () => Promise.resolve(placed()),
    lookup: () => Promise.resolve(placed),
  };
  // The Market's area-set lock (ADR-0060 decision 7): records each mode; `onLock` stands for an
  // area change that commits just before the lock is granted.
  const areaLock = {
    modes: [] as ('shared' | 'exclusive')[],
    onLock: null as (() => void) | null,
    lock(_market: unknown, mode: 'shared' | 'exclusive'): Promise<void> {
      this.modes.push(mode);
      this.onLock?.();
      return Promise.resolve();
    },
  };
  const identifierSchemes = new MarketConfigIdentifierSchemes(markets);
  const identifierIndex = new HmacIdentifierIndex(new Uint8Array(32).fill(9));
  const counterKeys = new HmacRateCounterKeys(new Uint8Array(32).fill(7));
  const documents = new FakeSellerDocuments();
  const reviewAnswer = configReviewAnswer(markets);
  const audits: AuditEntry[] = [];
  const audit = {
    record: (_c: CallContext, entry: AuditEntry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const common = { unitOfWork, counters, counterKeys, clock, revisions, outbox, audit };
  const shared = { ...common, files, policy, cipher };
  const saveIdentifier = new MyFileSaveIdentifier(gate, {
    nameHasher: new FakeRegisterNameHasher(),
    contentFilter: NOTHING_BLOCKED,
    ...shared,
    identifierSchemes,
    identifierIndex,
    registerChecks,
    registerLookups,
    registerPolicy,
    taxProfiles,
    addressFormats: formats,
  });
  return {
    clock,
    documents,
    reviewAnswer,
    changesRequests,
    noteCipher,
    activityRequests,
    ids,
    files,
    revisions,
    outbox,
    audits,
    slugs,
    counters,
    registerChecks,
    cipher,
    sealer,
    access,
    fake,
    registerPolicy,
    extraReserved,
    areaState,
    areaLock,
    unitOfWork,
    saveGeneral: new MyFileSaveGeneral(gate, { ...shared, contentFilter: { problems: () => [] } }),
    saveAddress: new MyFileSaveAddress(gate, {
      ...shared,
      addressFormats: formats,
      zones: formats,
      areas,
      serviceAreaLock: areaLock,
      locationZones: { zoneFor: () => Promise.resolve(null) },
    }),
    saveSlug: new MyFileSaveSlug(gate, { ...shared, slugs }),
    saveIdentifier,
    read: new MyFileRead(gate, {
      unitOfWork,
      files,
      revisions,
      changesRequests,
      noteCipher,
      sealer,
      activityRequests,
      slugs,
      accessReader: access,
      policy,
      identifierSchemes,
      cipher,
      addressFormats: formats,
      zones: formats,
      areas,
      registerChecks,
      registerPolicy,
      clock,
    }),
    submit: new MyFileSubmit(gate, {
      ...common,
      files,
      slugs,
      policy,
      identifierSchemes,
      areas,
      serviceAreaLock: areaLock,
      addressFormats: formats,
      cipher,
      sealer,
      accessReader: access,
      documents,
      reviewAnswer,
      ids,
      registerChecks,
      registerLookups,
      registerPolicy,
      taxProfiles,
      changesRequests,
    }),
    withdraw: new MyFileWithdraw(gate, { ...common, files, accessReader: access }),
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
  t.files.chooseActivity(market(code), sellerId);
  t.files.answerTax(market(code), sellerId);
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

/** Valid numbers of the Market's scheme by the last digit (the fake adapter answers by it). */
function numbers(code: 'AU' | 'ZZ', last: readonly string[], count = 2) {
  const { rules, length } = FIXTURES[code];
  return validIdentifiers(rules, length, count, last);
}
const ACTIVE = ['3', '4', '5', '6', '7', '8', '9'];

interface Draft {
  readonly slug?: string;
  readonly identifier?: string | null;
}

/**
 * Saves every part of a complete draft through the real save use cases. The number goes last, so
 * the register result of the draft is bound to the version the submission finds.
 */
async function complete(t: Setup, code: 'AU' | 'ZZ', s: ReturnType<typeof seller>, d: Draft = {}) {
  const identifier = d.identifier === undefined ? numbers(code, ACTIVE)[0]! : d.identifier;
  const steps = [
    await t.saveGeneral.execute(s.context, GENERAL),
    await t.saveAddress.execute(s.context, { address: FIXTURES[code].address }),
    await t.saveSlug.execute(s.context, { slug: d.slug ?? 'al-noor' }),
    await t.saveIdentifier.execute(s.context, { identifier, origin: ORIGIN }),
  ];
  for (const step of steps) expect(step.ok).toBe(true);
}

const stored = (t: Setup, code: string, sellerId: Id<'Seller'>) =>
  t.files.stored.get(`${code}|${sellerId}`)!;

const logSpies = {} as Record<'log' | 'warn' | 'error', jest.SpyInstance>;
beforeAll(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    logSpies[level] = jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterAll(() => jest.restoreAllMocks());

describe.each(['AU', 'ZZ'] as const)('my-file.submit in %s', (code) => {
  const fixture = FIXTURES[code];

  describe('the time of the answer (ADR-0071 decision 5)', () => {
    const submit = (t: Setup, s: ReturnType<typeof seller>) =>
      t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
    const waiting = async (t: Setup, s: ReturnType<typeof seller>) => {
      const read = await t.read.execute(s.context, {});
      if (!read.ok) throw new Error(read.error.code);
      return read.value.submission;
    };

    it('is shown to the seller, late only once it has passed, and does not move', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await submit(t, s);
      const promised = { revisionNo: 1, submittedAt: START, reviewDueAt: DUE[code] };
      expect(await waiting(t, s)).toEqual({ ...promised, reviewLate: false });

      t.clock.set(DUE[code]);
      expect(await waiting(t, s)).toEqual({ ...promised, reviewLate: false });
      // The whole day the seller was told, in the store's zone, is in time (isAnswerLate).
      t.clock.set(DUE[code].add({ hours: 24 }));
      expect(await waiting(t, s)).toEqual({ ...promised, reviewLate: true });
    });

    it('starts again with the next submission', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await submit(t, s);
      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
      expect(await waiting(t, s)).toBeNull();

      t.clock.set(START.add({ hours: 7 * 24 }));
      expect((await submit(t, s)).ok).toBe(true);

      expect(await waiting(t, s)).toMatchObject({
        revisionNo: 2,
        reviewDueAt: DUE[code].add({ hours: 7 * 24 }),
        reviewLate: false,
      });
    });

    it('starts again after a reviewer asked for changes, and leaves the first one as it was', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await submit(t, s);
      const first = (await t.revisions.findPending(market(code), s.sellerId))!;
      t.revisions.force(market(code), { ...first, status: 'changes-requested' });

      t.clock.set(START.add({ hours: 7 * 24 }));
      expect((await submit(t, s)).ok).toBe(true);

      expect(await waiting(t, s)).toMatchObject({
        revisionNo: 2,
        reviewDueAt: DUE[code].add({ hours: 7 * 24 }),
      });
      expect(await t.revisions.findById(market(code), s.sellerId, first.id)).toMatchObject({
        reviewDueAt: DUE[code],
      });
    });

    it.each([
      ['cannot be read', () => Promise.reject(new Error('settings are down'))],
      ['is missing', () => Promise.resolve(null)],
    ])('is not promised when the rule %s, and the submission succeeds', async (_name, ruleOf) => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      jest.spyOn(t.reviewAnswer, 'ruleOf').mockImplementation(ruleOf);

      expect((await submit(t, s)).ok).toBe(true);

      expect(await waiting(t, s)).toMatchObject({ reviewDueAt: null, reviewLate: false });
      expect(logSpies.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'sellers.my-file-submit.no-answer-time',
          reason: 'rule-unavailable',
        }),
      );
    });

    it('is not promised after the last holiday the Market knows', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      t.clock.set(Temporal.Instant.from('2030-03-04T01:00:00Z'));

      expect((await submit(t, s)).ok).toBe(true);

      expect(await waiting(t, s)).toMatchObject({ reviewDueAt: null });
    });
  });

  describe('the submission', () => {
    it('creates the pending revision, holds the slug and appends the event at the new version', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const before = stored(t, code, s.sellerId);

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result).toEqual({
        ok: true,
        value: {
          revisionNo: 1,
          version: before.version + 1,
          submittedAt: START,
          resubmission: false,
        },
      });
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision).toMatchObject({
        kind: 'onboarding',
        revisionNo: 1,
        status: 'pending',
        authorKind: 'seller',
        authorAccountId: s.accountId,
        operatingTimezone: expect.any(String) as string,
        serviceAreaCode: 'test-area',
        createdAt: START,
        statusChangedAt: START,
        reviewDueAt: DUE[code],
      });
      // The pickup postcode the real-time carrier quotes from is the only clear address field.
      expect(revision!.operatingPostcode).toBe(code === 'AU' ? '4000' : '1000001');
      expect(revision!.identifierIndex).not.toBeNull();
      expect(t.documents.accepted).toEqual([{ sellerTerms: 1, licenceStatement: 1 }]);
      expect(revision!.agreement).toEqual(TEST_AGREEMENT);
      // The tax answer is kept in clear with the zone of the address (ADR-0071 decision 4).
      expect(revision!.taxRegistration).toEqual({
        registered: false,
        effectiveFrom: null,
        zone: revision!.operatingTimezone,
      });
      expect(revision!.addressTimezone).not.toBeNull();
      // The sealed content holds what the draft held, and nothing of it is in the clear columns.
      const sealed = await t.revisions.readSealedContent(market(code), s.sellerId, revision!.id);
      const content = await t.sealer.open(market(code), s.sellerId, sealed!);
      expect(content.ok && content.value).toMatchObject({
        storeName: 'Al Noor Grocer',
        businessName: 'Al Noor Pty Ltd',
        address: fixture.address,
        registeredAddress: null,
        registeredForIndirectTax: false,
        identifier: { scheme: expect.any(String) as string, value: expect.any(String) as string },
      });
      expect(JSON.stringify(revision)).not.toContain('Al Noor');
      // The file moved on by exactly one version, and the draft is untouched.
      expect(stored(t, code, s.sellerId)).toEqual({
        ...before,
        version: before.version + 1,
        lastChangedAt: START,
      });
      expect(t.slugs.rows.get(`${market(code).marketId}|al-noor`)).toMatchObject({
        sellerId: s.sellerId,
        state: 'held',
      });
      const submitted = t.outbox.events.filter((e) =>
        e.type.endsWith('business-file-submitted.v1'),
      );
      expect(submitted).toHaveLength(1);
      expect(submitted[0]).toMatchObject({
        aggregateId: s.sellerId,
        aggregateVersion: before.version + 1,
        payload: {
          sellerId: s.sellerId,
          revisionId: revision!.id,
          kind: 'onboarding',
          authorKind: 'seller',
          resubmission: false,
        },
      });
      expect(t.counters.countOf('submit.file')).toBe(1);
    });

    describe('what the seller agrees to (VER-11)', () => {
      it.each([
        [{ code: 'terms.unavailable' }, { code: 'terms.unavailable' }],
        [
          { code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 2 },
          { code: 'terms.outdated', document: 'seller-terms', currentVersionNo: 2 },
        ],
        [{ code: 'access.denied' }, { code: 'access.denied' }],
      ] as const)('sends nothing when legal answers %j', async (refusal, error) => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        const before = stored(t, code, s.sellerId);
        const lookups = t.fake.calls.length;
        t.documents.next = refusal;

        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error,
        });

        expect(await t.revisions.findPending(market(code), s.sellerId)).toBeNull();
        expect(stored(t, code, s.sellerId)).toEqual(before);
        expect(t.slugs.rows.size).toBe(0);
        expect(t.fake.calls).toHaveLength(lookups);
      });

      it('refuses an old version of the details statement before anything is accepted', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);

        expect(
          await t.submit.execute(s.context, {
            agreed: { ...AGREED, detailsStatement: 2 },
            origin: ORIGIN,
          }),
        ).toEqual({
          ok: false,
          error: { code: 'terms.outdated', document: 'details-statement', currentVersionNo: 1 },
        });
        expect(t.documents.accepted).toEqual([]);
      });

      it('answers sellers.unavailable when legal cannot be asked', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.documents.failing = true;

        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'sellers.unavailable' },
        });
        expect(await t.revisions.findPending(market(code), s.sellerId)).toBeNull();
      });

      it('accepts nothing for a draft that is not complete', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await t.saveGeneral.execute(s.context, GENERAL);

        await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

        expect(t.documents.accepted).toEqual([]);
      });

      it('asks legal outside its own units of work, and does not re-apply when legal refuses', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected', true);
        let inside: boolean | null = null;
        t.documents.onAccept = () => {
          inside = t.unitOfWork.open;
        };
        t.documents.next = { code: 'terms.unavailable' };

        await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

        expect(inside).toBe(false);
        expect(t.access.reapplyCalls).toEqual([]);
      });
    });

    it('refuses a draft that lacks only the choice of business activities', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      const key = `${code}|${s.sellerId}`;
      const file = t.files.stored.get(key)!;
      t.files.stored.set(key, { ...file, draft: { ...file.draft, activityRequested: false } });
      await complete(t, code, s);

      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'file.incomplete', missing: ['activity'] },
      });
      expect(t.revisions.rows.size).toBe(0);
    });

    it('refuses a draft that lacks only the tax answer, and one whose date is in the future', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const key = `${code}|${s.sellerId}`;
      const answer = (taxRegistration: SellerFileDraft['taxRegistration']) => {
        const file = t.files.stored.get(key)!;
        t.files.stored.set(key, { ...file, draft: { ...file.draft, taxRegistration } });
      };

      answer(null);
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'file.incomplete', missing: ['taxRegistration'] },
      });

      const day = START.toZonedDateTimeISO('UTC').toPlainDate().add({ days: 2 });
      answer({ registered: true, effectiveFrom: day });
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'tax.effective-from-future' },
      });
      expect(t.revisions.rows.size).toBe(0);
    });

    it('answers file.incomplete with the missing parts and writes nothing', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await t.saveGeneral.execute(s.context, GENERAL);

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result.ok).toBe(false);
      expect(!result.ok && result.error.code).toBe('file.incomplete');
      expect(!result.ok && 'missing' in result.error && result.error.missing).toEqual(
        expect.arrayContaining(['address', 'timezone', 'slug']),
      );
      expect(t.revisions.rows.size).toBe(0);
      expect(t.slugs.rows.size).toBe(0);
      expect(t.outbox.events.filter((e) => e.type.includes('submitted'))).toEqual([]);
    });

    it('refuses an address outside every open area, judged now rather than at the save', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      t.areaState.open = false;

      const closed = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      t.areaState.open = true;
      t.areaState.area = false;
      const none = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(closed).toEqual({ ok: false, error: { code: 'address.outside-service-area' } });
      expect(none).toEqual({ ok: false, error: { code: 'address.outside-service-area' } });
      expect(t.revisions.rows.size).toBe(0);
    });

    it('takes the shared area-set lock and reads the area again: outside now, or stale in another area', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const raced = async (change: () => void) => {
        t.areaLock.modes.length = 0;
        t.areaLock.onLock = change;
        const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
        expect(t.areaLock.modes).toEqual(['shared']);
        expect(t.revisions.rows.size).toBe(0);
        t.areaLock.onLock = null;
        Object.assign(t.areaState, { open: true, area: true, code: 'test-area' });
        return result;
      };

      // The postcode left every area, or its area stopped taking sellers: what a fresh submit says.
      expect(await raced(() => (t.areaState.area = false))).toEqual({
        ok: false,
        error: { code: 'address.outside-service-area' },
      });
      expect(await raced(() => (t.areaState.open = false))).toEqual({
        ok: false,
        error: { code: 'address.outside-service-area' },
      });
      // The postcode moved to another open area: the judgement is stale.
      expect(await raced(() => (t.areaState.code = 'other-area'))).toEqual({
        ok: false,
        error: { code: 'conflict.stale' },
      });
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
    });

    it('refuses a second submission while one is pending, and a submission after an approval', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      const again = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      expect(again).toEqual({ ok: false, error: { code: 'file.already-submitted' } });
      expect(t.revisions.rows.size).toBe(1);

      t.files.approve(market(code), s.sellerId);
      const approved = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      expect(approved).toEqual({ ok: false, error: { code: 'file.change-request-required' } });
    });

    it('is open to a pending or rejected seller only, and fails closed when identity cannot answer', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);

      for (const state of ['approved', 'suspended'] as const) {
        t.access.set(s.sellerId, state);
        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'seller-access.wrong-state' },
        });
      }
      t.access.states.delete(s.sellerId);
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'file.not-found' },
      });
      t.access.set(s.sellerId, 'pending');
      t.access.failing = true;
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      t.access.failing = false;
      t.access.refusing = true;
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(t.revisions.rows.size).toBe(0);
    });

    describe('a rejected seller applies again (slice 7b)', () => {
      it('re-applies through identity after every check, then writes the revision', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected');

        const submitted = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

        expect(submitted.ok).toBe(true);
        expect(t.access.reapplyCalls).toEqual([s.sellerId]);
        expect(t.access.states.get(s.sellerId)).toBe('pending');
        expect(t.revisions.rows.size).toBe(1);
      });

      it('does not re-apply for a draft that is still incomplete', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await t.saveGeneral.execute(s.context, GENERAL);
        t.access.set(s.sellerId, 'rejected');

        const refused = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

        expect(!refused.ok && refused.error.code).toBe('file.incomplete');
        expect(t.access.reapplyCalls).toEqual([]);
        expect(t.access.states.get(s.sellerId)).toBe('rejected');
      });

      it('refuses at the Market limit and writes nothing', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected', true);
        t.access.reapplyAnswer = 'limit';

        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'seller-access.reapply-limit' },
        });
        expect(t.access.states.get(s.sellerId)).toBe('rejected');
        expect(t.revisions.rows.size).toBe(0);
      });

      it('answers wrong-state when the seller moved meanwhile, and fails closed when identity is down', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected');
        t.access.reapplyAnswer = 'wrong-state';

        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'seller-access.wrong-state' },
        });

        t.access.reapplyAnswer = 'throw';
        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'sellers.unavailable' },
        });
        expect(t.revisions.rows.size).toBe(0);
      });

      it('refuses a Staff member (identity allows the owner only) as access.denied, not as unavailable', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected');
        t.access.reapplyAnswer = 'denied';

        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(t.revisions.rows.size).toBe(0);
      });

      it('lets a rejected seller apply again when the Market has no limit', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);
        t.access.set(s.sellerId, 'rejected', true);
        t.access.noLimit.add(s.sellerId);

        const read = await t.read.execute(s.context, {});

        expect(read.ok && read.value).toMatchObject({
          status: 'not-approved',
          mayApplyAgain: true,
        });
      });

      it('does not re-apply for a pending seller', async () => {
        const t = setUp(code);
        const s = seller(t, code);
        await complete(t, code, s);

        await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

        expect(t.access.reapplyCalls).toEqual([]);
      });
    });

    it('answers file.not-found for a seller with no file in this Market', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      t.files.stored.clear();

      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'file.not-found' },
      });
    });

    it('allows one more submission for each changes request, in the window of the next one only (ADR-0071)', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await t.saveGeneral.execute(s.context, GENERAL);
      const submit = async () => {
        const refused = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
        return refused.ok ? 'ok' : refused.error.code;
      };
      const five = async () => {
        for (let i = 0; i < 5; i += 1) expect(await submit()).toBe('file.incomplete');
      };
      const ask = () =>
        t.changesRequests.put(market(code), s.sellerId, {
          revisionId: t.ids.next<'BusinessFileRevision'>(),
          requestedByAccountId: t.ids.next<'Account'>(),
          requestedAt: START,
          marks: [{ part: 'slug', reason: 'unclear', note: null }],
        });
      await five();
      expect(await submit()).toBe('request.throttled');

      // The refused sixth attempt was counted, so one request does not reach the seventh.
      ask();
      expect(await submit()).toBe('request.throttled');

      t.clock.advance(Temporal.Duration.from({ hours: 25 }));
      ask();
      await five();
      expect(await submit()).toBe('file.incomplete');
      expect(await submit()).toBe('request.throttled');

      t.clock.advance(Temporal.Duration.from({ hours: 25 }));
      await five();
      expect(await submit()).toBe('request.throttled');
    });

    it('allows five submissions a day per file and then throttles with a retry time', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await t.saveGeneral.execute(s.context, GENERAL);

      for (let i = 0; i < 5; i += 1) {
        const refused = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
        expect(!refused.ok && refused.error.code).toBe('file.incomplete');
      }
      const sixth = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(sixth).toEqual({
        ok: false,
        error: { code: 'request.throttled', retryAfterSeconds: 24 * 3600 },
      });
    });

    it('fails closed when the counter store cannot answer', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      t.counters.failing = true;

      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      expect(t.revisions.rows.size).toBe(0);
    });

    it('judges the slug again against the reserved words of today', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s, { slug: 'fresh-shop' });
      t.extraReserved.slug = 'fresh-shop';

      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'slug.reserved' },
      });
      expect(t.slugs.rows.size).toBe(0);
    });

    it('refuses with slug.taken when another seller holds the slug and leaves nothing behind', async () => {
      const t = setUp(code);
      const first = seller(t, code);
      const second = seller(t, code);
      await complete(t, code, first, { slug: 'same-shop' });
      await complete(t, code, second, { slug: 'same-shop' });
      expect((await t.submit.execute(first.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(
        true,
      );
      const before = stored(t, code, second.sellerId);
      const eventsBefore = t.outbox.events.length;

      const result = await t.submit.execute(second.context, { agreed: AGREED, origin: ORIGIN });

      expect(result).toEqual({ ok: false, error: { code: 'slug.taken' } });
      // The unit rolled back: no revision, no version change, no event, no slug.
      expect(await t.revisions.findLatest(market(code), second.sellerId)).toBeNull();
      expect(stored(t, code, second.sellerId)).toEqual(before);
      expect(t.outbox.events).toHaveLength(eventsBefore);
      expect(t.audits).toHaveLength(1);
      expect(t.slugs.rows.get(`${market(code).marketId}|same-shop`)!.sellerId).toBe(first.sellerId);
    });

    it('fails closed when the content cannot be sealed or the key is gone', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);

      t.sealer.failing = true;
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      t.sealer.failing = false;
      t.cipher.destroyed.add(s.sellerId);
      expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      expect(t.revisions.rows.size).toBe(0);
      expect(t.slugs.rows.size).toBe(0);
    });

    it('allows a new submission after a withdrawal, as a resubmission with the next number', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);

      const again = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(again.ok && again.value).toMatchObject({ revisionNo: 2, resubmission: true });
      const submitted = t.outbox.events.filter((e) =>
        e.type.endsWith('business-file-submitted.v1'),
      );
      expect(submitted.map((e) => e.payload.resubmission)).toEqual([false, true]);
      const [first, second] = submitted.map((e) => e.payload.revisionId);
      expect(t.audits).toMatchObject([
        {
          action: 'sellers.seller-file.submitted',
          targetId: s.sellerId,
          after: { revisionId: first, resubmission: false },
        },
        {
          action: 'sellers.seller-file.withdrawn',
          targetId: s.sellerId,
          after: { revisionId: first },
        },
        {
          action: 'sellers.seller-file.submitted',
          after: { revisionId: second, resubmission: true },
        },
      ]);
      // The same slug is held by this seller already: not a conflict.
      expect(t.slugs.rows.size).toBe(1);
      // Every event of the file is at a version of its own (the outbox unique key).
      const versions = t.outbox.events.map((e) => e.aggregateVersion);
      expect(new Set(versions).size).toBe(versions.length);
    });
  });

  describe('the register (design 7.7; Hassan M1 residual)', () => {
    it('asks the register when no current result exists and snapshots the active answer', async () => {
      const t = setUp(code, 'none');
      const s = seller(t, code);
      await complete(t, code, s);
      t.registerPolicy.set(code, SETTINGS[code]);

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result.ok).toBe(true);
      expect(t.fake.calls).toHaveLength(1);
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register).toMatchObject({ outcome: 'active', checkedAt: START });
    });

    it('does not ask again when the result is current for this very version', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect(t.fake.calls).toHaveLength(1);

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      expect(t.fake.calls).toHaveLength(1);
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register.outcome).toBe('active');
    });

    it('asks again after an edit in the same millisecond: the version, not the clock, makes it stale', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      // The clock never moves: the result and the edit share one instant.
      await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' });
      expect(t.fake.calls).toHaveLength(1);

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      expect(t.fake.calls).toHaveLength(2);
    });

    it('does not rely on the result of a no-change identifier save that raced a general save', async () => {
      // The identifier save changes nothing, so it writes no version; its register call runs while
      // a general save commits. The result is stored bound to the version it compared, which is
      // no longer the file's: the submission asks again rather than snapshot it as active.
      const t = setUp(code, 'none');
      const s = seller(t, code);
      await complete(t, code, s);
      t.registerPolicy.set(code, SETTINGS[code]);
      t.fake.whileWaiting = async () => {
        t.fake.whileWaiting = null;
        await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' });
      };
      const sameNumber = await t.saveIdentifier.execute(s.context, {
        identifier: numbers(code, ACTIVE)[0],
        origin: ORIGIN,
      });
      expect(sameNumber.ok).toBe(true);
      expect(t.fake.calls).toHaveLength(1);

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result.ok).toBe(true);
      expect(t.fake.calls).toHaveLength(2);
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register).toMatchObject({ outcome: 'active', checkedAt: START });
    });

    it('snapshots a result it may not rely on as not-performed when the budget is spent', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' });
      // The Market's budget of the day is the one call the identifier save already made.
      t.registerPolicy.set(code, { ...SETTINGS[code], marketDailyBudget: 1 });

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result.ok).toBe(true);
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register).toEqual({
        outcome: 'not-performed',
        mismatches: [],
        checkedAt: null,
      });
    });

    it('is conflict.stale when an edit lands during the register call, and writes nothing', async () => {
      const t = setUp(code, 'none');
      const s = seller(t, code);
      await complete(t, code, s);
      t.registerPolicy.set(code, SETTINGS[code]);
      t.fake.whileWaiting = async () => {
        t.fake.whileWaiting = null;
        await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' });
      };

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(t.revisions.rows.size).toBe(0);
      expect(t.slugs.rows.size).toBe(0);
    });

    it('is conflict.stale when an edit lands between the checks and the transition', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      let edited = false;
      t.files.beforeWrite = () => {
        if (edited) return;
        edited = true;
        // A concurrent save commits just before the submit's compare-and-set.
        const key = `${code}|${s.sellerId}`;
        const row = t.files.stored.get(key)!;
        t.files.stored.set(key, { ...row, version: row.version + 1 });
      };
      const eventsBefore = t.outbox.events.length;

      const result = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(t.revisions.rows.size).toBe(0);
      expect(t.slugs.rows.size).toBe(0);
      expect(t.outbox.events).toHaveLength(eventsBefore);
    });

    it('spends no lookup and no quota when a withdrawn draft is submitted again, cycle after cycle (Ali A)', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const lookupKinds = ['lookup.account', 'lookup.origin', 'lookup.market'];
      const spent = () => lookupKinds.map((kind) => t.counters.countOf(kind));
      const before = spent();
      expect(before[0]).toBe(1);
      expect(t.fake.calls).toHaveLength(1);

      for (let cycle = 1; cycle <= 4; cycle += 1) {
        const submitted = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
        expect(submitted.ok && submitted.value).toMatchObject({ revisionNo: cycle });
        const pending = await t.revisions.findPending(market(code), s.sellerId);
        // The snapshot is the clean one of the original lookup, not a downgraded not-performed.
        expect(pending!.register).toMatchObject({ outcome: 'active', checkedAt: START });
        expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
        t.clock.advance(Temporal.Duration.from({ hours: 1 }));
      }

      expect(t.fake.calls).toHaveLength(1);
      expect(spent()).toEqual(before);
    });

    it('spends no lookup on a resubmission even when the account quota is used up', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
      t.registerPolicy.set(code, { ...SETTINGS[code], perAccountLimit: 1 });

      const again = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(again.ok).toBe(true);
      expect(t.fake.calls).toHaveLength(1);
    });

    it('asks again on a resubmission once the stored result is older than the maximum age', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
      t.clock.advance(
        Temporal.Duration.from({ hours: (SETTINGS[code].maxResultAgeDays + 1) * 24 }),
      );

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      expect(t.fake.calls).toHaveLength(2);
    });

    it('asks again on a resubmission after the draft changed, even to something else and back', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      // An edit withdraws the submission; the new content is not the one the result was read for.
      await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' });

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      expect(t.fake.calls).toHaveLength(2);
    });

    it('refuses a definite negative on every attempt without a call or a quota, withdraw cycles or not', async () => {
      const t = setUp(code);
      const [missing] = numbers(code, ['0']);
      const s = seller(t, code);
      await complete(t, code, s, { identifier: missing });
      const spent = () =>
        ['lookup.account', 'lookup.origin', 'lookup.market'].map((kind) =>
          t.counters.countOf(kind),
        );
      const before = spent();

      for (let attempt = 0; attempt < 3; attempt += 1) {
        expect(await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
          ok: false,
          error: { code: 'identifier.not-matched' },
        });
        expect(await t.withdraw.execute(s.context, {})).toEqual({
          ok: false,
          error: { code: 'file.nothing-to-withdraw' },
        });
      }

      expect(t.fake.calls).toHaveLength(1);
      expect(spent()).toEqual(before);
    });

    it('refuses a definite negative at once, without asking again, and a negative found now', async () => {
      const t = setUp(code);
      const [missing] = numbers(code, ['0']);
      const s = seller(t, code);
      await complete(t, code, s, { identifier: missing });
      expect(t.fake.calls).toHaveLength(1);

      const refused = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(refused).toEqual({ ok: false, error: { code: 'identifier.not-matched' } });
      expect(t.fake.calls).toHaveLength(1);
      expect(t.revisions.rows.size).toBe(0);

      // A number saved while the Market had no register, found negative at the submission.
      const late = setUp(code, 'none');
      const l = seller(late, code);
      await complete(late, code, l, { identifier: missing });
      late.registerPolicy.set(code, SETTINGS[code]);
      expect(await late.submit.execute(l.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'identifier.not-matched' },
      });
      expect(late.revisions.rows.size).toBe(0);
      expect(late.slugs.rows.size).toBe(0);

      // It stays refused when the lookup is switched off or its key is taken away.
      late.registerPolicy.set(code, { kind: 'none' });
      expect(await late.submit.execute(l.context, { agreed: AGREED, origin: ORIGIN })).toEqual({
        ok: false,
        error: { code: 'identifier.not-matched' },
      });
      expect(late.revisions.rows.size).toBe(0);
    });

    it('keeps an unavailable answer as it is and lets the submission through (AC 32)', async () => {
      const t = setUp(code);
      const [unavailable] = numbers(code, ['2']);
      const s = seller(t, code);
      await complete(t, code, s, { identifier: unavailable });

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register.outcome).toBe('unavailable');
    });

    it('applies the account limit of new numbers and the origin check to the lookup it makes', async () => {
      const t = setUp(code, 'none');
      const s = seller(t, code);
      await complete(t, code, s);
      t.registerPolicy.set(code, { ...SETTINGS[code], perAccountLimit: 1 });
      // Another number was already asked for this account today.
      const spend = await t.counters.reserve(
        market(code),
        [
          {
            limit: { kind: 'lookup.account', limit: 1, windowMinutes: 1440 },
            keyHash: new HmacRateCounterKeys(new Uint8Array(32).fill(7)).keyOf(
              market(code),
              'lookup.account',
              s.accountId,
            ),
          },
        ],
        START,
      );
      expect(spend[0]!.count).toBe(1);

      const limited = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      expect(!limited.ok && limited.error.code).toBe('lookup.limit');
      const noOrigin = await t.submit.execute(s.context, { agreed: AGREED });
      // An origin that cannot be read fails closed before any counter is spent.
      expect(noOrigin).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(t.fake.calls).toHaveLength(0);
      expect(t.revisions.rows.size).toBe(0);
    });

    it('asks nothing in a Market with no register and snapshots not-performed', async () => {
      const t = setUp(code, 'none');
      const s = seller(t, code);
      await complete(t, code, s);

      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);

      expect(t.fake.calls).toHaveLength(0);
      const revision = await t.revisions.findPending(market(code), s.sellerId);
      expect(revision!.register).toEqual({
        outcome: 'not-performed',
        mismatches: [],
        checkedAt: null,
      });
    });
  });

  describe('my-file.withdraw', () => {
    it('closes the pending revision as cancelled, keeps the draft and appends the event', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const submitted = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const afterSubmit = stored(t, code, s.sellerId);

      const result = await t.withdraw.execute(s.context, {});

      expect(result).toEqual({ ok: true, value: { version: afterSubmit.version + 1 } });
      const latest = await t.revisions.findLatest(market(code), s.sellerId);
      expect(latest).toMatchObject({
        status: 'withdrawn',
        withdrawal: { cause: 'cancelled', byKind: 'seller', at: START },
      });
      expect(await t.revisions.findPending(market(code), s.sellerId)).toBeNull();
      expect(stored(t, code, s.sellerId).draft).toEqual(afterSubmit.draft);
      const events = t.outbox.events.filter((e) => e.type.endsWith('business-file-withdrawn.v1'));
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        aggregateVersion: afterSubmit.version + 1,
        payload: {
          sellerId: s.sellerId,
          revisionId: submitted.ok ? latest!.id : null,
          cause: 'cancelled',
          byKind: 'seller',
        },
      });
      expect(t.counters.countOf('withdraw.file')).toBe(1);
    });

    it('is open to a seller waiting for a decision only, and fails closed when identity cannot answer (Hassan L3)', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      const version = stored(t, code, s.sellerId).version;

      for (const state of ['suspended', 'rejected', 'approved'] as const) {
        t.access.set(s.sellerId, state);
        expect(await t.withdraw.execute(s.context, {})).toEqual({
          ok: false,
          error: { code: 'seller-access.wrong-state' },
        });
      }
      t.access.failing = true;
      expect(await t.withdraw.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      t.access.failing = false;
      t.access.refusing = true;
      expect(await t.withdraw.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      t.access.refusing = false;

      // Nothing was written by any refusal, and the pending revision is still there.
      expect(stored(t, code, s.sellerId).version).toBe(version);
      expect(await t.revisions.findPending(market(code), s.sellerId)).not.toBeNull();
      t.access.set(s.sellerId, 'pending');
      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
    });

    it('logs its outcome and a conflict with the correlation id', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      logSpies.log.mockClear();
      logSpies.warn.mockClear();

      expect((await t.withdraw.execute(s.context, {})).ok).toBe(true);
      expect(logSpies.log).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'sellers.my-file-withdraw',
          code: 'withdrawn',
          correlationId: s.context.correlationId,
        }),
      );

      // A decision closed the revision between the read and the write: conflict.stale, logged.
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      t.revisions.beforeWithdrawal = () => {
        t.revisions.beforeWithdrawal = null;
        const pending = [...t.revisions.rows.values()].find(
          (r) => r.revision.status === 'pending',
        )!;
        t.revisions.force(market(code), { ...pending.revision, status: 'rejected' });
      };
      const stale = await t.withdraw.execute(s.context, {});
      expect(!stale.ok && stale.error.code).toBe('conflict.stale');
      expect(logSpies.warn).toHaveBeenCalledWith(
        expect.objectContaining({
          msg: 'sellers.my-file-withdraw.conflict',
          correlationId: s.context.correlationId,
        }),
      );
    });

    it('answers file.nothing-to-withdraw when nothing is pending, and file.not-found without a file', async () => {
      const t = setUp(code);
      const s = seller(t, code);

      expect(await t.withdraw.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'file.nothing-to-withdraw' },
      });
      t.files.stored.clear();
      expect(await t.withdraw.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'file.not-found' },
      });
    });

    it('allows ten withdrawals a day per file and then throttles', async () => {
      const t = setUp(code);
      const s = seller(t, code);

      for (let i = 0; i < 10; i += 1) {
        const refused = await t.withdraw.execute(s.context, {});
        expect(!refused.ok && refused.error.code).toBe('file.nothing-to-withdraw');
      }

      const eleventh = await t.withdraw.execute(s.context, {});
      expect(!eleventh.ok && eleventh.error.code).toBe('request.throttled');
    });

    it('is conflict.stale when a decision got there first, and rolls the file back', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const before = stored(t, code, s.sellerId);
      const eventsBefore = t.outbox.events.length;
      t.revisions.beforeWithdrawal = () => {
        t.revisions.beforeWithdrawal = null;
        const pending = [...t.revisions.rows.values()][0]!.revision;
        t.revisions.force(market(code), { ...pending, status: 'rejected' });
      };

      const result = await t.withdraw.execute(s.context, {});

      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(stored(t, code, s.sellerId)).toEqual(before);
      expect(t.outbox.events).toHaveLength(eventsBefore);
    });

    it('is conflict.stale when a save moved the file between the read and the write', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      t.files.beforeWrite = () => {
        t.files.beforeWrite = null;
        const key = `${code}|${s.sellerId}`;
        const row = t.files.stored.get(key)!;
        t.files.stored.set(key, { ...row, version: row.version + 1 });
      };

      const result = await t.withdraw.execute(s.context, {});

      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect((await t.revisions.findPending(market(code), s.sellerId))?.status).toBe('pending');
    });
  });

  describe('an edit of a submitted file withdraws the submission', () => {
    async function submitted() {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      expect((await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN })).ok).toBe(true);
      return { t, s };
    }

    const edits: [string, (t: Setup, s: ReturnType<typeof seller>) => Promise<unknown>][] = [
      [
        'general',
        (t, s) => t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Al Noor Trading' }),
      ],
      [
        'address',
        (t, s) =>
          t.saveAddress.execute(s.context, {
            address: { ...fixture.address, [fixture.editLine]: '2 Other Rd' },
          }),
      ],
      ['slug', (t, s) => t.saveSlug.execute(s.context, { slug: 'al-noor-two' })],
      [
        'identifier',
        (t, s) =>
          t.saveIdentifier.execute(s.context, {
            identifier: numbers(code, ACTIVE)[1],
            origin: ORIGIN,
          }),
      ],
    ];

    it.each(edits)(
      'a %s save withdraws it in the same unit, with the cause edited',
      async (_name, edit) => {
        const { t, s } = await submitted();

        const result = (await edit(t, s)) as {
          ok: boolean;
          value: { submissionWithdrawn: boolean; version: number };
        };

        expect(result.ok).toBe(true);
        expect(result.value.submissionWithdrawn).toBe(true);
        const latest = await t.revisions.findLatest(market(code), s.sellerId);
        expect(latest).toMatchObject({
          status: 'withdrawn',
          withdrawal: { cause: 'edited', byKind: 'seller' },
        });
        const withdrawn = t.outbox.events.filter((e) =>
          e.type.endsWith('business-file-withdrawn.v1'),
        );
        expect(withdrawn).toHaveLength(1);
        // The event reuses the version the edit raised.
        expect(withdrawn[0]!.aggregateVersion).toBe(result.value.version);
        expect(stored(t, code, s.sellerId).version).toBe(result.value.version);
        const versions = t.outbox.events.map((e) => e.aggregateVersion);
        expect(new Set(versions).size).toBe(versions.length);
      },
    );

    it('a save that changes nothing leaves the submission and the version alone', async () => {
      const { t, s } = await submitted();
      const before = stored(t, code, s.sellerId);

      const sameSlug = await t.saveSlug.execute(s.context, { slug: 'al-noor' });
      const sameNumber = await t.saveIdentifier.execute(s.context, {
        identifier: numbers(code, ACTIVE)[0],
        origin: ORIGIN,
      });

      expect(sameSlug.ok && sameSlug.value.submissionWithdrawn).toBe(false);
      expect(sameNumber.ok && sameNumber.value.submissionWithdrawn).toBe(false);
      expect(stored(t, code, s.sellerId)).toEqual(before);
      expect((await t.revisions.findPending(market(code), s.sellerId))?.status).toBe('pending');
    });

    it('is conflict.stale, with the edit rolled back, when a decision closed the revision first', async () => {
      const { t, s } = await submitted();
      const before = stored(t, code, s.sellerId);
      const eventsBefore = t.outbox.events.length;
      t.revisions.beforeWithdrawal = () => {
        t.revisions.beforeWithdrawal = null;
        const pending = [...t.revisions.rows.values()][0]!.revision;
        t.revisions.force(market(code), { ...pending, status: 'approved' });
      };

      const result = await t.saveGeneral.execute(s.context, {
        ...GENERAL,
        businessName: 'Al Noor Trading',
      });

      expect(result).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(stored(t, code, s.sellerId)).toEqual(before);
      expect(t.outbox.events).toHaveLength(eventsBefore);
    });

    it('a slug change releases the held slug, and the next submission holds the new one', async () => {
      const { t, s } = await submitted();
      expect(t.slugs.rows.size).toBe(1);

      await t.saveSlug.execute(s.context, { slug: 'al-noor-two' });
      expect(t.slugs.rows.size).toBe(0);
      const again = await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });

      expect(again.ok && again.value.revisionNo).toBe(2);
      expect([...t.slugs.rows.keys()]).toEqual([`${market(code).marketId}|al-noor-two`]);
    });
  });

  describe('my-file.read after slice 5b', () => {
    it('tells the status, the steps, the pending submission and the latest withdrawal', async () => {
      const t = setUp(code);
      const s = seller(t, code);

      const empty = await t.read.execute(s.context, {});
      expect(empty.ok && empty.value.status).toBe('details-incomplete');
      expect(empty.ok && empty.value.submission).toBeNull();
      expect(empty.ok && empty.value.onboardingSteps.map((step) => step.titleKey)).toEqual([
        'sellers.steps.business',
        'sellers.steps.activity',
        'sellers.steps.address',
        'sellers.steps.number',
        'sellers.steps.slug',
        'sellers.steps.submit',
      ]);

      await complete(t, code, s);
      const ready = await t.read.execute(s.context, {});
      expect(ready.ok && ready.value.status).toBe('ready-to-submit');
      expect(ready.ok && ready.value.onboardingSteps.at(-1)).toMatchObject({ state: 'to-do' });

      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const waiting = await t.read.execute(s.context, {});
      expect(waiting.ok && waiting.value.status).toBe('awaiting-review');
      expect(waiting.ok && waiting.value.submission).toEqual({
        revisionNo: 1,
        submittedAt: START,
        reviewDueAt: DUE[code],
        reviewLate: false,
      });
      expect(
        waiting.ok && waiting.value.onboardingSteps.every((step) => step.state === 'done'),
      ).toBe(true);

      await t.withdraw.execute(s.context, {});
      const withdrawn = await t.read.execute(s.context, {});
      expect(withdrawn.ok && withdrawn.value.status).toBe('ready-to-submit');
      expect(withdrawn.ok && withdrawn.value.submission).toBeNull();
      expect(withdrawn.ok && withdrawn.value.latestWithdrawal).toEqual({
        cause: 'cancelled',
        byKind: 'seller',
        at: START,
      });
    });

    it('shows outside-service-area, not-approved and suspended from the live access state', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);

      t.areaState.open = false;
      const outside = await t.read.execute(s.context, {});
      expect(outside.ok && outside.value.status).toBe('outside-service-area');
      expect(
        outside.ok && outside.value.onboardingSteps.find((x) => x.titleKey.endsWith('address')),
      ).toMatchObject({ state: 'needs-attention' });

      t.areaState.open = true;
      t.access.set(s.sellerId, 'rejected');
      const rejected = await t.read.execute(s.context, {});
      expect(rejected.ok && rejected.value).toMatchObject({
        status: 'not-approved',
        mayApplyAgain: true,
        changesRequested: null,
      });
      // No re-application left (slice 7b): the same status, and no way to apply again.
      t.access.set(s.sellerId, 'rejected', true);
      const notApproved = await t.read.execute(s.context, {});
      expect(notApproved.ok && notApproved.value).toMatchObject({
        status: 'not-approved',
        mayApplyAgain: false,
      });
      expect(
        notApproved.ok &&
          notApproved.value.onboardingSteps[notApproved.value.onboardingSteps.length - 1],
      ).toMatchObject({ state: 'waiting' });
      t.access.set(s.sellerId, 'suspended');
      const suspended = await t.read.execute(s.context, {});
      expect(suspended.ok && suspended.value.status).toBe('suspended');
    });

    it('shows what a reviewer asked to change until the next submission (ADR-0071 decision 1)', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const asked = (await t.revisions.findPending(market(code), s.sellerId))!;
      t.revisions.force(market(code), { ...asked, status: 'changes-requested' });
      t.files.askChanges(market(code), s.sellerId, asked.id);
      const note = await t.noteCipher.seal(market(code), s.sellerId, 'Use the registered name');
      if (!note.ok) throw new Error('seal failed');
      t.changesRequests.put(market(code), s.sellerId, {
        revisionId: asked.id,
        requestedByAccountId: t.ids.next<'Account'>(),
        requestedAt: START,
        marks: [
          { part: 'business-name', reason: 'incorrect', note: note.value },
          { part: 'phone', reason: 'incomplete', note: null },
        ],
      });

      const open = await t.read.execute(s.context, {});
      expect(open.ok && open.value).toMatchObject({
        status: 'changes-needed',
        mayApplyAgain: null,
        submission: null,
        changesRequested: {
          requestedAt: START,
          changes: [
            {
              part: 'business-name',
              reason: 'incorrect',
              note: 'Use the registered name',
              changed: false,
            },
            { part: 'phone', reason: 'incomplete', note: null, changed: false },
          ],
        },
      });
      expect(open.ok && open.value.onboardingSteps.at(-1)).toMatchObject({ state: 'to-do' });

      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const waiting = await t.read.execute(s.context, {});
      expect(waiting.ok && waiting.value).toMatchObject({
        status: 'awaiting-review',
        changesRequested: null,
      });
      // Withdrawn, the request is again what the seller has to do.
      await t.withdraw.execute(s.context, {});
      const again = await t.read.execute(s.context, {});
      expect(again.ok && again.value.status).toBe('changes-needed');
      expect(again.ok && again.value.changesRequested?.changes).toHaveLength(2);

      t.noteCipher.destroyed = true;
      expect(await t.read.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
    });

    it('says which of the asked parts the seller changed since', async () => {
      const t = setUp(code);
      const s = seller(t, code);
      await complete(t, code, s);
      const choose = (at: Temporal.Instant) =>
        t.activityRequests.save(market(code), s.sellerId, {
          mainActivityId: t.ids.next(),
          extraActivityIds: [],
          by: t.ids.next<'Account'>(),
          at,
        });
      await choose(START);
      await t.submit.execute(s.context, { agreed: AGREED, origin: ORIGIN });
      const asked = (await t.revisions.findPending(market(code), s.sellerId))!;
      t.revisions.force(market(code), { ...asked, status: 'changes-requested' });
      t.files.askChanges(market(code), s.sellerId, asked.id);
      t.changesRequests.put(market(code), s.sellerId, {
        revisionId: asked.id,
        requestedByAccountId: t.ids.next<'Account'>(),
        requestedAt: START,
        marks: CHANGE_PARTS.map((part) => ({ part, reason: 'not-confirmed', note: null })),
      });
      const changed = async () => {
        const read = await t.read.execute(s.context, {});
        if (!read.ok) throw new Error(read.error.code);
        return read.value.changesRequested!.changes.flatMap((change) =>
          change.changed ? [change.part] : [],
        );
      };
      expect(await changed()).toEqual([]);

      await t.saveGeneral.execute(s.context, { ...GENERAL, businessName: 'Another Pty Ltd' });
      await t.saveSlug.execute(s.context, { slug: 'al-noor-two' });
      await choose(START.add({ seconds: 1 }));
      expect(await changed()).toEqual(['business-name', 'activity', 'slug']);

      // The old value typed back is the submitted one again.
      await t.saveGeneral.execute(s.context, GENERAL);
      expect(await changed()).toEqual(['activity', 'slug']);

      // An unreadable submission takes only the hint away, never the page.
      jest.spyOn(t.sealer, 'open').mockRejectedValueOnce(new Error('unreadable'));
      const blind = await t.read.execute(s.context, {});
      const changes = blind.ok ? (blind.value.changesRequested?.changes ?? []) : [];
      expect(changes.map(({ part }) => part)).toEqual(CHANGE_PARTS);
      expect(changes.some((change) => 'changed' in change)).toBe(false);
    });

    it('fails closed when identity cannot answer and for an unknown seller', async () => {
      const t = setUp(code);
      const s = seller(t, code);

      t.access.failing = true;
      expect(await t.read.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      t.access.failing = false;
      // A refusal of the actor by identity is told as one, never as an outage (Hassan low 4).
      t.access.refusing = true;
      expect(await t.read.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      t.access.refusing = false;
      t.access.states.delete(s.sellerId);
      expect(await t.read.execute(s.context, {})).toEqual({
        ok: false,
        error: { code: 'file.not-found' },
      });
    });

    it('reads a definite negative as a step needing attention', async () => {
      const t = setUp(code);
      const [missing] = numbers(code, ['0']);
      const s = seller(t, code);
      await complete(t, code, s, { identifier: missing });

      const view = await t.read.execute(s.context, {});

      expect(
        view.ok && view.value.onboardingSteps.find((step) => step.titleKey.endsWith('number')),
      ).toMatchObject({ state: 'needs-attention' });
    });
  });
});
