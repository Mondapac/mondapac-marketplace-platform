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
  FakeRegisterNameHasher,
  FixedRegisterLookupPolicy,
  InMemoryRegisterChecks,
  InMemoryTaxProfiles,
  validIdentifiers,
} from '../../../../../test/support/sellers-register-fakes';
import {
  FakeSealer,
  InMemoryCounters,
  InMemoryFiles,
  InMemoryRevisions,
  ReadableCipher,
  RecordingOutbox,
  TransactionalUnitOfWork,
} from '../../../../../test/support/sellers-submit-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  newPendingRevision,
  type BusinessFileContent,
  type BusinessFileRevision,
} from '../../domain/business-file-revision';
import type { IdentifierIndexKey } from '../../domain/business-identifier';
import { SellerFile } from '../../domain/seller-file';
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
import type { RegisterLookupSettings } from '../ports/register-lookup-policy';
import { MyFileConfirmRegisterName } from './my-file-confirm-register-name.use-case';
import { MyFileSaveGeneral } from './my-file-save-general.use-case';
import { MyFileSaveIdentifier } from './my-file-save-identifier.use-case';
import { ReviewRemoveRegisterName } from './review-remove-register-name.use-case';

// ADR-0071 decision 3 (seller sign-up PR 2.2), on both Market fixtures with the stand-in register: the
// Owner is shown the registered name, confirms it without sending it, and an admin can delete it.

const START = Temporal.Instant.from('2026-10-08T10:00:00Z');
const ORIGIN = '203.0.113.7';
const NAME = 'RAHIMI FOODS';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const SCHEMES = {
  AU: validIdentifiers(abnScheme, 11, 2, ['5', '6', '7']),
  ZZ: validIdentifiers(zzCorpNoScheme, 9, 2, ['5', '6', '7']),
};
const market = (code: string): MarketContext => testMarketContext(code, 'default');

const active = (
  businessName: string | null,
  entityKind: 'individual' | 'organisation' | null = 'organisation',
): RegisterAnswer => ({
  outcome: 'active',
  values: {
    businessName,
    entityKind,
    registeredForIndirectTax: null,
    postcode: null,
    indirectTaxRegisteredFrom: null,
  },
});

function setUp(
  code: 'AU' | 'ZZ',
  changes: Partial<Extract<RegisterLookupSettings, { kind: 'configured' }>> = {},
) {
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const [number, otherNumber] = SCHEMES[code] as [string, string];
  const answers = new Map<string, RegisterAnswer>([
    [number, active(NAME)],
    [otherNumber, active('SOMEBODY ELSE')],
  ]);
  const fake = new FakeRegisterLookup(answers);
  const registerPolicy = new FixedRegisterLookupPolicy({
    [code]: {
      kind: 'configured',
      adapter: FAKE_REGISTER_ADAPTER,
      maxResultAgeDays: 30,
      perAccountLimit: 5,
      perOriginLimit: 30,
      marketDailyBudget: 1000,
      legalSuffixes: ['kk'],
      showsRegisteredName: true,
      ...changes,
    },
  });
  const files = new InMemoryFiles();
  const revisions = new InMemoryRevisions();
  const outbox = new RecordingOutbox();
  const counters = new InMemoryCounters();
  const registerChecks = new InMemoryRegisterChecks();
  const unitOfWork = new TransactionalUnitOfWork([
    files,
    revisions,
    outbox,
    counters,
    registerChecks,
  ]);
  const cipher = new ReadableCipher();
  const sealer = new FakeSealer();
  const policy = new MarketConfigSellerPolicy(markets);
  const blocked = { word: null as string | null };
  const contentFilter = {
    problems: (_market: MarketContext, texts: Readonly<Record<string, unknown>>) =>
      blocked.word !== null && String(texts.businessName).includes(blocked.word)
        ? [{ path: 'businessName', code: 'blocked-term' }]
        : [],
  };
  const deps = {
    unitOfWork,
    files,
    revisions,
    outbox,
    policy,
    cipher,
    counters,
    counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
    registerChecks,
    registerPolicy,
    registerLookups: new MarketConfigRegisterLookups(
      registerPolicy,
      new Map([[FAKE_REGISTER_ADAPTER, fake]]),
    ),
    taxProfiles: new InMemoryTaxProfiles(),
    addressFormats: new MarketConfigSellerFormats(markets),
    identifierSchemes: new MarketConfigIdentifierSchemes(markets),
    nameHasher: new FakeRegisterNameHasher(),
    contentFilter,
    clock,
  };
  const audits: AuditEntry[] = [];
  const sellerId = ids.next<'Seller'>();
  files.add(
    SellerFile.create({
      sellerId,
      marketId: market(code).marketId,
      origin: 'self',
      approvalRequiredAtRegistration: true,
      now: START,
    }),
  );
  const contextOf = (population: 'seller' | 'admin'): CallContext =>
    testCallContext(
      market(code),
      testAuthenticatedActor(market(code), {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? sellerId : null,
      }),
    );
  /** The reserved marker of an admin who acts as somebody else (no entry adapter mints it yet). */
  const actingAs = (population: 'seller' | 'admin'): CallContext => {
    const base = contextOf(population);
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: 'x' } } as never };
  };
  const owner = contextOf('seller');
  const save = new MyFileSaveIdentifier(gate, {
    ...deps,
    identifierIndex: new HmacIdentifierIndex(new Uint8Array(32).fill(9)),
  });
  const confirm = new MyFileConfirmRegisterName(gate, deps);
  const general = new MyFileSaveGeneral(gate, deps);
  const remove = new ReviewRemoveRegisterName(gate, {
    ...deps,
    sealer,
    audit: {
      record: (_context: CallContext, entry: AuditEntry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    },
  });
  const state = () => files.stored.get(`${code}|${sellerId}`)!;
  return {
    number,
    otherNumber,
    answers,
    fake,
    blocked,
    files,
    revisions,
    registerChecks,
    sealer,
    clock,
    ids,
    audits,
    sellerId,
    owner,
    contextOf,
    actingAs,
    state,
    remove,
    saveNumber: (identifier: string | null, context = owner) =>
      save.execute(context, { identifier, origin: ORIGIN }),
    confirm: (expectedVersion: number | undefined = state().version, context = owner) =>
      confirm.execute(context, {
        origin: ORIGIN,
        ...(expectedVersion === undefined ? {} : { expectedVersion }),
      }),
    saveGeneral: (businessName: string | null) =>
      general.execute(owner, { businessName, phone: '+61 7 3000 0000' }),
    storedName: async () => {
      const { businessName } = state().draft;
      if (businessName === null) return null;
      const opened = await cipher.open(market(code), sellerId, 'business-name', businessName);
      return opened.ok ? opened.value : null;
    },
    /** A submission of the draft as it is, in `status`. */
    async submitted(status: BusinessFileRevision['status'], fromRegister: boolean) {
      const content: BusinessFileContent = {
        schemaVersion: 1,
        storeName: 'Shop',
        businessName: NAME,
        phone: '+61730000000',
        contactEmail: null,
        address: {},
        registeredAddress: null,
        identifier: null,
        registeredForIndirectTax: null,
      };
      const sealed = await sealer.seal(market(code), sellerId, content);
      if (!sealed.ok) throw new Error('not sealed');
      const id = ids.next<'BusinessFileRevision'>();
      const revision = newPendingRevision({
        id,
        sellerId,
        kind: 'onboarding',
        revisionNo: revisions.rows.size + 1,
        authorKind: 'seller',
        authorAccountId: ids.next<'Account'>(),
        snapshot: {
          operatingTimezone: 'UTC',
          serviceAreaCode: 'test-area',
          addressTimezone: 'UTC',
          identifierIndex: state().draft.identifier?.index as IdentifierIndexKey,
          businessNameFromRegister: fromRegister,
          taxRegistration: null,
        },
        contentHash: sealed.value.contentHash,
        register: { outcome: 'not-performed', mismatches: [], checkedAt: null },
        operatingPostcode: '4000',
        agreement: {
          sellerTermsAcceptanceId: ids.next(),
          licenceStatementAcceptanceId: ids.next(),
          detailsStatementVersionNo: 1,
        },
        reviewDueAt: null,
        now: clock.now(),
      });
      revisions.rows.set(`${code}|${sellerId}|${id}`, {
        revision: { ...revision, status },
        sealed: sealed.value,
      });
      return id;
    },
    async contentOf(id: Id<'BusinessFileRevision'>) {
      const { sealed } = revisions.rows.get(`${code}|${sellerId}|${id}`)!;
      const opened = await sealer.open(market(code), sellerId, sealed.ciphertext);
      if (!opened.ok) throw new Error('not opened');
      return opened.value;
    },
  };
}
type Setup = ReturnType<typeof setUp>;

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

describe.each(['AU', 'ZZ'] as const)('the registered name in %s', (code) => {
  const shownThen = async (t: Setup) => {
    const saved = await t.saveNumber(t.number);
    expect(saved).toMatchObject({
      ok: true,
      value: {
        registerResult: 'matched',
        registerName: { name: NAME, entityKind: 'organisation' },
      },
    });
  };
  const confirmed = async (t: Setup) => {
    await shownThen(t);
    expect(await t.confirm()).toMatchObject({ ok: true, value: { result: 'confirmed' } });
  };

  describe('showing it', () => {
    it('answers it with the save, stores only a keyed hash of it and logs nothing of it', async () => {
      const t = setUp(code);
      await shownThen(t);
      expect(t.state().draft.businessName).toBeNull();
      expect(t.state().draft.businessNameFromRegister).toBe(false);
      const [row] = [...t.registerChecks.rows.values()];
      expect(row!.shownNameHash).toHaveLength(32);
      expect(JSON.stringify([...t.registerChecks.rows.values()])).not.toContain(NAME);
      expect(logged.join('\n')).not.toContain(NAME);
    });

    it('shows nothing in a Market whose switch is off, and nothing can be confirmed there', async () => {
      const t = setUp(code, { showsRegisteredName: false });
      expect(await t.saveNumber(t.number)).toMatchObject({
        ok: true,
        value: { registerResult: 'matched', registerName: null },
      });
      expect([...t.registerChecks.rows.values()][0]!.shownNameHash).toBeNull();
      const asked = t.fake.calls.length;
      expect(await t.confirm()).toEqual({ ok: false, error: { code: 'register-name.not-shown' } });
      expect(t.fake.calls).toHaveLength(asked);
    });

    it.each([
      ['no name', active(null)],
      ['a name the field refuses', active('x'.repeat(500))],
    ])('shows nothing when the register gives %s: the seller types it', async (_, answer) => {
      const t = setUp(code);
      t.answers.set(t.number, answer);
      expect(await t.saveNumber(t.number)).toMatchObject({
        ok: true,
        value: { registerResult: 'matched', registerName: null },
      });
      expect(await t.confirm()).toMatchObject({
        ok: true,
        value: { result: 'no-name', registerName: null },
      });
    });

    it('shows no name with a blocked word', async () => {
      const t = setUp(code);
      t.blocked.word = 'RAHIMI';
      expect(await t.saveNumber(t.number)).toMatchObject({ value: { registerName: null } });
    });

    it('never shows or writes it in an acting-as session', async () => {
      const t = setUp(code);
      const actingAs = t.actingAs('seller');
      expect(await t.saveNumber(t.number, actingAs)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      await shownThen(t);
      expect(await t.confirm(t.state().version, actingAs)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(t.state().draft.businessName).toBeNull();
    });
  });

  describe('"Yes, this is my business"', () => {
    it('writes the name of the register and keeps the answer current for the new version', async () => {
      const t = setUp(code);
      await shownThen(t);
      const before = t.state().version;
      const result = await t.confirm();
      expect(result).toMatchObject({
        ok: true,
        value: { result: 'confirmed', version: before + 1, registerName: { name: NAME } },
      });
      expect(await t.storedName()).toBe(NAME);
      expect(t.state().draft.businessNameFromRegister).toBe(true);
      const [row] = [...t.registerChecks.rows.values()];
      expect(row).toMatchObject({
        outcome: 'active',
        mismatches: [],
        comparedFileVersion: before + 1,
        shownNameHash: null,
      });
      expect(logged.join('\n')).not.toContain(NAME);
    });

    it('replaces another name that was typed before, and its mismatch goes', async () => {
      const t = setUp(code);
      await t.saveGeneral('Another Name');
      await shownThen(t);
      expect([...t.registerChecks.rows.values()][0]!.mismatches).toEqual(['business-name']);
      await t.confirm();
      expect([...t.registerChecks.rows.values()][0]!.mismatches).toEqual([]);
      expect(await t.storedName()).toBe(NAME);
    });

    it('asks again when the register now holds another name, and writes that one only then', async () => {
      const t = setUp(code);
      await shownThen(t);
      t.answers.set(t.number, active('NEW NAME', 'individual'));
      expect(await t.confirm()).toMatchObject({
        value: { result: 'shown', registerName: { name: 'NEW NAME', entityKind: 'individual' } },
      });
      expect(t.state().draft.businessName).toBeNull();
      expect(await t.confirm()).toMatchObject({ value: { result: 'confirmed' } });
      expect(await t.storedName()).toBe('NEW NAME');
    });

    it('asks again when the file changed after the name was shown', async () => {
      const t = setUp(code);
      await shownThen(t);
      const shownAt = t.state().version;
      await t.saveGeneral('Typed');
      expect(await t.confirm(shownAt)).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(await t.confirm()).toMatchObject({ value: { result: 'shown' } });
      expect(await t.storedName()).toBe('Typed');
    });

    it('refuses a page that names no version', async () => {
      const t = setUp(code);
      await shownThen(t);
      const asked = t.fake.calls.length;
      const use = await t.confirm(Number.NaN);
      expect(use).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(t.fake.calls).toHaveLength(asked);
    });

    it('writes nothing when another save wins while the register is asked', async () => {
      const t = setUp(code);
      await shownThen(t);
      t.fake.whileWaiting = async () => {
        t.fake.whileWaiting = null;
        await t.saveGeneral('Typed meanwhile');
      };
      expect(await t.confirm()).toEqual({ ok: false, error: { code: 'conflict.stale' } });
      expect(await t.storedName()).toBe('Typed meanwhile');
      expect(t.state().draft.businessNameFromRegister).toBe(false);
    });

    it('says not-matched for a number that is not found or cancelled by now, in one word', async () => {
      for (const outcome of ['not-found', 'cancelled'] as const) {
        const t = setUp(code);
        await shownThen(t);
        t.answers.set(t.number, { outcome });
        expect(await t.confirm()).toMatchObject({
          value: { result: 'not-matched', registerName: null },
        });
        expect(t.state().draft.businessName).toBeNull();
      }
    });

    it('never asks a refusal of the register away: only a reviewer or another number does', async () => {
      const t = setUp(code);
      t.answers.set(t.number, { outcome: 'cancelled' });
      await t.saveNumber(t.number);
      t.answers.set(t.number, active(NAME));
      const asked = t.registerChecks.answers.length;
      expect(await t.confirm()).toMatchObject({ ok: true, value: { result: 'not-matched' } });
      expect(t.registerChecks.answers).toHaveLength(asked);
      const [row] = [...t.registerChecks.rows.values()];
      expect(row).toMatchObject({ outcome: 'cancelled' });
      expect(row!.definiteNegativeAt).not.toBeNull();
    });

    it.each([
      ['the shown name', NAME, 'conflict.stale'],
      ['another name', 'NEW NAME', 'could-not-be-checked'],
    ])('keeps what a reviewer was told meanwhile, with %s', async (_, answered, outcome) => {
      const t = setUp(code);
      await shownThen(t);
      t.answers.set(t.number, active(answered));
      const [key] = [...t.registerChecks.rows.keys()];
      t.clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const ask = t.fake.lookup.bind(t.fake);
      jest.spyOn(t.fake, 'lookup').mockImplementationOnce(async (request) => {
        const answer = await ask(request);
        const at = t.clock.now().add({ seconds: 1 });
        t.registerChecks.rows.set(key!, {
          ...t.registerChecks.rows.get(key!)!,
          outcome: 'cancelled',
          definiteNegativeAt: at,
          checkedAt: at,
        });
        return answer;
      });
      const result = await t.confirm();
      expect(result.ok ? result.value.result : result.error.code).toBe(outcome);
      expect(t.registerChecks.rows.get(key!)).toMatchObject({ outcome: 'cancelled' });
      expect(t.state().draft.businessName).toBeNull();
    });

    it('keeps a refusal a reviewer was told while the same number is saved again', async () => {
      const t = setUp(code);
      t.answers.set(t.number, { outcome: 'unavailable' });
      await t.saveNumber(t.number);
      t.answers.set(t.number, active(NAME));
      t.clock.advance(Temporal.Duration.from({ hours: 1 }));
      const [key] = [...t.registerChecks.rows.keys()];
      const ask = t.fake.lookup.bind(t.fake);
      const lookup = jest.spyOn(t.fake, 'lookup').mockImplementationOnce(async (request) => {
        const at = t.clock.now().add({ seconds: 1 });
        t.registerChecks.rows.set(key!, {
          ...t.registerChecks.rows.get(key!)!,
          outcome: 'cancelled',
          definiteNegativeAt: at,
          checkedAt: at,
        });
        return ask(request);
      });
      expect(await t.saveNumber(t.number)).toMatchObject({
        ok: true,
        value: { registerResult: 'could-not-be-checked', registerName: null },
      });
      expect(lookup).toHaveBeenCalledTimes(1);
      expect(t.registerChecks.rows.get(key!)).toMatchObject({ outcome: 'cancelled' });
    });

    it('lets the seller go on when the register is down; its earlier answer stays', async () => {
      const t = setUp(code);
      await shownThen(t);
      t.answers.set(t.number, { outcome: 'unavailable' });
      expect(await t.confirm()).toMatchObject({ value: { result: 'could-not-be-checked' } });
      expect([...t.registerChecks.rows.values()][0]!.outcome).toBe('active');
      expect(await t.saveGeneral('Typed by hand')).toMatchObject({ ok: true });
    });

    it('spends the same quotas as a save: the account limit, then the Market budget', async () => {
      const limited = setUp(code, { perAccountLimit: 1 });
      await shownThen(limited);
      expect(await limited.confirm()).toMatchObject({ error: { code: 'lookup.limit' } });

      const spent = setUp(code, { marketDailyBudget: 1 });
      await shownThen(spent);
      expect(await spent.confirm()).toMatchObject({ value: { result: 'could-not-be-checked' } });
    });

    it('needs a saved number', async () => {
      const t = setUp(code);
      expect(await t.confirm()).toEqual({
        ok: false,
        error: { code: 'file.incomplete', missing: ['identifier'] },
      });
      expect(t.fake.calls).toHaveLength(0);
    });

    it('withdraws a waiting submission, as every edit does', async () => {
      const t = setUp(code);
      await shownThen(t);
      const id = await t.submitted('pending', false);
      expect(await t.confirm()).toMatchObject({ value: { submissionWithdrawn: true } });
      expect(t.revisions.rows.get(`${code}|${t.sellerId}|${id}`)!.revision.status).toBe(
        'withdrawn',
      );
    });
  });

  describe('where the name came from', () => {
    it('stays with a save that does not change the name, and asks the register nothing', async () => {
      const t = setUp(code);
      await confirmed(t);
      const asked = t.fake.calls.length;
      await t.saveGeneral(NAME);
      expect(t.state().draft.businessNameFromRegister).toBe(true);
      expect(t.fake.calls).toHaveLength(asked);
    });

    it('ends when the seller types another name, also when they type the same one again later', async () => {
      const t = setUp(code);
      await confirmed(t);
      await t.saveGeneral('Mine');
      expect(t.state().draft.businessNameFromRegister).toBe(false);
      await t.saveGeneral(NAME);
      expect(t.state().draft.businessNameFromRegister).toBe(false);
    });

    it.each(['another number', 'no number'])('goes with the number: %s', async (which) => {
      const t = setUp(code);
      await confirmed(t);
      await t.saveNumber(which === 'no number' ? null : t.otherNumber);
      expect(t.state().draft.businessName).toBeNull();
      expect(t.state().draft.businessNameFromRegister).toBe(false);
    });

    it('leaves a typed name alone when the number changes', async () => {
      const t = setUp(code);
      await t.saveGeneral('Mine');
      await t.saveNumber(t.number);
      await t.saveNumber(t.otherNumber);
      expect(await t.storedName()).toBe('Mine');
    });
  });

  describe('deleting it on the register`s notice', () => {
    it('removes it from the draft and every submission, withdraws the waiting one and audits it', async () => {
      const t = setUp(code);
      await confirmed(t);
      const old = await t.submitted('withdrawn', true);
      const typed = await t.submitted('withdrawn', false);
      const waiting = await t.submitted('pending', true);
      expect(await t.remove.execute(t.contextOf('admin'), { sellerId: t.sellerId })).toEqual({
        ok: true,
        value: { submissionWithdrawn: true },
      });
      expect(t.state().draft.businessName).toBeNull();
      expect((await t.contentOf(old)).businessName).toBe('');
      expect((await t.contentOf(waiting)).businessName).toBe('');
      expect((await t.contentOf(waiting)).phone).toBe('+61730000000');
      // A name the seller typed is the seller's, not the register's.
      expect((await t.contentOf(typed)).businessName).toBe(NAME);
      const row = t.revisions.rows.get(`${code}|${t.sellerId}|${waiting}`)!;
      expect(row.revision).toMatchObject({
        status: 'withdrawn',
        withdrawal: { byKind: 'admin' },
        contentHash: row.sealed.contentHash,
      });
      expect(t.audits).toHaveLength(1);
      expect(JSON.stringify(t.audits)).not.toContain(NAME);
      expect(logged.join('\n')).not.toContain(NAME);
    });

    it('works on an approved seller, whose draft is otherwise frozen', async () => {
      const t = setUp(code);
      await confirmed(t);
      const approved = await t.submitted('approved', true);
      t.files.stored.set(`${code}|${t.sellerId}`, { ...t.state(), hasApprovedRevision: true });
      expect(await t.remove.execute(t.contextOf('admin'), { sellerId: t.sellerId })).toMatchObject({
        ok: true,
        value: { submissionWithdrawn: false },
      });
      expect((await t.contentOf(approved)).businessName).toBe('');
      expect(t.state().draft.businessName).toBeNull();
    });

    it('gives a content that is not the submitted one no new hash', async () => {
      const t = setUp(code);
      await confirmed(t);
      const swapped = await t.submitted('withdrawn', true);
      const key = `${code}|${t.sellerId}|${swapped}`;
      const row = t.revisions.rows.get(key)!;
      const revision = { ...row.revision, contentHash: `hmac-sha256:${'0'.repeat(64)}` as never };
      t.revisions.rows.set(key, { ...row, revision });
      expect(await t.remove.execute(t.contextOf('admin'), { sellerId: t.sellerId })).toEqual({
        ok: false,
        error: { code: 'sellers.unavailable' },
      });
      expect(await t.storedName()).toBe(NAME);
    });

    it('forgets the hash of a name that was only shown', async () => {
      const t = setUp(code);
      await confirmed(t);
      t.registerChecks.rows.forEach((row, key) =>
        t.registerChecks.rows.set(key, { ...row, shownNameHash: new Uint8Array(32) }),
      );
      await t.remove.execute(t.contextOf('admin'), { sellerId: t.sellerId });
      expect([...t.registerChecks.rows.values()][0]!.shownNameHash).toBeNull();
    });

    it('changes nothing while a decision is in flight, or when a new submission came in between', async () => {
      const t = setUp(code);
      await confirmed(t);
      const intent = {
        kind: 'approve-requested',
        attemptId: 'a',
        revisionId: 'r',
        since: START,
      } as never;
      t.files.stored.set(`${code}|${t.sellerId}`, { ...t.state(), decisionIntent: intent });
      const admin = t.contextOf('admin');
      expect(await t.remove.execute(admin, { sellerId: t.sellerId })).toEqual({
        ok: false,
        error: { code: 'file.decision-in-progress' },
      });
      t.files.stored.set(`${code}|${t.sellerId}`, { ...t.state(), decisionIntent: null });
      const late = await t.submitted('withdrawn', true);
      const { rows } = t.revisions;
      const key = `${code}|${t.sellerId}|${late}`;
      const row = rows.get(key)!;
      rows.delete(key);
      t.files.beforeWrite = () => rows.set(key, row);
      expect(await t.remove.execute(admin, { sellerId: t.sellerId })).toEqual({
        ok: false,
        error: { code: 'conflict.stale' },
      });
      expect(await t.storedName()).toBe(NAME);
    });

    it('refuses a seller with no such name, an unknown one, and anybody but an admin', async () => {
      const t = setUp(code);
      const admin = t.contextOf('admin');
      const codeOf = async (context: CallContext, sellerId: unknown) => {
        const result = await t.remove.execute(context, { sellerId });
        return result.ok ? 'ok' : result.error.code;
      };
      await t.saveGeneral('Mine');
      expect(await codeOf(admin, t.sellerId)).toBe('review.no-register-name');
      expect(await codeOf(admin, t.ids.next())).toBe('file.not-found');
      expect(await codeOf(admin, 'x')).toBe('file.not-found');
      expect(await codeOf(t.owner, t.sellerId)).toBe('access.denied');
      expect(await codeOf(t.actingAs('admin'), t.sellerId)).toBe('access.denied');
    });
  });
});
