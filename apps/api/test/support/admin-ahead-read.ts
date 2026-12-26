import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { AccessDeclaration, UseCaseGate } from '../../src/platform/authz';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../src/platform/market-context/tenant';
import type { UnitOfWork } from '../../src/platform/unit-of-work/unit-of-work';
import type { ComingUpQuery } from '../../src/platform/work-queue/coming-up';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from './test-config';

// What every owner read behind `GET dashboard/admin/ahead` must hold (dashboard plan PR 3): its one
// key, platform admins acting as themselves only, the caller's Market and the query passed on in a
// read-only unit, and `access.unavailable`, never an empty answer, when it cannot be read.

export const aheadMarkets = new MarketRegistry(
  loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
);
export const aheadId = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
export const AHEAD_NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
export const aheadQuery = (
  signal: ComingUpQuery['signal'] = new AbortController().signal,
): ComingUpQuery => ({
  now: AHEAD_NOW,
  until: AHEAD_NOW.add({ hours: 150 }),
  limit: 7,
  signal,
});
export const readOnlyUnit = {
  run: (_market: MarketContext, work: () => Promise<unknown>, options?: { readOnly?: boolean }) => {
    if (options?.readOnly !== true) throw new Error('expected a read-only unit');
    return work();
  },
} as unknown as UnitOfWork;

export const aheadGate = (declarations: AccessDeclaration[] = []): UseCaseGate =>
  createUseCaseGate(aheadMarkets, {
    check: (_context, declaration) => {
      declarations.push(declaration);
      return Promise.resolve({ allowed: true as const });
    },
  });

export function aheadContext(
  code: (typeof TEST_MARKETS)[number],
  population: 'admin' | 'seller' = 'admin',
): CallContext {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population,
      accountId: aheadId(0xa1),
      sessionId: aheadId(0xa2),
      sellerId: population === 'seller' ? aheadId(0xa3) : null,
    }),
  );
}

/** The rules above for one use case; `read` stands for its reader's first call. */
export function describeAheadAccess(
  key: string,
  make: (
    gate: UseCaseGate,
    read: (market: MarketContext) => Promise<never>,
  ) => { execute(context: CallContext, query: ComingUpQuery): Promise<Result<unknown, unknown>> },
): void {
  describe.each(TEST_MARKETS)(`the access of the read behind ${key} in market %s`, (code) => {
    let declarations: AccessDeclaration[];
    let reads: MarketContext[];
    const useCase = () =>
      make(aheadGate(declarations), (market) => {
        reads.push(market);
        return Promise.reject(new Error('down'));
      });

    beforeEach(() => {
      declarations = [];
      reads = [];
    });

    it('declares the one key and is unavailable when the store fails', async () => {
      const context = aheadContext(code);
      expect(await useCase().execute(context, aheadQuery())).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(declarations.map((d) => d.rule)).toEqual([{ kind: 'permissions', allOf: [key] }]);
      expect(reads[0]).toEqual(context.market);
    });

    it('refuses a seller and an admin acting as one, and stops when asked, before a read', async () => {
      const own = aheadContext(code);
      const actingAs = Object.assign(
        Object.create(Object.getPrototypeOf(own) as object) as object,
        own,
        { actor: { ...own.actor, actingAs: { sellerId: aheadId(0xa4) } } },
      ) as CallContext;
      for (const caller of [aheadContext(code, 'seller'), actingAs]) {
        expect(await useCase().execute(caller, aheadQuery())).toEqual(
          err({ code: 'access.denied' }),
        );
      }
      const stopped = AbortSignal.abort();
      expect(await useCase().execute(own, aheadQuery(stopped))).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(reads).toEqual([]);
    });
  });
}
