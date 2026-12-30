import { loadBadgeArtworkKeys } from '../../src/modules/certification/infrastructure/badge-artwork-keys';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, PendingEvent } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import { CertificationTypes } from '../../src/modules/certification/application/use-cases/certification-types.use-case';
import { MatchClaimTerms } from '../../src/modules/certification/application/use-cases/match-claim-terms.use-case';
import {
  SEED_AUTHOR_ACCOUNT_ID,
  SeedCertificationTypes,
} from '../../src/modules/certification/application/use-cases/seed-certification-types.use-case';
import { AddTypeLanguageSystem } from '../../src/modules/certification/application/use-cases/add-type-language-system.use-case';
import { ClaimTermLocales } from '../../src/modules/certification/application/use-cases/claim-term-locales.use-case';
import { PrismaCertificationRegistryRepository } from '../../src/modules/certification/infrastructure/prisma-certification-registry.repository';
import {
  SeedCertificationIssuers,
  seededIssuerId,
} from '../../src/modules/certification/application/use-cases/seed-certification-issuers.use-case';
import { CERTIFICATION_AUDIT_ACTIONS } from '../../src/modules/certification/domain/audit';
import { PrismaIssuerSeedRepository } from '../../src/modules/certification/infrastructure/prisma-issuer-seed.repository';
import { CheckedInIssuerSeed } from '../../src/modules/certification/infrastructure/seed/checked-in-issuer-seed';
import { PrismaCertificationTypeRepository } from '../../src/modules/certification/infrastructure/prisma-certification-type.repository';
import { PrismaPublishedTypesReader } from '../../src/modules/certification/infrastructure/prisma-published-types.reader';
import { UnitPublishedTypesReader } from '../../src/modules/certification/infrastructure/unit-published-types.reader';
import { CheckedInTypeSeed } from '../../src/modules/certification/infrastructure/seed/checked-in-type-seed';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { createAuditWriter } from '../../src/platform/persistence/audit/prisma-audit-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import { certSeedTestDatabaseUrl } from './test-database';

// The type seed (certification design 5.2) on PostgreSQL for both Market fixtures: the real
// repository inside the real unit of work, run twice, never rewriting a type an admin changed,
// then read back through the real published-types reader and the two facade queries.

const T0 = '2026-10-14T00:00:00Z';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const seed = new CheckedInTypeSeed();

describe.each(TEST_MARKETS)('certification type seed in market %s (database)', (code) => {
  const market = marketOf(code);
  const expected = seed.types(market);
  let persistence: Persistence;
  let sql: Client;
  let useCase: SeedCertificationTypes;
  let matchClaimTerms: MatchClaimTerms;
  let certificationTypes: CertificationTypes;
  const system = () => testCallContext(market, 'system', `db-cert-seed-${code}-0001`);
  const anonymous = () => testCallContext(market, 'anonymous', `db-cert-read-${code}-0001`);

  beforeAll(async () => {
    persistence = createPersistence({
      pause: () => Promise.resolve(),
      databaseUrl: certSeedTestDatabaseUrl(),
    });
    sql = new Client({ connectionString: certSeedTestDatabaseUrl() });
    await sql.connect();
    const gate = createUseCaseGate(markets, null);
    useCase = new SeedCertificationTypes(gate, {
      unitOfWork: persistence.unitOfWork,
      types: new PrismaCertificationTypeRepository(persistence.service),
      seed,
      supportedLocales: (m) => markets.get(m.marketId).supportedLocales,
      badgeArtworkKeys: loadBadgeArtworkKeys(),
      clock: new FixedClock(Temporal.Instant.from(T0)),
      ids: {
        next: <T extends string>() =>
          uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))) as Id<T>,
      },
    });
    const reader = new UnitPublishedTypesReader(
      persistence.unitOfWork,
      new PrismaPublishedTypesReader(persistence.service),
    );
    matchClaimTerms = new MatchClaimTerms(gate, reader);
    certificationTypes = new CertificationTypes(gate, reader);
  });
  afterAll(async () => {
    await sql.end();
    await persistence.close();
  });

  const typeRows = async () =>
    (
      await sql.query(
        `SELECT id, code, status, published_revision_id, version
           FROM certification.certification_types WHERE market_id = $1 ORDER BY code`,
        [market.marketId],
      )
    ).rows as { id: string; code: string; status: string; published_revision_id: string | null }[];

  it('creates every type with a published revision, once, and nothing on a rerun', async () => {
    await expect(useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: expected.length },
    });
    await expect(useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: 0 },
    });
    const rows = await typeRows();
    expect(rows.map((r) => r.code)).toEqual(expected.map((t) => t.code).sort());
    expect(rows.every((r) => r.published_revision_id !== null)).toBe(true);
    const revisions = await sql.query(
      `SELECT count(*)::int AS n, bool_and(author_account_id = $2) AS seeded
         FROM certification.certification_type_revisions WHERE market_id = $1`,
      [market.marketId, SEED_AUTHOR_ACCOUNT_ID],
    );
    expect(revisions.rows[0]).toEqual({ n: expected.length, seeded: true });
  });

  it('never overwrites a type an admin changed', async () => {
    const [row] = await typeRows();
    // An admin saves revision 2 and moves the pointer (what the editor will do).
    const revisionId = uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10)));
    const first = (
      await sql.query(`SELECT * FROM certification.certification_type_revisions WHERE id = $1`, [
        row!.published_revision_id,
      ])
    ).rows[0] as Record<string, unknown>;
    await sql.query('BEGIN');
    await sql.query(
      `INSERT INTO certification.certification_type_revisions
         (id, market_id, tenant_id, type_id, revision_no, verification_mode, requires_issuer_registry,
          requires_document, requires_expiry, default_basis, auto_approve_self_declaration,
          badge_icon_key, author_account_id, created_at)
       VALUES ($1,$2,$3,$4,2,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
      [
        revisionId,
        market.marketId,
        market.tenantId,
        row!.id,
        first.verification_mode,
        first.requires_issuer_registry,
        first.requires_document,
        first.requires_expiry,
        first.default_basis,
        first.auto_approve_self_declaration,
        first.badge_icon_key,
        uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))),
        T0,
      ],
    );
    const texts = (
      await sql.query(
        `SELECT locale, name, customer_description FROM certification.type_revision_texts WHERE type_revision_id = $1`,
        [row!.published_revision_id],
      )
    ).rows as { locale: string; name: string; customer_description: string }[];
    for (const t of texts) {
      await sql.query(
        `INSERT INTO certification.type_revision_texts (market_id, tenant_id, type_revision_id, locale, name, customer_description)
         VALUES ($1,$2,$3,$4,$5,$6)`,
        [
          market.marketId,
          market.tenantId,
          revisionId,
          t.locale,
          `${t.name} (edited)`,
          t.customer_description,
        ],
      );
      // The admin keeps the seeded terms and adds one.
      await sql.query(
        `INSERT INTO certification.claim_terms (market_id, tenant_id, type_revision_id, locale, phrase)
         SELECT market_id, tenant_id, $1, locale, phrase FROM certification.claim_terms
          WHERE type_revision_id = $2 AND locale = $3`,
        [revisionId, row!.published_revision_id, t.locale],
      );
      await sql.query(
        `INSERT INTO certification.claim_terms (market_id, tenant_id, type_revision_id, locale, phrase)
         VALUES ($1,$2,$3,$4,$5)`,
        [market.marketId, market.tenantId, revisionId, t.locale, 'adminterm'],
      );
    }
    await sql.query(
      `UPDATE certification.certification_types SET published_revision_id = $1 WHERE id = $2`,
      [revisionId, row!.id],
    );
    await sql.query('COMMIT');

    await expect(useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: 0 },
    });
    const after = (await typeRows()).find((r) => r.id === row!.id);
    expect(after!.published_revision_id).toBe(revisionId);
    const count = await sql.query(
      `SELECT count(*)::int AS n FROM certification.certification_type_revisions WHERE type_id = $1`,
      [row!.id],
    );
    expect((count.rows[0] as { n: number }).n).toBe(2);
  });

  it('answers certificationTypes with every seeded type, active and inactive', async () => {
    const result = await certificationTypes.execute(anonymous(), { filter: {} });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((t) => t.code)).toEqual(expected.map((t) => t.code).sort());
    for (const type of expected) {
      expect(result.value.find((t) => t.code === type.code)!.status).toBe(type.status);
    }
  });

  it('answers matchClaimTerms from the seeded vocabulary, inactive types included', async () => {
    const probes =
      code === 'AU'
        ? [
            ['h-a-l-a-l', 'halal'],
            ['ha1al', 'halal'],
            ['حلال', 'halal'],
            ['K.O.S.H.E.R', 'kosher'],
            ['vegan', 'vegan'],
            ['Certified Organic', 'organic'],
          ]
        : [
            ['q-o-r-v-a-n-e', 'qorvane'],
            ['zedpure', 'zedpure'],
          ];
    const result = await matchClaimTerms.execute(anonymous(), {
      texts: probes.map(([text]) => ({
        locale: markets.get(market.marketId).defaultLocale,
        text: text!,
      })),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    probes.forEach(([, type], index) => {
      expect(result.value[index]!.map((m) => m.typeCode)).toContain(type);
    });
  });

  describe('starting issuers', () => {
    const lists = new CheckedInIssuerSeed().lists(market);
    const [list] = lists;
    const total = lists.flatMap((l) => l.issuers).length;
    let issuers: SeedCertificationIssuers;

    beforeAll(() => {
      // The real audit writer: it refuses an action whose declaration leaves out the system actor.
      const auditActions = new AuditActionCatalogue();
      auditActions.register('certification', CERTIFICATION_AUDIT_ACTIONS);
      auditActions.onApplicationBootstrap();
      const clock = new FixedClock(Temporal.Instant.from(T0));
      issuers = new SeedCertificationIssuers(createUseCaseGate(markets, null), {
        unitOfWork: persistence.unitOfWork,
        issuers: new PrismaIssuerSeedRepository(persistence.service),
        seed: new CheckedInIssuerSeed(),
        audit: createAuditWriter('certification', {
          catalogue: auditActions,
          ids: {
            next: <T extends string>() =>
              uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))) as Id<T>,
          },
          clock,
          permissionKeys: NO_PERMISSION_KEYS,
        }),
        clock,
      });
    });

    const rows = async () =>
      (
        await sql.query(
          `SELECT i.id, i.display_name, i.state, i.state_changed_by_kind AS kind, i.version,
                  i.expert_reference_ciphertext AS expert
             FROM certification.issuers i WHERE i.market_id = $1 ORDER BY i.id`,
          [market.marketId],
        )
      ).rows as {
        id: string;
        display_name: string;
        state: string;
        kind: string;
        version: number;
        expert: string | null;
      }[];
    const created = (n: number) => ({ ok: true, value: { created: n, skippedTypeCodes: [] } });

    it('leaves alone an issuer an admin added under a listed name', async () => {
      const [first] = list!.issuers;
      const own = uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10)));
      await sql.query(
        `INSERT INTO certification.issuers
           (id, market_id, tenant_id, type_id, display_name, display_name_key, state,
            state_changed_at, state_changed_by_kind, state_changed_by_account_id, version, created_at)
         SELECT $1::uuid, market_id, tenant_id, id, $3, $4, 'proposed', $5::timestamptz, 'admin',
                $6::uuid, 1, $5::timestamptz
           FROM certification.certification_types WHERE market_id = $2 AND code = $7`,
        [
          own,
          market.marketId,
          first!.displayName,
          first!.displayName.toLowerCase(),
          T0,
          uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))),
          list!.typeCode,
        ],
      );
      // Two runs at the same moment add each missing issuer once.
      const [a, b] = await Promise.all([
        issuers.execute(system(), {}),
        issuers.execute(system(), {}),
      ]);
      expect(a.ok && b.ok && a.value.created + b.value.created).toBe(total - 1);
      const stored = await rows();
      expect(stored).toHaveLength(total);
      expect(stored.filter((r) => r.display_name === first!.displayName)).toEqual([
        expect.objectContaining({ id: own, kind: 'admin' }),
      ]);
    });

    it('writes them proposed, without an expert reference, each with one audit row', async () => {
      const seeded = (await rows()).filter((r) => r.kind === 'seed');
      expect(seeded).toHaveLength(total - 1);
      expect(seeded.every((r) => r.state === 'proposed' && r.expert === null)).toBe(true);
      const audited = await sql.query(
        `SELECT target_id::text AS id FROM platform.audit_log
          WHERE market_id = $1 AND action = 'certification.issuer.seeded' ORDER BY 1`,
        [market.marketId],
      );
      expect((audited.rows as { id: string }[]).map((r) => r.id)).toEqual(
        seeded.map((r) => r.id).sort(),
      );
    });

    it('never undoes a rename or a change of state', async () => {
      const second = seededIssuerId(market.marketId, list!.typeCode, list!.issuers[1]!.key);
      const changed = await sql.query(
        `UPDATE certification.issuers
            SET display_name = 'Renamed', display_name_key = 'renamed', state = 'derecognised',
                expert_reference_ciphertext = $2, version = 3 WHERE id = $1`,
        [second, `v1.${'A'.repeat(60)}`],
      );
      expect(changed.rowCount).toBe(1);
      const before = await rows();
      await expect(issuers.execute(system(), {})).resolves.toEqual(created(0));
      await expect(rows()).resolves.toEqual(before);
    });
  });

  it('is refused for every caller but the system', async () => {
    const result = await useCase.execute(anonymous(), {});
    expect(result.ok).toBe(false);
  });

  it('writes the words of a language on every type, and a text in it can then be checked', async () => {
    const gate = createUseCaseGate(markets, null);
    const catalogue = new AuditActionCatalogue();
    catalogue.register('certification', CERTIFICATION_AUDIT_ACTIONS);
    catalogue.onApplicationBootstrap();
    const clock = new FixedClock(Temporal.Instant.from(T0));
    const ids = {
      next: <T extends string>() =>
        uuidV7(Date.now(), crypto.getRandomValues(new Uint8Array(10))) as Id<T>,
    };
    const events: PendingEvent[] = [];
    const add = new AddTypeLanguageSystem(gate, {
      unitOfWork: persistence.unitOfWork,
      registry: new PrismaCertificationRegistryRepository(persistence.service),
      audit: createAuditWriter('certification', {
        catalogue,
        ids,
        clock,
        permissionKeys: NO_PERMISSION_KEYS,
      }),
      outbox: { append: (_context, added) => Promise.resolve(void events.push(...added)) },
      clock,
      ids,
      supportedLocales: (m) => markets.get(m.marketId).supportedLocales,
      writableLocales: () => ['hi'],
      badgeArtworkKeys: loadBadgeArtworkKeys(),
      words: {
        words: () =>
          new Map(
            expected.map((type) => [
              type.code,
              { name: 'نام', customerDescription: 'شرح', claimTerms: [`گواهی ${type.code}`] },
            ]),
          ),
      },
    });
    const locales = new ClaimTermLocales(
      gate,
      new UnitPublishedTypesReader(
        persistence.unitOfWork,
        new PrismaPublishedTypesReader(persistence.service),
      ),
    );
    const covered = async () => {
      const answer = await locales.execute(anonymous(), {});
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value.includes('hi');
    };
    const codes = expected.map((type) => type.code).sort();

    expect(await covered()).toBe(false);
    expect(await add.execute(system(), { language: 'hi' })).toMatchObject({
      ok: true,
      value: { added: codes },
    });
    expect(await covered()).toBe(true);
    expect(events).toHaveLength(codes.length);
    const audited = await sql.query(
      `SELECT count(*)::int AS n FROM platform.audit_log
        WHERE market_id = $1 AND action = 'certification.type.language-added'`,
      [market.marketId],
    );
    expect(audited.rows[0]).toEqual({ n: codes.length });
    expect(await add.execute(system(), { language: 'hi' })).toMatchObject({
      ok: true,
      value: { added: [], unchanged: codes },
    });
  });
});
