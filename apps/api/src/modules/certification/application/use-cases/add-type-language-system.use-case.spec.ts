import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryOutbox } from '../../../../../test/support/certification-fakes';
import { MemoryRegistry } from '../../../../../test/support/certification-registry-fakes';
import { RecordingAudit } from '../../../../../test/support/certification-review-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { CertificationTypeCode } from '../../domain/claim-types';
import { matchClaimTerms, prepareVocabulary } from '../../domain/claim-text-matcher';
import { loadBadgeArtworkKeys } from '../../infrastructure/badge-artwork-keys';
import { CheckedInTypeSeed } from '../../infrastructure/seed/checked-in-type-seed';
import { FileTypeLanguageWords } from '../../infrastructure/seed/file-type-language-words';
import type { TypeLanguageWords, TypeLanguageWordsSource } from '../ports/type-language-words';
import { AddTypeLanguageSystem } from './add-type-language-system.use-case';
import { SEED_AUTHOR_ACCOUNT_ID } from './seed-certification-types.use-case';

// The words of a language on the seeded types (ADR-0068 decision 5), on both Market fixtures. The SQL is
// in test/db/certification-seed.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-30T00:00:00Z');
const seed = new CheckedInTypeSeed();

const LANGUAGES = ['ar', 'de', 'el', 'fa', 'fil', 'hi', 'it', 'ja', 'ko', 'ms', 'ru', 'zh'];

function rig(
  market: MarketContext,
  words: TypeLanguageWordsSource,
  added: readonly string[] = LANGUAGES,
) {
  const clock = new FixedClock(T0);
  const ids = new SequenceIdGenerator(clock);
  const registry = new MemoryRegistry();
  const audit = new RecordingAudit();
  const outbox = new MemoryOutbox();
  for (const type of seed.types(market)) {
    registry.addType(
      market,
      { id: ids.next<'CertificationType'>(), code: type.code, status: type.status },
      { id: ids.next<'CertificationTypeRevision'>(), content: type.content },
      T0,
      'seed',
    );
  }
  const useCase = new AddTypeLanguageSystem(createUseCaseGate(markets, null), {
    unitOfWork: registry.unitOfWork,
    registry,
    audit,
    outbox,
    clock,
    ids,
    supportedLocales: (m) => markets.get(m.marketId).supportedLocales,
    writableLocales: (m) => [...markets.get(m.marketId).supportedLocales, ...added],
    badgeArtworkKeys: loadBadgeArtworkKeys(),
    words,
  });
  const context = testCallContext(market, 'system', 'add-type-language-01');
  return {
    registry,
    audit,
    outbox,
    ids,
    run: (language: string, by: CallContext = context) => useCase.execute(by, { language }),
    contentOf: async (code: string) => {
      const type = [...registry.state.types.values()].find((t) => t.code === code)!;
      return (await registry.revision(market, type.publishedRevisionId))!.content;
    },
    typeOf: (code: string) => [...registry.state.types.values()].find((t) => t.code === code)!,
  };
}

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('AddTypeLanguageSystem in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const codes = seed.types(market).map((type) => type.code);
  const wordsOf = (type: string): TypeLanguageWords => ({
    name: `नाम ${type}`,
    customerDescription: 'विवरण',
    claimTerms: [`प्रमाणित ${type}`],
  });
  const source = (types: readonly string[] = codes): TypeLanguageWordsSource => ({
    words: (language) =>
      language === 'hi'
        ? new Map(types.map((type) => [type as CertificationTypeCode, wordsOf(type)]))
        : null,
  });

  it('writes the language on every type, once, and leaves the rest of the type as it was', async () => {
    const r = rig(market, source());
    const before = await r.contentOf(codes[0]!);
    const first = await r.run('hi');
    expect(first).toEqual({
      ok: true,
      value: { added: [...codes].sort(), unchanged: [], waiting: [], withoutWords: [] },
    });
    const after = await r.contentOf(codes[0]!);
    expect(after).toEqual({
      ...before,
      locales: { ...before.locales, hi: wordsOf(codes[0]!) },
    });
    expect(r.audit.entries.map((entry) => entry.action)).toEqual(
      codes.map(() => 'certification.type.language-added'),
    );
    expect(r.outbox.events).toHaveLength(codes.length);
    const written = [...r.registry.state.revisions.values()].filter((row) => row.revisionNo === 2);
    expect(written.every((row) => row.authorAccountId === SEED_AUTHOR_ACCOUNT_ID)).toBe(true);

    expect(await r.run('hi')).toMatchObject({
      ok: true,
      value: { added: [], unchanged: [...codes].sort() },
    });
    expect(r.outbox.events).toHaveLength(codes.length);
  });

  it('never rewrites claim terms or a name that a person wrote', async () => {
    const r = rig(market, source());
    const own = { name: 'अपना', customerDescription: 'अपना विवरण', claimTerms: ['अपना शब्द'] };
    const [withTerms, withName] = [codes[0]!, codes[1]!];
    for (const [type, text] of [
      [withTerms, own],
      [withName, { ...own, claimTerms: [] }],
    ] as const) {
      const row = r.typeOf(type);
      const revision = r.registry.state.revisions.get(row.publishedRevisionId)!;
      r.registry.state.revisions.set(revision.id, {
        ...revision,
        content: {
          ...revision.content,
          locales: { ...revision.content.locales, hi: text },
        },
      });
    }
    expect(await r.run('hi')).toMatchObject({ ok: true, value: { unchanged: [withTerms] } });
    expect((await r.contentOf(withTerms)).locales.hi).toEqual(own);
    expect((await r.contentOf(withName)).locales.hi).toEqual({
      ...own,
      claimTerms: wordsOf(withName).claimTerms,
    });
  });

  it('leaves a type alone whose change waits for a second admin', async () => {
    const r = rig(market, source());
    const type = r.typeOf(codes[0]!);
    r.registry.pendingProposal = (_market, subject, id) =>
      Promise.resolve(subject === 'type-revision' && id === type.id ? ({} as never) : null);
    expect(await r.run('hi')).toMatchObject({ ok: true, value: { waiting: [codes[0]] } });
    expect((await r.contentOf(codes[0]!)).locales.hi).toBeUndefined();
  });

  it('names the types that the file does not know', async () => {
    const r = rig(market, source(codes.slice(1)));
    expect(await r.run('hi')).toMatchObject({ ok: true, value: { withoutWords: [codes[0]] } });
  });

  it('refuses a claim term that the matcher cannot use, and writes nothing on that type', async () => {
    const bad = new Map([[codes[0]!, { ...wordsOf(codes[0]!), claimTerms: ['--'] }]]);
    const r = rig(market, { words: () => bad });
    expect(await r.run('hi')).toMatchObject({
      ok: false,
      error: { code: 'type.revision-invalid', typeCode: codes[0] },
    });
    expect(r.audit.entries).toEqual([]);
    expect((await r.contentOf(codes[0]!)).locales.hi).toBeUndefined();
  });

  it('is stale when an admin saves the type meanwhile', async () => {
    const r = rig(market, source());
    r.registry.beforeTypeLock = () => {
      for (const row of r.registry.state.types.values()) row.version += 1;
    };
    expect(await r.run('hi')).toEqual({ ok: false, error: { code: 'conflict.stale' } });
  });

  it('is for the system only, and for a language that has a file', async () => {
    const r = rig(market, source());
    const visitor = testCallContext(market, 'anonymous', 'add-type-language-02');
    expect(await r.run('hi', visitor)).toMatchObject({ error: { code: 'access.denied' } });
    const unknown = { ok: false, error: { code: 'type.language-unknown' } };
    expect(await r.run('fr')).toEqual(unknown);
    // A file is there, but the Market has not added the language.
    expect(await rig(market, source(), []).run('hi')).toEqual(unknown);
  });
});

describe('the checked-in words', () => {
  const market = testMarketContext('AU', 'default');
  const words = new FileTypeLanguageWords();

  it.each(LANGUAGES)(
    'pass every rule of a revision in %s, and the check then sees them',
    async (l) => {
      const r = rig(market, words);
      const codes = seed.types(market).map((type) => type.code);
      expect(await r.run(l)).toEqual({
        ok: true,
        value: { added: [...codes].sort(), unchanged: [], waiting: [], withoutWords: [] },
      });
      const entries = await Promise.all(
        codes.map(async (type) => ({
          typeCode: type,
          terms: (await r.contentOf(type)).locales[l]!.claimTerms,
        })),
      );
      const vocabulary = prepareVocabulary(entries);
      for (const entry of entries) {
        for (const matches of matchClaimTerms(entry.terms, vocabulary)) {
          expect(matches.map((match) => match.typeCode)).toContain(entry.typeCode);
        }
      }
    },
  );

  // The terms of every language read every text. "First product" in Hindi and "crab; lobster" once
  // tripped the pass that folds repeated letters.
  it('see no claim in ordinary words of a shop', () => {
    const entries = seed.types(market).map((type) => ({
      typeCode: type.code,
      terms: LANGUAGES.flatMap((l) => words.words(l)!.get(type.code)!.claimTerms),
    }));
    const texts = [
      'पहला प्रोडक्ट',
      'पहला उत्पाद भेजें',
      'पहला भोजन',
      'पहला प्रमाणपत्र',
      'crab; lobster; bugs',
      'Fresh fish and lobster tails',
      'نان گندم و جو',
      'خبز وزيت زيتون',
      '新鲜水果和蔬菜',
      'ताज़े फल और सब्ज़ियाँ',
    ];
    expect(matchClaimTerms(texts, prepareVocabulary(entries))).toEqual(texts.map(() => []));
  });

  it('are none for a language without a file', () => {
    expect(words.words('fr')).toBeNull();
    expect(words.words('en')).toBeNull();
  });
});
