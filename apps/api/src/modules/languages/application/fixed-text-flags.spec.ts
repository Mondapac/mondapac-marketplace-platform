import { encodeAuditFields, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { FIXED_LISTS, type FixedListText } from '../../../platform/languages/fixed-list-coverage';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { LANGUAGES_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigMarketDefaultLanguage } from '../infrastructure/config-market-default-language';
import type { FixedTextFlagsDependencies } from './fixed-text-flags-flow';
import type { FixedTextFlag, FixedTextFlagRepository } from './ports/fixed-text-flags';
import type { MarketLanguageRepository } from './ports/market-language.repository';
import { fullTranslatorAccess } from './testing/in-memory-translator-scopes';
import { FlagFixedTextsSystem } from './use-cases/flag-fixed-texts-system.use-case';
import { FlagFixedTexts } from './use-cases/flag-fixed-texts.use-case';
import { MarkFixedTextsReviewed } from './use-cases/mark-fixed-texts-reviewed.use-case';
import { ViewFixedTextFlags } from './use-cases/view-fixed-text-flags.use-case';

// The flag "Needs human review" on the names of the fixed lists, in memory on both Market fixtures: it is on
// the words, not on the entry, so a changed name has none; it is set by an admin for a list or by a load
// for its refs; and it goes only for the names that the person read.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ROW = id<'MarketLanguage'>(0x1a);

class InMemoryFlags implements FixedTextFlagRepository {
  readonly rows = new Map<string, FixedTextFlag>();
  private readonly at = (market: MarketContext, language: string) =>
    `${market.marketId}/${language}/`;
  list(market: MarketContext, language: string) {
    const start = this.at(market, language);
    return Promise.resolve([...this.rows].filter(([k]) => k.startsWith(start)).map(([, v]) => v));
  }
  put(market: MarketContext, language: string, flags: readonly FixedTextFlag[]) {
    for (const flag of flags) this.rows.set(this.at(market, language) + flag.ref, flag);
    return Promise.resolve();
  }
  remove(market: MarketContext, language: string, refs: readonly string[]) {
    for (const ref of refs) this.rows.delete(this.at(market, language) + ref);
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('fixed-list names that need review in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xad),
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'fixed-texts-abcdefgh',
  );
  const actingAs = {
    ...admin,
    actor: { ...admin.actor, actingAs: { adminAccountId: id(0xad) } },
  } as unknown as CallContext;
  const system = testCallContext(market, 'system');
  const defaults = new ConfigMarketDefaultLanguage(markets);
  const original = defaults.defaultLanguage(market);

  let names: FixedListText[] | null;
  let allowed: boolean;
  let held: boolean;
  let audited: AuditEntry[];
  let deps: FixedTextFlagsDependencies;
  const gate = createUseCaseGate(markets, {
    check: () =>
      Promise.resolve(
        allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      ),
  });

  const text = (list: FixedListText['list'], ref: string, name: string): FixedListText => ({
    list,
    ref,
    flagKey: `${ref}#id`,
    name,
    original: `${ref} original`,
  });
  const value = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const view = async () =>
    value(await new ViewFixedTextFlags(gate, deps).execute(admin, { language: 'fa' }));
  const flagged = async () => (await view()).texts.map((entry) => entry.ref);
  const digest = async (list: string) =>
    (await view()).lists.find((entry) => entry.list === list)?.digest;
  const flag = (input: object = {}, context = admin) =>
    new FlagFixedTexts(gate, deps).execute(context, {
      language: 'fa',
      list: 'categories',
      ...input,
    });
  const mark = (input: object, context = admin) =>
    new MarkFixedTextsReviewed(gate, deps).execute(context, {
      language: 'fa',
      list: 'categories',
      ...input,
    });
  const load = (refs: readonly string[], language = 'fa', context = system) =>
    new FlagFixedTextsSystem(gate, deps).execute(context, { language, refs });

  beforeEach(() => {
    names = [
      text('categories', 'category:fish', 'ماهی'),
      text('categories', 'category:eggs', 'تخم‌مرغ'),
      text('attribute-values', 'value:food-contains/peanut', 'بادام‌زمینی'),
    ];
    allowed = true;
    held = true;
    audited = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      languages: {
        find: (_market: MarketContext, language: string) =>
          Promise.resolve(language === 'fa' ? { id: ROW, language, version: 1 } : null),
        hold: () => Promise.resolve(held),
      } as unknown as MarketLanguageRepository,
      flags: new InMemoryFlags(),
      fixedLists: {
        expectedLists: FIXED_LISTS,
        count: () => Promise.resolve(null),
        names: (_market, _language, asked) => {
          expect(asked).toBe(original);
          return Promise.resolve(names);
        },
      },
      translators: fullTranslatorAccess,
      defaults,
      audit: {
        record: (_context, entry) => {
          const definition = LANGUAGES_AUDIT_ACTIONS.find((d) => d.action === entry.action);
          const encoded = encodeAuditFields(definition!.after, entry.after, {
            isKnownPermissionKey: () => false,
          });
          if (!encoded.ok) throw new Error(JSON.stringify(encoded.error));
          audited.push(entry);
          return Promise.resolve();
        },
      },
      clock: new FixedClock(Temporal.Instant.from('2026-12-30T02:00:00Z')),
    };
  });

  it('flags the names of one list and counts them per list', async () => {
    expect((await view()).texts).toEqual([]);
    expect(value(await flag())).toEqual({ flagged: 2 });

    const { lists, texts } = await view();
    expect(lists.map((entry) => [entry.list, entry.translated, entry.flagged])).toEqual([
      ['categories', 2, 2],
      ['attributes', 0, 0],
      ['attribute-values', 1, 0],
      ['tags', 0, 0],
      ['certificates', 0, 0],
    ]);
    expect(lists[2]!.digest).toBeNull();
    expect(texts[0]).toEqual({
      list: 'categories',
      ref: 'category:fish',
      name: 'ماهی',
      original: 'category:fish original',
    });
    expect(audited).toMatchObject([
      { action: 'languages.fixed-texts.flagged', after: { list: 'categories', count: 2 } },
    ]);
  });

  it('flags what a load wrote, and answers the refs it does not know', async () => {
    const refs = ['value:food-contains/peanut', 'category:none', 'category:fish'];
    expect(value(await load(refs))).toEqual({ flagged: 2, unknown: ['category:none'] });
    expect(await flagged()).toEqual(['category:fish', 'value:food-contains/peanut']);
    expect(audited[0]!.after).toEqual({ language: 'fa', list: null, count: 2 });
  });

  it('keeps the flag of an entry whose slug changes', async () => {
    value(await load(['category:fish']));
    names = [{ ...names![0]!, ref: 'category:seafood' }, ...names!.slice(1)];
    expect(await flagged()).toEqual(['category:seafood']);
  });

  it('writes nothing while the language itself is changing', async () => {
    value(await flag());
    const read = await digest('categories');
    held = false;
    const conflict = { error: { code: 'languages.conflict' } };
    expect(await flag()).toMatchObject(conflict);
    expect(await mark({ digest: read })).toMatchObject(conflict);
    expect(await flagged()).toHaveLength(2);
  });

  it('has no flag on a name whose words changed, and the flag again when they come back', async () => {
    value(await flag());
    const before = names!;
    names = [text('categories', 'category:fish', 'ماهی و میگو'), ...before.slice(1)];
    expect(await flagged()).toEqual(['category:eggs']);
    names = before;
    expect(await flagged()).toEqual(['category:fish', 'category:eggs']);
    names = before.slice(1);
    expect(await flagged()).toEqual(['category:eggs']);
  });

  it('takes the flags off the names that were read, and no other list', async () => {
    value(await flag());
    value(await load(['value:food-contains/peanut']));
    const read = await digest('categories');

    expect(value(await mark({ digest: read }))).toEqual({ marked: 2 });
    expect(await flagged()).toEqual(['value:food-contains/peanut']);
    expect(audited.at(-1)).toMatchObject({
      action: 'languages.fixed-texts.human-reviewed',
      after: { language: 'fa', list: 'categories', count: 2 },
    });
  });

  it('refuses the mark when a name or a flag moved since it was read', async () => {
    value(await load(['category:fish']));
    const read = await digest('categories');
    value(await load(['category:eggs']));
    expect(await mark({ digest: read })).toMatchObject({
      error: { code: 'languages.fixed-texts-changed' },
    });
    const both = await digest('categories');
    names = [text('categories', 'category:fish', 'ماهی تازه'), ...names!.slice(1)];
    expect(await mark({ digest: both })).toMatchObject({
      error: { code: 'languages.fixed-texts-changed' },
    });
    expect(await flagged()).toEqual(['category:eggs']);
  });

  it('never writes a flag of old words over one of newer words', async () => {
    const read = names!;
    const newer = [{ ...read[0]!, name: 'ماهی تازه' }, ...read.slice(1)];
    // While the admin's call reads the old names, a load writes new ones and flags them.
    const { fixedLists } = deps;
    let raced = false;
    deps = {
      ...deps,
      fixedLists: {
        ...fixedLists,
        names: async (...args) => {
          if (raced) return fixedLists.names(...args);
          raced = true;
          names = newer;
          value(await load(['category:fish']));
          return read;
        },
      },
    };
    expect(await flag()).toMatchObject({ error: { code: 'languages.conflict' } });
    expect(await flagged()).toEqual(['category:fish']);
  });

  it('refuses a bad input, an unknown language and lists that cannot be read', async () => {
    expect(await flag({ list: 'sellers' })).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await flag({ language: 7 })).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await mark({ digest: 'x' })).toMatchObject({ error: { code: 'validation.failed' } });
    expect(await flag({ language: 'de' })).toMatchObject({
      error: { code: 'languages.not-found' },
    });
    expect(await load([], original)).toMatchObject({ error: { code: 'languages.not-found' } });
    names = null;
    expect(await flag()).toMatchObject({ error: { code: 'languages.fixed-lists-unavailable' } });
  });

  it('lets only a person with the permission write, and only the system load', async () => {
    const denied = { error: { code: 'access.denied' } };
    expect(await flag({}, actingAs)).toMatchObject(denied);
    expect(await mark({ digest: '0'.repeat(12) }, actingAs)).toMatchObject(denied);
    expect(await load(['category:fish'], 'fa', admin)).toMatchObject(denied);
    deps = {
      ...deps,
      translators: {
        accessOf: () => Promise.resolve({ languages: ['ar'], kinds: ['site', 'email'] }),
      } as unknown as FixedTextFlagsDependencies['translators'],
    };
    expect(await flag()).toMatchObject(denied);
    deps = {
      ...deps,
      translators: {
        accessOf: () => Promise.resolve({ languages: ['fa'], kinds: ['email'] }),
      } as unknown as FixedTextFlagsDependencies['translators'],
    };
    expect(await flag()).toMatchObject(denied);
    allowed = false;
    expect(await flag()).toMatchObject(denied);
    expect(await flagged().catch(() => 'denied')).toBe('denied');
  });
});
