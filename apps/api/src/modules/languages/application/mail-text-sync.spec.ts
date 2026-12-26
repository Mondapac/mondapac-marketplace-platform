import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { buildManifest, fingerprintOf, type Manifest } from '@mondapac/translation-kit';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { createXlsxParser } from '../../../platform/xlsx-import/xlsx-import-parser';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import { ExceljsTranslationWorkbook } from '../infrastructure/exceljs-translation-workbook';
import { LANGUAGES_MAIL_APPROVE_STEP_UP } from '../contracts/step-up';
import { InMemoryMarketLanguages } from './testing/in-memory-market-languages';
import { InMemoryTranslations } from './testing/in-memory-translations';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import type { TranslationsDependencies } from './translations-dependencies';
import { ApproveTranslation } from './use-cases/approve-translation.use-case';
import { ReadOutdatedMailKeys } from './use-cases/read-outdated-mail-keys.use-case';
import { CountMailLanguages } from './use-cases/count-mail-languages.use-case';
import { ReadTranslationCatalogue } from './use-cases/read-translation-catalogue.use-case';
import { SaveTranslation } from './use-cases/save-translation.use-case';
import { SyncMailText } from './use-cases/sync-mail-text.use-case';
import { SyncTranslationKeys } from './use-cases/sync-translation-keys.use-case';

// The translations of a mail follow its English in force (email texts plan PR 1.3), on both Market fixtures.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const WRITER = id<'Account'>(0xad);
const READER = id<'Account'>(0xae);
const MAIL = 'notifications.order-shipped';
const HEADING = `${MAIL}.heading`;
const OPENING = `${MAIL}.opening`;
const ADDED = `${MAIL}.added-1`;
/** Locked in the mails: the same sentence in two of them. */
const NOTE = `${MAIL}.button-note`;
const OTHER_NOTE = 'notifications.order-ready.button-note';
const CODE: Readonly<Record<string, string>> = {
  [HEADING]: 'Your order is on its way',
  [OPENING]: 'We sent order {reference}.',
  [NOTE]: 'You will be asked to sign in',
  [OTHER_NOTE]: 'You will be asked to sign in',
};
const manifestOf = (release: number, texts: Readonly<Record<string, string>> = CODE): Manifest =>
  buildManifest({
    site: { header: { search: 'Search' } },
    identityMail: {},
    notifications: new Map(Object.entries(texts)),
    panels: { admin: {}, seller: {} },
    release,
  });

describe.each(['AU', 'ZZ'] as const)('the translations of an edited mail in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system');
  const admin = (accountId = WRITER): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );

  let clock: FixedClock;
  let manifest: Manifest;
  let store: InMemoryTranslations;
  let stepUp: FakeStepUp;
  let audit: AuditEntry[];
  let deps: TranslationsDependencies;

  const ok = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const failure = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): E => {
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };
  const release = (next: Manifest) => {
    manifest = next;
    return new SyncTranslationKeys(gate, deps).execute(system, {});
  };
  const follow = (
    revision: number,
    sameMeaningSince: number,
    parts: Readonly<Record<string, string>> | null,
    context = system,
  ) =>
    new SyncMailText(gate, deps).execute(context, {
      mail: MAIL,
      revision,
      sameMeaningSince,
      inForce: parts !== null,
      parts: Object.entries(parts ?? {}).map(([part, english]) => ({ id: part, english })),
    });
  const parts = (heading: string, more: Readonly<Record<string, string>> = {}) => ({
    heading,
    opening: CODE[OPENING]!,
    ...more,
  });
  const save = (key: string, text: string, expectedVersion = 0, language = 'fa') =>
    new SaveTranslation(gate, deps).execute(admin(), { language, key, text, expectedVersion });
  const approve = (input: Readonly<Record<string, unknown>>, accountId = READER) =>
    new ApproveTranslation(gate, deps).execute(admin(accountId), { language: 'fa', ...input });
  const text = (key: string, language = 'fa') => store.find(market, language, key);
  const key = (name: string) => store.findKey(market, name);
  const catalogue = async () =>
    ok(
      await new ReadTranslationCatalogue(gate, deps).execute(testCallContext(market, 'anonymous'), {
        language: 'fa',
      }),
    )!;

  beforeEach(async () => {
    clock = new FixedClock(T0);
    store = new InMemoryTranslations();
    stepUp = new FakeStepUp();
    audit = [];
    const languages = new InMemoryMarketLanguages();
    languages.rows.set(
      market.marketId,
      (['fa', 'de'] as const).map((language, index) => ({
        id: id<'MarketLanguage'>(0x700 + index),
        language,
        state: 'published' as const,
        version: 1,
        firstPublishedAt: T0,
        addedAt: T0,
        updatedAt: T0,
      })),
    );
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      translations: store,
      languages,
      defaults: new ConfigMarketDefaultLanguage(markets),
      manifest: { current: () => manifest },
      audit: {
        record: (_context, entry) => {
          const { after } = LANGUAGES_AUDIT_ACTIONS.find(({ action }) => action === entry.action)!;
          const options = { isKnownPermissionKey: () => false };
          if (after !== null) expect(encodeAuditFields(after, entry.after, options).ok).toBe(true);
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      workbook: new ExceljsTranslationWorkbook(),
      fileParser: createXlsxParser(),
      translators: fullTranslatorAccess,
      stepUp,
    };
    ok(await release(manifestOf(100)));
    ok(await save(HEADING, 'سفارش شما در راه است'));
    ok(await save(OPENING, 'سفارش {reference} فرستاده شد.'));
  });

  it('makes only the translations of other words Changed when the meaning changed', async () => {
    expect(ok(await follow(1, 1, parts('Good news: it is on its way')))).toEqual({
      outcome: 'synced',
      moved: 2,
      kept: 0,
    });
    expect(await key(HEADING)).toMatchObject({
      english: 'Good news: it is on its way',
      fingerprint: fingerprintOf('Good news: it is on its way'),
      edit: { code: { english: CODE[HEADING], fingerprint: fingerprintOf(CODE[HEADING]!) } },
    });
    expect(await text(HEADING)).toMatchObject({ status: 'changed', text: 'سفارش شما در راه است' });
    // Its words are the same as before, so its translation still says what the mail says.
    expect(await text(OPENING)).toMatchObject({ status: 'reviewed' });
    const { messages, follows } = await catalogue();
    expect(messages).toEqual({ [OPENING]: 'سفارش {reference} فرستاده شد.' });
    expect(follows).toEqual({ [OPENING]: fingerprintOf(CODE[OPENING]!) });
  });

  it('keeps the live translations after a small fix, and revives none that was Changed', async () => {
    ok(await follow(1, 1, parts('Good news')));
    ok(await save(HEADING, 'خبر خوب', 2));
    ok(await save(HEADING, 'Gute Nachricht', 0, 'de'));
    ok(await follow(2, 2, parts('Great news')));
    ok(await save(HEADING, 'خبر عالی', 4));
    // The German one was left Changed; the fix keeps the Persian one alone.
    expect(ok(await follow(3, 2, parts('Great news!')))).toMatchObject({ kept: 1 });
    expect(await text(HEADING)).toMatchObject({
      status: 'reviewed',
      text: 'خبر عالی',
      englishFingerprint: fingerprintOf('Great news!'),
      authorAccountId: WRITER,
      version: 6,
    });
    expect(store.revisions.at(-1)).toMatchObject({ action: 'follow', changedBy: null, version: 6 });
    expect(await text(HEADING, 'de')).toMatchObject({ status: 'changed' });
    expect((await catalogue()).follows[HEADING]).toBe(fingerprintOf('Great news!'));
  });

  it('keeps the translations of the code after small fixes from the start', async () => {
    expect(ok(await follow(2, 0, parts('Your order is on the way')))).toMatchObject({ kept: 1 });
    expect(await text(HEADING)).toMatchObject({ status: 'reviewed' });
  });

  it('keeps none when a change of the meaning lies between, though the last one was small', async () => {
    ok(await follow(1, 1, parts('One')));
    ok(await save(HEADING, 'یک', 2));
    expect(ok(await follow(4, 3, parts('Four')))).toMatchObject({ kept: 0 });
    expect(await text(HEADING)).toMatchObject({ status: 'changed' });
  });

  it('is harmless for repeated and late deliveries', async () => {
    ok(await follow(2, 2, parts('Two')));
    ok(await save(HEADING, 'دو', 2));
    const [before, revisions] = [await text(HEADING), store.revisions.length];
    expect(ok(await follow(2, 2, parts('Two')))).toEqual({
      outcome: 'up-to-date',
      moved: 0,
      kept: 0,
    });
    expect(ok(await follow(1, 0, parts('One')))).toEqual({ outcome: 'late', moved: 0, kept: 0 });
    expect(await text(HEADING)).toEqual(before);
    expect(store.revisions).toHaveLength(revisions);
    expect((await key(HEADING))?.english).toBe('Two');
  });

  it('makes a translation Changed when a small fix takes away what its checks rest on', async () => {
    ok(await follow(1, 1, parts('Hi', { opening: 'Call 0412 345 678 about {reference}.' })));
    ok(await save(OPENING, 'برای {reference} با ۰۴۱۲۳۴۵۶۷۸ تماس بگیرید.', 2));
    ok(await follow(2, 1, parts('Hi', { opening: 'Call us about {reference}.' })));
    expect(await text(OPENING)).toMatchObject({ status: 'changed' });
  });

  it('asks for an approval with a code when a small fix makes a text protected', async () => {
    ok(await follow(1, 1, parts('Hi', { opening: 'Never share it: {reference}.' })));
    ok(await save(OPENING, '{reference} را به کسی ندهید.', 2));
    const rows = store.rows.get(market.marketId)!;
    for (const [at, row] of rows) {
      if (row.key === OPENING) rows.set(at, { ...row, approvedByAccountId: READER });
    }
    ok(await follow(2, 1, parts('Hi', { opening: 'Never share this code: {reference}.' })));
    expect(await text(OPENING)).toMatchObject({
      status: 'needs-approval',
      sensitive: true,
      approvedByAccountId: null,
    });
  });

  it('goes back to the English of the code, and drops a paragraph that was added', async () => {
    ok(await follow(1, 1, parts('Hello', { 'added-1': 'Thank you.' })));
    ok(await save(ADDED, 'سپاس.'));
    expect(await key(ADDED)).toMatchObject({ state: 'active', edit: { code: null } });
    ok(await follow(2, 2, {}));
    expect(await key(HEADING)).toEqual({
      key: HEADING,
      kind: 'email',
      state: 'active',
      english: CODE[HEADING],
      fingerprint: fingerprintOf(CODE[HEADING]!),
    });
    expect((await key(ADDED))?.state).toBe('obsolete');
    expect(await text(ADDED)).toMatchObject({ status: 'obsolete' });
    // Approved again by a person: the emergency return stops the translations of the edited text.
    expect(await text(HEADING)).toMatchObject({ status: 'changed' });
  });

  it('does the same for a text that no longer fits the code, and never keeps over that gap', async () => {
    ok(await follow(1, 1, parts('Hello')));
    ok(await save(HEADING, 'سلام', 2));
    ok(await follow(1, 1, null));
    expect((await key(HEADING))?.english).toBe(CODE[HEADING]);
    expect(await text(HEADING)).toMatchObject({ status: 'changed' });
    ok(await save(HEADING, 'در راه', 4));
    // A later release fits it again: other words come back without anybody having said "small fix".
    ok(await follow(1, 1, parts('Hello')));
    expect(await text(HEADING)).toMatchObject({ status: 'changed' });
  });

  describe('and a release', () => {
    const NEXT = { ...CODE, [HEADING]: 'It is on its way' };

    it('leaves the English in force and its translations alone', async () => {
      ok(await follow(1, 1, parts('Hello')));
      ok(await save(HEADING, 'سلام', 2));
      const before = await text(HEADING);
      ok(await release(manifestOf(101, NEXT)));
      expect(await key(HEADING)).toMatchObject({
        english: 'Hello',
        edit: { code: { english: 'It is on its way' } },
      });
      expect(await text(HEADING)).toEqual(before);
      ok(await follow(2, 2, {}));
      expect((await key(HEADING))?.english).toBe('It is on its way');
    });

    it('ends the edit of a text that leaves the code, and keeps an added paragraph', async () => {
      ok(await follow(1, 1, parts('Hello', { 'added-1': 'Thank you.' })));
      const rest = Object.fromEntries(Object.entries(CODE).filter(([name]) => name !== HEADING));
      ok(await release(manifestOf(101, rest)));
      const gone = await key(HEADING);
      expect(gone?.state).toBe('obsolete');
      expect(gone).not.toHaveProperty('edit');
      expect((await key(ADDED))?.state).toBe('active');
    });

    it('is for the newer worker: an older one judges nothing', async () => {
      ok(await release(manifestOf(101)));
      manifest = manifestOf(100);
      expect(ok(await follow(1, 1, parts('Hello')))).toMatchObject({ outcome: 'older-release' });
      expect((await key(HEADING))?.english).toBe(CODE[HEADING]);
      expect(await store.followedMailText(market, MAIL)).toBeNull();
    });
  });

  it.each<[string, () => void]>([
    ['before the keys of the release are here', () => (manifest = manifestOf(101))],
    ['while they are being written', () => store.syncing.set(market.marketId, 100)],
  ])('waits %s, so that a small fix keeps nothing of an older default', async (_name, behind) => {
    behind();
    const before = await text(HEADING);
    expect(ok(await follow(1, 0, parts('Hello')))).toEqual({
      outcome: 'catalogue-behind',
      moved: 0,
      kept: 0,
    });
    expect(await text(HEADING)).toEqual(before);
    expect(await store.followedMailText(market, MAIL)).toBeNull();
  });

  it('is for the system alone, and reads its input', async () => {
    expect(failure(await follow(1, 1, parts('x'), admin()))).toEqual({ code: 'access.denied' });
    const refused = failure(await follow(1, 2, { 'Bad id': 'x', empty: ' ' }));
    expect(refused).toMatchObject({ code: 'validation.failed' });
  });

  it('counts the added languages with a translation of the mail, in any status', async () => {
    const count = async (mail: string) =>
      ok(
        await new CountMailLanguages(gate, deps).execute(testCallContext(market, 'anonymous'), {
          mail,
        }),
      );
    expect(await count(MAIL)).toBe(1);
    ok(await follow(1, 1, parts('Hello')));
    ok(await save(HEADING, 'Hallo', 0, 'de'));
    expect(await count(MAIL)).toBe(2);
    expect(await count('notifications.order-ready')).toBe(0);
    expect(await count('header')).toBeNull();
  });

  it('names the texts whose translation is behind, by key, and in which languages', async () => {
    const outdated = async () =>
      ok(
        await new ReadOutdatedMailKeys(gate, deps).execute(
          testCallContext(market, 'anonymous'),
          {},
        ),
      );
    expect(await outdated()).toEqual(new Map());
    ok(await follow(1, 1, parts('Hello')));
    expect(await outdated()).toEqual(new Map([[HEADING, ['fa']]]));
  });

  describe('a protected text', () => {
    const KEYS = [
      { key: NOTE, expectedVersion: 1 },
      { key: OTHER_NOTE, expectedVersion: 1 },
    ];
    beforeEach(async () => {
      for (const name of [NOTE, OTHER_NOTE]) {
        expect(ok(await save(name, 'باید وارد شوید'))).toMatchObject({
          row: { status: 'needs-approval', sensitive: true },
        });
      }
    });

    it('is approved by somebody else, with one code for the texts of the row, and audited', async () => {
      const { rows } = ok(await approve({ keys: KEYS }));
      expect(rows.map(({ key: name, status }) => [name, status])).toEqual([
        [OTHER_NOTE, 'reviewed'],
        [NOTE, 'reviewed'],
      ]);
      expect(stepUp.spent).toEqual([LANGUAGES_MAIL_APPROVE_STEP_UP]);
      expect(stepUp.subjects[0]).toMatch(/^mail-translation:[0-9a-f]{64}$/u);
      const approved = audit.filter(({ action }) => action === 'languages.translation.approved');
      expect(approved).toHaveLength(2);
      for (const { after } of approved) {
        expect(after).toMatchObject({ stepUpSessionId: expect.any(String) as string });
        expect(JSON.stringify(after, (_, v: unknown) => String(v))).not.toContain('وارد');
      }
    });

    it('takes no code of its author, and asks for none', async () => {
      expect(failure(await approve({ keys: KEYS }, WRITER))).toEqual({
        code: 'translations.own-text',
      });
      expect(stepUp.spent).toEqual([]);
    });

    it('names what the code must be for, which is another one after a change', async () => {
      stepUp.proofs = 0;
      const first = failure(await approve({ keys: KEYS }));
      expect(first).toMatchObject({
        code: 'second-factor.required',
        actionKey: LANGUAGES_MAIL_APPROVE_STEP_UP,
        subject: expect.stringMatching(/^mail-translation:/u) as string,
      });
      expect(await text(NOTE)).toMatchObject({ status: 'needs-approval' });
      const one = failure(await approve({ key: NOTE, expectedVersion: 1 }));
      ok(await save(NOTE, 'وارد شوید', 1));
      const changed = failure(await approve({ key: NOTE, expectedVersion: 2 }));
      const subjects = [first, one, changed].map((each) => (each as { subject: string }).subject);
      expect(new Set(subjects).size).toBe(3);
    });

    it('refuses the whole row when its texts are not the same any more', async () => {
      ok(await save(NOTE, 'وارد شوید', 1));
      expect(failure(await approve({ keys: KEYS }))).toEqual({ code: 'translations.conflict' });
      const keys = [{ key: NOTE, expectedVersion: 2 }, KEYS[1]];
      expect(failure(await approve({ keys }))).toEqual({ code: 'translations.conflict' });
      expect(await text(OTHER_NOTE)).toMatchObject({ status: 'needs-approval' });
      expect(stepUp.spent).toEqual([]);
    });

    it.each([
      [[]],
      [Array.from({ length: 101 }, () => KEYS[0])],
      [[KEYS[0], KEYS[0]]],
      [[{ key: NOTE, expectedVersion: 0 }]],
      ['x'],
      [[null]],
    ])('refuses a list of keys that it cannot read (%#)', async (keys) => {
      expect(failure(await approve({ keys }))).toMatchObject({ code: 'validation.failed' });
    });

    it('refuses a list beside a single key', async () => {
      const input = { keys: KEYS, key: NOTE, expectedVersion: 1 };
      expect(failure(await approve(input))).toMatchObject({ code: 'validation.failed' });
    });
  });

  it.each([
    ['به evil.com بروید', 'mail.address'],
    ['رمز خود را بفرستید', 'mail.secret'],
  ])('refuses to save %s', async (words, problem) => {
    expect(failure(await save(HEADING, words, 1))).toEqual({
      code: 'translations.rejected',
      problems: [{ code: problem }],
    });
  });
});
