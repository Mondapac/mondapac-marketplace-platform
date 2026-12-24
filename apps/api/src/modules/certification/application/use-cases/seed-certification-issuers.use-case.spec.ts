import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { RecordingAudit } from '../../../../../test/support/certification-review-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CheckedInIssuerSeed } from '../../infrastructure/seed/checked-in-issuer-seed';
import { seedCertificationTypesJob } from '../../presentation/jobs/seed-certification-types.job';
import type { IssuerSeedRepository, NewSeededIssuer } from '../ports/issuer-seed';
import { SeedCertificationIssuers, seededIssuerId } from './seed-certification-issuers.use-case';
import type { SeedCertificationTypes } from './seed-certification-types.use-case';

// The starting list of issuers in memory for both Market fixtures: system only, skips a type that
// is not live, writes and audits only what is missing. The SQL, with the rules on a renamed or a
// deactivated issuer, is test/db/certification-seed.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const seed = new CheckedInIssuerSeed();
const TYPE_ID = '01990000-0000-7000-8000-000000000001' as Id<'CertificationType'>;

class MemoryIssuers implements IssuerSeedRepository {
  readonly live = new Set<string>();
  readonly rows = new Map<string, NewSeededIssuer>();
  liveTypeId(_m: MarketContext, code: string) {
    return Promise.resolve(this.live.has(code) ? TYPE_ID : null);
  }
  addMissing(
    _m: MarketContext,
    _t: Id<'CertificationType'>,
    issuers: readonly NewSeededIssuer[],
  ): Promise<readonly Id<'Issuer'>[]> {
    const added = issuers.filter((issuer) => !this.rows.has(issuer.id));
    for (const issuer of added) this.rows.set(issuer.id, issuer);
    return Promise.resolve(added.map((issuer) => issuer.id));
  }
}

describe.each(TEST_MARKETS)('SeedCertificationIssuers in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const lists = seed.lists(market);
  const system = () => testCallContext(market, 'system', 'seed-certification-issuers-01');

  function build() {
    const repository = new MemoryIssuers();
    for (const list of lists) repository.live.add(list.typeCode);
    const audit = new RecordingAudit();
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    } as unknown as UnitOfWork;
    const useCase = new SeedCertificationIssuers(createUseCaseGate(markets, null), {
      unitOfWork,
      issuers: repository,
      seed,
      audit,
      clock: new FixedClock(Temporal.Instant.from('2026-12-24T00:00:00Z')),
    });
    return { useCase, repository, audit };
  }

  it('adds and audits every issuer once, and nothing on a rerun', async () => {
    const s = build();
    const count = lists.flatMap((list) => list.issuers).length;
    expect(count).toBeGreaterThan(0);
    await expect(s.useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: count, skippedTypeCodes: [] },
    });
    expect(s.audit.entries.map((entry) => entry.action)).toEqual(
      Array.from({ length: count }, () => 'certification.issuer.seeded'),
    );
    await expect(s.useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: 0, skippedTypeCodes: [] },
    });
    expect(s.audit.entries).toHaveLength(count);
  });

  it('skips a type that is not live and says which', async () => {
    const s = build();
    s.repository.live.clear();
    await expect(s.useCase.execute(system(), {})).resolves.toEqual({
      ok: true,
      value: { created: 0, skippedTypeCodes: lists.map((list) => list.typeCode) },
    });
    expect(s.repository.rows.size).toBe(0);
  });

  it('refuses every caller but the system', async () => {
    const s = build();
    const anonymous = testCallContext(market, 'anonymous', 'seed-certification-issuers-02');
    expect((await s.useCase.execute(anonymous, {})).ok).toBe(false);
    expect(s.repository.rows.size).toBe(0);
  });

  it('runs in the seed job even when the types are refused, which still fails the run', async () => {
    const s = build();
    const types = {
      execute: () =>
        Promise.resolve({ ok: false, error: { code: 'type.seed-code-not-live', typeCodes: [] } }),
    } as unknown as SeedCertificationTypes;
    const job = seedCertificationTypesJob(types, s.useCase);
    await expect(job.run(system() as never)).rejects.toThrow('type.seed-code-not-live');
    expect(s.repository.rows.size).toBeGreaterThan(0);
  });
});

describe('seededIssuerId', () => {
  it('is a version 7 id that depends on Market, type and key only', () => {
    // Pinned: another value would add every issuer of an existing database a second time.
    expect(seededIssuerId('AU', 'halal', 'perth-mosque')).toBe(
      '01a2a558-f400-7a9c-90c9-d4f2907a1cf7',
    );
    expect(parseId(seededIssuerId('AU', 'halal', 'perth-mosque')).ok).toBe(true);
    const ids = [
      seededIssuerId('AU', 'halal', 'a'),
      seededIssuerId('ZZ', 'halal', 'a'),
      seededIssuerId('AU', 'organic', 'a'),
      seededIssuerId('AU', 'halal', 'b'),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});
