import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeAccess,
  FakeDirectory,
  InMemoryFiles,
  InMemoryRevisions,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { newPendingRevision } from '../../domain/business-file-revision';
import { SellerFile, type SellerFileDraft } from '../../domain/seller-file';
import { SellerAccountAccessRefused } from '../ports/seller-account-directory';
import type { RemindersSent } from '../../domain/application-reminder';
import type { ApplicationReminderStore } from '../ports/application-reminders';
import type { SellerMarketPolicy } from '../ports/seller-market-policy';
import { DraftProgressRead } from './draft-progress-read.use-case';
import { TEST_AGREEMENT } from '../../../../../test/support/seller-agreement';

// The admin seller page of a seller that has submitted nothing (5 Dec 2026), on both Market
// fixtures, in memory: the status, the missing parts and the steps from the draft's set fields
// only, the owner from `identity`, and the refusals.

const START = Temporal.Instant.from('2026-11-29T04:31:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const denyAll: AuthorisationCheck = {
  check: () => Promise.resolve({ allowed: false, denial: { code: 'access.denied' } }),
};
// A sealed field is never opened here: any value stands for "set".
const SEALED = { sealed: true } as never;

describe.each(['AU', 'ZZ'] as const)('draft-progress.read in Market %s', (code) => {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const market: MarketContext = testMarketContext(code, 'default');
  const scheme = code === 'AU' ? 'abn' : 'zzbn';
  let files: InMemoryFiles;
  let revisions: InMemoryRevisions;
  let access: FakeAccess;
  let directory: FakeDirectory;
  let sellerId: Id<'Seller'>;
  let reminded: RemindersSent | null = null;

  const policy = {
    businessIdentifier: () => ({ required: true, scheme }),
  } as unknown as SellerMarketPolicy;
  const useCase = (
    authorisation: AuthorisationCheck = admitAll,
    dir:
      | FakeDirectory
      | { accountsOf: () => Promise<never>; idsByState: () => Promise<never> } = directory,
  ) =>
    new DraftProgressRead(createUseCaseGate(markets, authorisation), {
      unitOfWork: new TransactionalUnitOfWork([files, revisions]),
      files,
      revisions,
      directory: dir,
      policy,
      onboardingAreas: {
        openCodes: () => Promise.resolve(['area-1']),
        nameOf: (_market, area) => Promise.resolve(area === 'area-1' ? 'Area One' : null),
        namesOf: () => Promise.resolve(new Map([['area-1', 'Area One']])),
        all: () => Promise.resolve([]),
        configured: () => Promise.resolve([]),
      },
      areaNames: { edited: () => Promise.resolve(new Map()), forget: () => undefined },
      reminders: { sentOf: () => Promise.resolve(reminded) } as unknown as ApplicationReminderStore,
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
  const setDraft = (draft: Partial<SellerFileDraft>) => {
    const key = files.key(market, sellerId);
    const state = files.stored.get(key)!;
    files.stored.set(key, { ...state, draft: { ...state.draft, ...draft } });
  };

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    files = new InMemoryFiles();
    revisions = new InMemoryRevisions();
    access = new FakeAccess();
    directory = new FakeDirectory(access);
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
    directory.owners.set(sellerId, { displayName: 'Ibrahim Osman', email: 'ib@example.test' });
  });
  afterEach(() => jest.restoreAllMocks());

  it('tells how many reminders went out', async () => {
    expect(await useCase().execute(admin(), { sellerId })).toMatchObject({
      value: { reminders: null },
    });
    reminded = { sentCount: 2, lastSentAt: START, stoppedAt: null };
    expect(await useCase().execute(admin(), { sellerId })).toMatchObject({
      value: { reminders: reminded },
    });
    reminded = null;
  });

  it('answers an empty draft as details incomplete, every part missing, with the owner', async () => {
    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      sellerId,
      status: 'details-incomplete',
      storeName: null,
      slug: null,
      origin: 'self',
      owner: { displayName: 'Ibrahim Osman', email: 'i***@e***.test' },
      serviceAreaCode: null,
      serviceAreaName: null,
      outsideServiceArea: null,
      timezone: null,
      missing: [
        'storeName',
        'businessName',
        'phone',
        'taxRegistration',
        'activity',
        'address',
        'timezone',
        'identifier',
        'slug',
      ],
      submitted: false,
    });
    expect(result.value.steps.map((step) => [step.titleKey, step.state, step.fieldsLeft])).toEqual([
      ['sellers.steps.business', 'to-do', 4],
      ['sellers.steps.activity', 'to-do', 1],
      ['sellers.steps.address', 'to-do', 2],
      ['sellers.steps.number', 'to-do', 1],
      ['sellers.steps.slug', 'to-do', 1],
      ['sellers.steps.submit', 'waiting', null],
    ]);
    expect(result.value.createdAt.equals(START)).toBe(true);
  });

  it('answers a complete draft as ready to submit, with the area name and the zone', async () => {
    setDraft({
      storeName: { name: 'R9 Test Grocer' } as never,
      businessName: SEALED,
      phone: SEALED,
      address: SEALED,
      serviceAreaCode: 'area-1',
      zone: {
        operatingTimezone: 'Australia/Brisbane',
        timezoneSource: 'address',
        addressTimezone: 'Australia/Brisbane',
      } as never,
      identifier: { scheme, sealed: SEALED, index: SEALED },
      slug: 'r9-test-grocer' as never,
      activityRequested: true,
      taxRegistration: { registered: false, effectiveFrom: null },
    });

    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok && result.value).toMatchObject({
      status: 'ready-to-submit',
      storeName: 'R9 Test Grocer',
      slug: 'r9-test-grocer',
      serviceAreaName: 'Area One',
      outsideServiceArea: false,
      timezone: 'Australia/Brisbane',
      missing: [],
    });
    expect(result.ok && result.value.steps.at(-1)).toMatchObject({ state: 'to-do' });
  });

  it('marks an address outside every open area', async () => {
    setDraft({ address: SEALED, serviceAreaCode: null });

    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok && result.value).toMatchObject({
      status: 'outside-service-area',
      outsideServiceArea: true,
    });
  });

  it('says when a submission is waiting, so the page can send the reader to the review', async () => {
    await revisions.add(
      market,
      newPendingRevision({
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
          identifierIndex: null,
          businessNameFromRegister: false,
          taxRegistration: null,
        },
        contentHash: `hmac-sha256:${'0'.repeat(64)}` as never,
        register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
        operatingPostcode: '4109',
        agreement: TEST_AGREEMENT,
        reviewDueAt: null,
        now: START,
      }),
      SEALED,
    );

    const result = await useCase().execute(admin(), { sellerId });

    expect(result.ok && result.value).toMatchObject({ status: 'awaiting-review', submitted: true });
  });

  it('answers a seller with no owner yet with a null owner', async () => {
    directory.owners.delete(sellerId);
    const result = await useCase().execute(admin(), { sellerId });
    expect(result.ok && result.value.owner).toBeNull();
  });

  it('answers file.not-found for a malformed id, an unknown id and a seller identity does not know', async () => {
    const malformed = await useCase().execute(admin(), { sellerId: 'nope' });
    const unknown = await useCase().execute(admin(), { sellerId: ids.next<'Seller'>() });
    access.states.delete(sellerId);
    const unknownToIdentity = await useCase().execute(admin(), { sellerId });
    for (const result of [malformed, unknown, unknownToIdentity]) {
      expect(result).toEqual({ ok: false, error: { code: 'file.not-found' } });
    }
  });

  it('refuses without the list key, and answers access.denied when identity refuses', async () => {
    const gated = await useCase(denyAll).execute(admin(), { sellerId });
    expect(gated.ok).toBe(false);
    expect(!gated.ok && gated.error.code).toBe('access.denied');

    const refusing = {
      accountsOf: () => Promise.reject(new SellerAccountAccessRefused('refused')),
      idsByState: () => Promise.reject(new Error('not used')),
    };
    const refused = await useCase(admitAll, refusing).execute(admin(), { sellerId });
    expect(refused).toEqual({ ok: false, error: { code: 'access.denied' } });
  });

  it('answers sellers.unavailable when identity cannot answer', async () => {
    access.failing = true;
    const result = await useCase().execute(admin(), { sellerId });
    expect(result).toEqual({ ok: false, error: { code: 'sellers.unavailable' } });
  });
});
