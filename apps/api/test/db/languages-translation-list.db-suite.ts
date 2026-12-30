import { Temporal } from '@mondapac/shared-kernel';

import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { buildManifest, fingerprintOf, panelOfKey, type Manifest } from '@mondapac/translation-kit';
import { Client } from 'pg';
import type {
  TranslationKeyRecord,
  TranslationRecord,
} from '../../src/modules/languages/application/ports/translation.repository';
import { InMemoryTranslations } from '../../src/modules/languages/application/testing/in-memory-translations';
import type { TranslationsDependencies } from '../../src/modules/languages/application/translations-dependencies';
import { SYNC_BATCH_KEYS } from '../../src/modules/languages/application/translations-flow';
import { ConfigMarketDefaultLanguage } from '../../src/modules/languages/infrastructure/config-market-default-language';
import { SyncTranslationKeys } from '../../src/modules/languages/application/use-cases/sync-translation-keys.use-case';
import {
  KEY_KINDS,
  keyFacts,
  SITE_KINDS,
  TRANSLATION_LIST_STATUSES,
  type AiSource,
  type KeyKind,
  type TranslationStatus,
} from '../../src/modules/languages/domain/translation';
import {
  LANGUAGE_SURFACES,
  type LanguageSurface,
} from '../../src/modules/languages/domain/surfaces';
import {
  TRANSLATION_SORTS,
  TRANSLATION_VIEWS,
  type TranslationGroup,
  type TranslationSelector,
} from '../../src/modules/languages/domain/translation-list';
import { PrismaTranslationRepository } from '../../src/modules/languages/infrastructure/prisma-translation.repository';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PrismaRawReadPort } from '../../src/platform/persistence/raw-reads/prisma-raw-read-port';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { ownerTestDatabaseUrl } from './test-database';

// The Translations list and the key sync at size (plan of the twelve languages, 0.3). Run from
// languages-translations.db-spec.ts, before its own tests: both write the same tables of the same
// Markets, so they may not run side by side. This suite saves no revision and empties what it wrote.

const T0 = Temporal.Instant.from('2026-12-25T04:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

/** A small repeatable random generator, so a failure can be run again. */
function seeded(seed: number) {
  let state = seed;
  const next = (): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  return {
    chance: (p: number) => next() < p,
    pick: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)] as T,
  };
}

const ENGLISH = [
  'Search',
  'search',
  'SEARCH ALL',
  'Search products',
  'Pay {amount}',
  'Read our <l1>returns policy</l1>.',
  '{count, plural, one {# item} other {# items}}',
  'Certified halal',
  '100% cotton',
  '100 per cent',
  'snake_case',
  'snakeXcase',
  'back\\slash',
  'Café',
  'Cafe',
  'co-op',
  'coop',
  'Éclair',
  'zebra',
  'Zebra',
  '… more',
  '"Quoted"',
  'Über',
] as const;
const TEXTS = ['جستجو', 'پرداخت {amount}', 'ПОИСК', 'поиск', 'Suche', 'suche 100%', 'a_b'] as const;
const AREAS = [
  'header',
  'checkout',
  'identity.mail',
  'page.help',
  'page.returns',
  'home',
  'admin-panel.header',
  'admin-panel.serviceAreas',
  'seller-panel.home',
] as const;

const kindOf = (area: string): KeyKind =>
  panelOfKey(`${area}.x`) ??
  (area.startsWith('page') ? 'page' : area.startsWith('identity') ? 'email' : 'site');

export function describeTranslationListAtSize(): void {
  describe.each(TEST_MARKETS)('translation list and key sync at size in market %s', (code) => {
    const market = marketOf(code);
    const clock = new FixedClock(T0);
    const ids = new UuidV7IdGenerator(clock);
    const me = ids.next<'Account'>();
    const other = ids.next<'Account'>();
    let db: Persistence;
    let owner: Client;
    let store: PrismaTranslationRepository;

    const read = async <T>(work: () => Promise<T>): Promise<T> => {
      const result = await db.unitOfWork.run<T, never>(
        market,
        async () => ({ ok: true, value: await work() }),
        { readOnly: true },
      );
      if (!result.ok) throw new Error('read');
      return result.value;
    };
    const wipe = async (): Promise<void> => {
      for (const table of [
        'translations',
        'translation_keys',
        'translation_release',
        'catalogue_versions',
        'panel_catalogue_versions',
      ]) {
        await owner.query(`DELETE FROM languages.${table} WHERE market_id = $1`, [market.marketId]);
      }
    };

    beforeAll(async () => {
      db = createPersistence();
      owner = new Client({ connectionString: ownerTestDatabaseUrl() });
      await owner.connect();
      store = new PrismaTranslationRepository(
        db.service,
        new PrismaRawReadPort(db.root).forModule('languages'),
      );
      await wipe();
    });
    afterAll(async () => {
      await wipe();
      await db.close();
      await owner.end();
    });

    describe('the SQL answers and the rules in TypeScript', () => {
      const reference = new InMemoryTranslations();
      /** The fields of a row as the port declares them (the reference carries two more). */
      const plain = (groups: readonly TranslationGroup[]) =>
        groups.map((group) => ({
          id: group.id,
          keys: group.keys,
          kind: group.kind,
          areas: group.areas,
          english: group.english,
          status: group.status,
          text: group.text,
          sensitive: group.sensitive,
          uses: group.uses,
          updatedAtMs: group.updatedAtMs,
          mine: group.mine,
          approvableByYou: group.approvableByYou,
          aiDraft: group.aiDraft,
          aiWords: group.aiWords,
          needsHumanReview: group.needsHumanReview,
        }));
      const same = async (
        selector: TranslationSelector,
        sort: string,
        page: readonly [offset: number, limit: number] = [0, 100],
        kinds: readonly KeyKind[] = KEY_KINDS,
      ) => {
        const query = {
          language: 'fa',
          viewer: me,
          kinds,
          selector,
          sort: sort.split(':')[0] as 'area',
          direction: sort.split(':')[1] as 'asc',
          offset: page[0],
          limit: page[1],
        };
        const answer = await read(() => store.listGroups(market, query));
        const expected = await reference.listGroups(market, query);
        expect({ query, counts: answer.counts, groups: answer.groups }).toEqual({
          query,
          counts: expected.counts,
          groups: plain(expected.groups),
        });
      };
      const ALL: TranslationSelector = {
        view: 'all',
        q: null,
        area: null,
        kind: null,
        status: null,
        claim: false,
        placeholders: false,
        doubt: false,
        unedited: false,
      };

      beforeAll(async () => {
        const random = seeded(code === 'AU' ? 7 : 11);
        const keys = new Map<string, TranslationKeyRecord>();
        const rows = new Map<string, TranslationRecord>();
        for (let index = 0; index < 400; index += 1) {
          const area = random.pick(AREAS);
          const english = random.pick(ENGLISH);
          const key = `${area}.${random.pick(['Title', 'title', 'body'])}-${index}`;
          keys.set(key, {
            key,
            kind: kindOf(area),
            english,
            fingerprint: fingerprintOf(english),
            state: random.chance(0.1) ? 'obsolete' : 'active',
          });
          for (const language of ['fa', 'ar']) {
            if (random.chance(0.35)) continue;
            const status = random.pick<TranslationStatus>([
              'draft',
              'reviewed',
              'needs-approval',
              'changed',
              'obsolete',
            ]);
            const sensitive = random.chance(0.3);
            const author = random.pick([me, other]);
            // Every third text is an AI draft, or was one before a person approved it.
            const ai: AiSource | null =
              status !== 'needs-approval' && random.chance(0.3)
                ? {
                    model: 'model-1',
                    run: 'run-1',
                    doubts: random.pick([[], ['claim'], ['length', 'meaning']]),
                    note: random.pick([null, 'meaning: other words']),
                  }
                : null;
            rows.set(`${language}\u0000${key}`, {
              id: ids.next<'Translation'>(),
              language,
              key,
              text: random.pick(TEXTS),
              status,
              englishFingerprint: fingerprintOf(english),
              sensitive,
              version: random.pick([1, 2, 3]),
              authorAccountId: ai === null ? author : null,
              ai,
              approvedByAccountId:
                status === 'reviewed' && (sensitive || ai !== null)
                  ? author === me
                    ? other
                    : me
                  : null,
              needsHumanReview: random.chance(0.4),
              createdAt: T0,
              updatedAt: T0.add({ seconds: random.pick([0, 1, 60, 3600]) }),
            });
          }
        }
        reference.keyRows.set(market.marketId, keys);
        reference.rows.set(market.marketId, rows);
        await owner.query(
          `INSERT INTO languages.translation_keys
             (market_id, tenant_id, key, kind, english, fingerprint, state, first_release,
              last_release, updated_at, area, claim_word)
           SELECT $1, $2, r.key, r.kind, r.english, r.fingerprint, r.state, 1, 1, $3, r.area, r."claimWord"
             FROM jsonb_to_recordset($4::jsonb) AS r(key text, kind text, english text,
               fingerprint text, state text, area text, "claimWord" boolean)`,
          [
            market.marketId,
            market.tenantId,
            T0.toString(),
            JSON.stringify(
              [...keys.values()].map((k) => ({ ...k, ...keyFacts(k.key, k.english) })),
            ),
          ],
        );
        await owner.query(
          `INSERT INTO languages.translations
             (id, market_id, tenant_id, language, key, text, status, english_fingerprint, sensitive,
              version, author_account_id, approved_by_account_id, created_at, updated_at,
              author_kind, ai_model, ai_run, ai_doubts, ai_note, needs_human_review)
           SELECT r.id, $1, $2, r.language, r.key, r.text, r.status, r."englishFingerprint",
                  r.sensitive, r.version, r."authorAccountId", r."approvedByAccountId",
                  r."createdAt", r."updatedAt", CASE WHEN r.ai IS NULL THEN 'person' ELSE 'ai' END,
                  r.ai->>'model', r.ai->>'run',
                  ARRAY(SELECT jsonb_array_elements_text(r.ai->'doubts')), r.ai->>'note',
                  r."needsHumanReview"
             FROM jsonb_to_recordset($3::jsonb) AS r(id uuid, language text, key text, text text,
               status text, "englishFingerprint" text, sensitive boolean, version int,
               "authorAccountId" uuid, "approvedByAccountId" uuid, "createdAt" timestamptz,
               "updatedAt" timestamptz, ai jsonb, "needsHumanReview" boolean)`,
          [
            market.marketId,
            market.tenantId,
            JSON.stringify(
              [...rows.values()].map(({ ai, ...row }) => (ai === null ? row : { ...row, ai })),
            ),
          ],
        );
      });

      it.each(TRANSLATION_VIEWS)('agree on the view %s in every order', async (view) => {
        for (const sort of TRANSLATION_SORTS) {
          await same({ ...ALL, view }, `${sort}:asc`);
          await same({ ...ALL, view }, `${sort}:desc`);
        }
      });

      it('agree on every filter, alone and together', async () => {
        for (const area of ['header', 'emails', 'page', 'serviceAreas', 'nowhere']) {
          await same({ ...ALL, area }, 'area:asc');
        }
        for (const kind of KEY_KINDS) {
          await same({ ...ALL, kind }, 'area:asc');
          await same({ ...ALL, kind, claim: true, view: 'to-translate' }, 'uses:desc');
        }
        for (const status of TRANSLATION_LIST_STATUSES) await same({ ...ALL, status }, 'area:asc');
        await same({ ...ALL, claim: true }, 'area:asc');
        await same({ ...ALL, placeholders: true, area: 'checkout' }, 'english:asc');
        await same({ ...ALL, doubt: true }, 'area:asc');
        await same({ ...ALL, unedited: true }, 'area:asc');
        await same({ ...ALL, unedited: true, status: 'reviewed' }, 'uses:desc');
        await same({ ...ALL, doubt: true, view: 'to-translate' }, 'area:asc');
        await same({ ...ALL, unedited: true, view: 'human-review' }, 'area:asc');
        await same({ ...ALL, doubt: true, view: 'needs-approval', claim: true }, 'uses:desc');
      });

      it("agree on a translator's surfaces: no text outside them is listed or counted", async () => {
        for (const kinds of [SITE_KINDS, ['admin'], ['seller', 'admin'], []] as const) {
          for (const view of TRANSLATION_VIEWS) {
            await same({ ...ALL, view }, 'area:asc', [0, 100], kinds);
          }
          await same({ ...ALL, q: 'search', kind: 'admin' }, 'uses:desc', [0, 100], kinds);
        }
      });

      it('agree on a search: any letter case, and %, _ and \\ as typed', async () => {
        for (const q of [
          'search',
          'SEARCH',
          '100%',
          '%',
          '_',
          'e_c',
          'back\\slash',
          '\\',
          'поиск',
          'ПОИСК',
          'جستجو',
          'éclair',
          'title-1',
          'HEADER.t',
          '{amount}',
          'no such text',
        ]) {
          await same({ ...ALL, q }, 'area:asc');
          await same({ ...ALL, q, kind: 'site', view: 'needs-approval' }, 'updated:desc');
        }
        // A character PostgreSQL cannot be sent matches nothing instead of failing.
        const nul = await read(() =>
          store.listGroups(market, {
            language: 'fa',
            viewer: me,
            kinds: KEY_KINDS,
            selector: { ...ALL, q: 'a\u0000b', area: '\u0000' },
            sort: 'area',
            direction: 'asc',
            offset: 0,
            limit: 25,
          }),
        );
        expect([nul.counts.all, nul.groups]).toEqual([0, []]);
      });

      it('agree on pages, on a page past the end and on counts alone', async () => {
        for (const page of [
          [0, 7],
          [7, 7],
          [14, 7],
          [10_000, 25],
          [0, 0],
        ] as const) {
          await same(ALL, 'uses:desc', page);
          await same({ ...ALL, view: 'my-edits' }, 'english:desc', page);
        }
      });

      it('agree on rows by id, on the areas and on the coverage', async () => {
        const some = (
          await reference.listGroups(market, {
            language: 'fa',
            viewer: me,
            kinds: KEY_KINDS,
            selector: ALL,
            sort: 'uses',
            direction: 'desc',
            offset: 0,
            limit: 20,
          })
        ).groups.map((group) => group.id);
        for (const kinds of [KEY_KINDS, SITE_KINDS, ['seller'], []] as const) {
          const query = {
            language: 'fa',
            viewer: me,
            kinds,
            ids: [...some, 'no.such-key', 'x'.repeat(5000), '\u0000'],
          };
          expect(await read(() => store.groupsByIds(market, query))).toEqual(
            plain(await reference.groupsByIds(market, query)),
          );
          expect(await read(() => store.areas(market, 'fa', kinds))).toEqual(
            await reference.areas(market, 'fa', kinds),
          );
        }
        for (const kinds of [KEY_KINDS, SITE_KINDS, ['admin'], []] as const) {
          expect(await read(() => store.coverage(market, kinds))).toEqual(
            await reference.coverage(market, kinds),
          );
        }
      });

      it('agree on the list per key', async () => {
        const ALL_KEYS = {
          language: 'fa',
          viewer: me,
          kinds: KEY_KINDS as readonly KeyKind[],
          statuses: null,
          area: null,
          mine: false,
          search: null,
          sort: 'key',
          offset: 0,
          limit: 200,
        } as const;
        for (const query of [
          ALL_KEYS,
          { ...ALL_KEYS, sort: 'updated' as const },
          { ...ALL_KEYS, statuses: ['needs-approval' as const], sort: 'updated' as const },
          { ...ALL_KEYS, statuses: ['missing' as const, 'draft' as const], offset: 10, limit: 9 },
          { ...ALL_KEYS, area: 'emails', mine: true },
          { ...ALL_KEYS, area: '' },
          { ...ALL_KEYS, kinds: ['seller' as const] },
          { ...ALL_KEYS, kinds: SITE_KINDS, statuses: ['reviewed' as const] },
          { ...ALL_KEYS, kinds: [] },
          { ...ALL_KEYS, search: 'SEARCH' },
          { ...ALL_KEYS, search: '100%' },
          { ...ALL_KEYS, statuses: ['needs-approval' as const], aiDrafts: true },
          { ...ALL_KEYS, offset: Number.MAX_SAFE_INTEGER },
        ]) {
          expect({ query, ...(await read(() => store.listRows(market, query))) }).toEqual({
            query,
            ...(await reference.listRows(market, query)),
          });
        }
      });

      it('agree on what a panel gate counts and on what a panel reads', async () => {
        for (const kind of KEY_KINDS) {
          const names = await read(() => store.activeKeyNames(market, kind));
          expect(names).toEqual(await reference.activeKeyNames(market, kind));
          for (const keys of [names, names.slice(0, 3), []]) {
            expect(await read(() => store.approvedCounts(market, keys))).toEqual(
              await reference.approvedCounts(market, keys),
            );
          }
        }
        for (const kind of ['admin', 'seller'] as const) {
          for (const prefixes of [
            null,
            [],
            [`${kind}-panel.h`],
            ['header.', `${kind}-panel.serviceAreas.T`],
            // A pattern character is a character.
            [`${kind}-panel.%`, `${kind}_panel.`],
          ]) {
            const texts = await read(() => store.panelTexts(market, 'fa', kind, prefixes));
            expect(new Map([...texts].sort())).toEqual(
              new Map([...(await reference.panelTexts(market, 'fa', kind, prefixes))].sort()),
            );
            for (const key of texts.keys()) expect(panelOfKey(key)).toBe(kind);
          }
        }
        expect(
          (await read(() => store.panelTexts(market, 'fa', 'admin', null))).size,
        ).toBeGreaterThan(5);
      });

      it('moves the version of the changed surface alone', async () => {
        const versions = () =>
          read(async () => {
            const all: number[] = [];
            for (const surface of LANGUAGE_SURFACES) {
              all.push(await store.settleVersion(market, 'ko', surface, clock.now(), 1000));
            }
            return all;
          });
        const note = (surface: LanguageSurface) =>
          db.unitOfWork.run<null, never>(market, async () => {
            await store.noteChange(market, 'ko', surface, clock.now(), 1000);
            return { ok: true, value: null };
          });
        await note('seller-panel');
        expect(await versions()).toEqual([0, 1, 0]);
        await note('site');
        clock.advance(Temporal.Duration.from({ seconds: 5 }));
        await note('seller-panel');
        expect(await versions()).toEqual([1, 2, 0]);
      });

      it('never answers a key of the other Market', async () => {
        const elsewhere = marketOf(code === 'AU' ? 'ZZ' : 'AU');
        const result = await db.unitOfWork.run(
          elsewhere,
          async () => ({
            ok: true as const,
            value: await store.listRows(elsewhere, {
              language: 'fa',
              viewer: me,
              kinds: KEY_KINDS,
              statuses: null,
              area: null,
              mine: false,
              search: 'title-',
              sort: 'key',
              offset: 0,
              limit: 200,
            }),
          }),
          { readOnly: true },
        );
        expect(result.ok && result.value.total).toBe(0);
      });
    });

    describe('the key sync in batches', () => {
      const BASE = 9_100_000_000;
      const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
      const COUNT = SYNC_BATCH_KEYS * 2 + 30;
      const manifestOf = (release: number, text: (index: number) => string | null): Manifest =>
        buildManifest({
          site: {
            bulk: Object.fromEntries(
              Array.from({ length: COUNT }, (_, index) => [
                `k${String(index).padStart(5, '0')}`,
                text(index),
              ]).filter(([, english]) => english !== null),
            ) as Record<string, unknown>,
          },
          identityMail: {},
          notifications: new Map(),
          panels: { admin: {}, seller: {} },
          release,
        });
      let manifest: Manifest;
      const depsWith = (translations: PrismaTranslationRepository): TranslationsDependencies =>
        ({
          unitOfWork: db.unitOfWork,
          translations,
          manifest: { current: () => manifest },
          defaults: new ConfigMarketDefaultLanguage(markets),
          audit: { record: () => Promise.resolve() },
          clock,
          ids,
        }) as unknown as TranslationsDependencies;
      const sync = (translations: PrismaTranslationRepository = store) =>
        new SyncTranslationKeys(gate, depsWith(translations)).execute(
          testCallContext(market, 'system'),
          {},
        );
      const keyCounts = async () =>
        (
          await owner.query<{ total: number; no_facts: number; old: number }>(
            `SELECT count(*)::int AS total,
                    count(*) FILTER (WHERE area IS NULL OR claim_word IS NULL)::int AS no_facts,
                    count(*) FILTER (WHERE last_release < $2)::int AS old
               FROM languages.translation_keys WHERE market_id = $1`,
            [market.marketId, manifest.release],
          )
        ).rows[0];
      const release = async () =>
        (
          await owner.query(
            `SELECT release, manifest_hash, syncing_release FROM languages.translation_release
              WHERE market_id = $1`,
            [market.marketId],
          )
        ).rows[0] as unknown;
      /** A store that fails at the start of the `n`th batch, as a worker that stops there. */
      const stoppingAt = (n: number): PrismaTranslationRepository => {
        let batches = 0;
        return new Proxy(store, {
          get(target, name) {
            if (name === 'catalogueKeys' && (batches += 1) === n) {
              return () => Promise.reject(new Error('worker stopped'));
            }
            const value = Reflect.get(target, name) as unknown;
            return typeof value === 'function'
              ? (value as (...args: unknown[]) => unknown).bind(target)
              : value;
          },
        });
      };

      beforeAll(wipe);

      it('finishes a sync that stopped half way, and does nothing twice', async () => {
        manifest = manifestOf(BASE + 1, (index) => `Text ${index}`);
        await expect(sync(stoppingAt(2))).rejects.toThrow('worker stopped');
        expect(await keyCounts()).toMatchObject({ total: SYNC_BATCH_KEYS });
        // Not recorded: the next run knows there is work left.
        expect(await release()).toMatchObject({ release: '0', syncing_release: String(BASE + 1) });
        expect(await read(() => store.recordedRelease(market))).toBeNull();

        expect(await sync()).toMatchObject({
          ok: true,
          value: { outcome: 'synced', inserted: COUNT - SYNC_BATCH_KEYS, changed: 0 },
        });
        expect(await keyCounts()).toEqual({ total: COUNT, no_facts: 0, old: 0 });
        expect(await release()).toEqual({
          release: String(BASE + 1),
          manifest_hash: manifest.hash,
          syncing_release: null,
        });
        expect(await sync()).toMatchObject({ ok: true, value: { outcome: 'up-to-date' } });
      });

      it('moves texts of several languages in one go, but not one that fits the new English', async () => {
        const add = (language: string, index: number, english: string, status: string) =>
          owner.query(
            `INSERT INTO languages.translations
               (id, market_id, tenant_id, language, key, text, status, english_fingerprint,
                sensitive, version, author_account_id, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, 'x', $6, $7, false, 1, $8, $9, $9)`,
            [
              ids.next(),
              market.marketId,
              market.tenantId,
              language,
              `bulk.k${String(index).padStart(5, '0')}`,
              status,
              fingerprintOf(english),
              me,
              T0.toString(),
            ],
          );
        await add('fa', 1, 'Text 1', 'reviewed');
        await add('ar', 1, 'Text 1', 'draft');
        await add('ar', 2, 'New text 2', 'reviewed');
        await add('fa', 700, 'Text 700', 'reviewed');
        manifest = manifestOf(BASE + 2, (index) => (index === 700 ? null : `New text ${index}`));
        expect(await sync()).toMatchObject({
          ok: true,
          value: { outcome: 'synced', inserted: 0, changed: COUNT - 1, obsolete: 1 },
        });
        const rows = await owner.query(
          `SELECT language, key, status, version FROM languages.translations
            WHERE market_id = $1 ORDER BY key, language`,
          [market.marketId],
        );
        expect(rows.rows).toEqual([
          { language: 'ar', key: 'bulk.k00001', status: 'changed', version: 2 },
          { language: 'fa', key: 'bulk.k00001', status: 'changed', version: 2 },
          { language: 'ar', key: 'bulk.k00002', status: 'reviewed', version: 1 },
          { language: 'fa', key: 'bulk.k00700', status: 'obsolete', version: 2 },
        ]);
      });

      const storeThatWaits = (
        name: string,
        before: () => Promise<unknown>,
      ): PrismaTranslationRepository => {
        let done = false;
        return new Proxy(store, {
          get(target, asked) {
            const value = Reflect.get(target, asked) as (...args: unknown[]) => unknown;
            if (asked === name && !done) {
              return async (...args: unknown[]) => {
                done = true;
                await before();
                return value.apply(target, args);
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
      };

      it('moves a text that was saved while the run was under way', async () => {
        manifest = manifestOf(BASE + 3, (index) => `Third text ${index}`);
        const during = storeThatWaits('applySync', async () => {
          clock.advance(Temporal.Duration.from({ seconds: 5 }));
          await owner.query(
            `INSERT INTO languages.translations
               (id, market_id, tenant_id, language, key, text, status, english_fingerprint,
                sensitive, version, author_account_id, created_at, updated_at)
             VALUES ($1, $2, $3, 'de', 'bulk.k00003', 'x', 'reviewed', $4, false, 1, $5, $6, $6)`,
            [
              ids.next(),
              market.marketId,
              market.tenantId,
              fingerprintOf('New text 3'),
              me,
              clock.now().toString(),
            ],
          );
        });
        expect(await sync(during)).toMatchObject({ ok: true, value: { outcome: 'synced' } });
        const row = await owner.query(
          `SELECT status FROM languages.translations WHERE market_id = $1 AND language = 'de'`,
          [market.marketId],
        );
        expect(row.rows).toEqual([{ status: 'changed' }]);
      });

      it('holds a key only while its English is the one that was read', async () => {
        const hold = (english: string) =>
          db.unitOfWork.run<boolean, never>(market, async () => ({
            ok: true,
            value: await store.holdKey(market, 'bulk.k00003', fingerprintOf(english)),
          }));
        expect(await hold('Third text 3')).toEqual({ ok: true, value: true });
        expect(await hold('New text 3')).toEqual({ ok: true, value: false });
        // A sync that changes the key waits for the save that holds it.
        const order: string[] = [];
        let started = (): void => undefined;
        const holding = new Promise<void>((resolve) => (started = resolve));
        const save = db.unitOfWork.run<null, never>(market, async () => {
          await store.holdKey(market, 'bulk.k00003', fingerprintOf('Third text 3'));
          started();
          await new Promise((resolve) => setTimeout(resolve, 300));
          order.push('saved');
          return { ok: true, value: null };
        });
        await holding;
        await owner.query(
          `UPDATE languages.translation_keys SET english = english
            WHERE market_id = $1 AND key = 'bulk.k00003'`,
          [market.marketId],
        );
        order.push('moved');
        await save;
        expect(order).toEqual(['saved', 'moved']);
      });

      it('lets an older release write nothing once a newer one has started', async () => {
        const newer = manifestOf(BASE + 5, (index) => `Newest text ${index}`);
        const older = manifestOf(BASE + 4, (index) => `Older text ${index}`);
        // The older worker is between two batches when the newer one starts and stops.
        let interrupted = false;
        const slow = new Proxy(store, {
          get(target, name) {
            const value = Reflect.get(target, name) as (...args: unknown[]) => unknown;
            if (name === 'syncState' && !interrupted) {
              return async (...args: unknown[]) => {
                const state = (await value.apply(target, args)) as { syncing: number | null };
                if (state.syncing === BASE + 4 && !interrupted) {
                  interrupted = true;
                  await owner.query(
                    `UPDATE languages.translation_release SET syncing_release = $2
                      WHERE market_id = $1`,
                    [market.marketId, BASE + 5],
                  );
                  return value.apply(target, args);
                }
                return state;
              };
            }
            return typeof value === 'function' ? value.bind(target) : value;
          },
        });
        manifest = older;
        expect(await sync(slow)).toMatchObject({ ok: true, value: { outcome: 'up-to-date' } });
        expect(interrupted).toBe(true);
        const olderTexts = await owner.query(
          `SELECT count(*)::int AS n FROM languages.translation_keys
            WHERE market_id = $1 AND english LIKE 'Older%'`,
          [market.marketId],
        );
        expect(olderTexts.rows).toEqual([{ n: 0 }]);
        expect(await sync()).toMatchObject({ ok: true, value: { outcome: 'up-to-date' } });
        manifest = newer;
        expect(await sync()).toMatchObject({ ok: true, value: { outcome: 'synced' } });
        expect(await keyCounts()).toEqual({ total: COUNT, no_facts: 0, old: 0 });
      });

      it('leaves one whole catalogue when two workers of a release run at once', async () => {
        manifest = manifestOf(BASE + 6, (index) => `Shared text ${index}`);
        const results = await Promise.all([sync(), sync()]);
        expect(results.map((r) => (r.ok ? r.value.outcome : r.error.code)).sort()).toEqual([
          'synced',
          'up-to-date',
        ]);
        const texts = await owner.query(
          `SELECT count(*)::int AS n FROM languages.translation_keys
            WHERE market_id = $1 AND english LIKE 'Shared text %' AND state = 'active'`,
          [market.marketId],
        );
        expect(texts.rows).toEqual([{ n: COUNT }]);
      });

      it('fills the facts a worker of the release before left out, and changes no key', async () => {
        await owner.query(
          `UPDATE languages.translation_keys SET area = NULL, claim_word = NULL
            WHERE market_id = $1 AND key LIKE '%7'`,
          [market.marketId],
        );
        const stamp = async () =>
          (
            await owner.query(
              `SELECT max(updated_at) AS at FROM languages.translation_keys WHERE market_id = $1`,
              [market.marketId],
            )
          ).rows as unknown;
        const before = await stamp();
        clock.advance(Temporal.Duration.from({ hours: 1 }));
        expect(await keyCounts()).not.toMatchObject({ no_facts: 0 });
        expect(await sync()).toMatchObject({ ok: true, value: { outcome: 'up-to-date' } });
        expect(await keyCounts()).toEqual({ total: COUNT, no_facts: 0, old: 0 });
        expect(await stamp()).toEqual(before);
      });
    });
  });
}
