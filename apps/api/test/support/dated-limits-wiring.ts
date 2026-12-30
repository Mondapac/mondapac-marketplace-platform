import type { FactoryProvider } from '@nestjs/common';
import { ok, parseId } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
  type FixedClock,
} from '@mondapac/shared-kernel/testing';
import type { LimitDependencies } from '../../src/platform/dated-limits';
import type { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { MemoryLimits } from './dated-limits-fake';
import { FakeUnitOfWork } from './pricing-fakes';

// The dated limits of a module as its own provider wires them: definitions, direction, crossing rule,
// step-up keys and audit rows are the real ones; only the table and the other modules are fakes.

const idOf = <T extends string>(end: string): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-0000000000${end}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
export const LIMIT_SESSION = idOf<'Session'>('09');
export const [SARA, OMAR] = [idOf<'Account'>('01'), idOf<'Account'>('02')];

export const limitAdmin = (code: string, accountId = SARA): CallContext => {
  const market = testMarketContext(code, 'default');
  return testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId,
      sessionId: LIMIT_SESSION,
      sellerId: null,
    }),
    'limit-rules-abcd',
  );
};

/** `codes` and `entries` collect the two-step codes spent and the audit rows. */
export function wiredLimits(
  providers: readonly FactoryProvider[],
  token: symbol,
  seen: {
    readonly markets: MarketRegistry;
    readonly clock: FixedClock;
    readonly codes: string[];
    readonly entries: AuditEntry[];
    /** The admins who count as a second one. */
    readonly settled?: readonly Id<'Account'>[];
  },
): LimitDependencies<string> {
  const { markets, clock, codes, entries, settled = [] } = seen;
  const provider = providers.find(({ provide }) => provide === token)!;
  const wired = provider.useFactory(
    markets,
    {},
    new FakeUnitOfWork(),
    clock,
    new SequenceIdGenerator(clock),
    {
      consume: (_context: CallContext, key: string, subject: string) => {
        codes.push(`${key} ${subject}`);
        return Promise.resolve(ok({ sessionId: LIMIT_SESSION, verifiedAt: clock.now() }));
      },
    },
    {
      record: (_context: CallContext, entry: AuditEntry) => {
        entries.push(entry);
        return Promise.resolve();
      },
    },
    {
      changeActors: () => Promise.resolve(ok([{ accountId: SARA, displayName: 'Sara' }])),
      settledPlatformAdmins: () => Promise.resolve(ok(settled)),
      // Loyalty asks its own port for both.
      adminNames: () => Promise.resolve(new Map([[SARA, 'Sara']])),
      settledAdmins: () => Promise.resolve(settled),
    },
  ) as LimitDependencies<string>;
  return { ...wired, repository: new MemoryLimits() };
}
