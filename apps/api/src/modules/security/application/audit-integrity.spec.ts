import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditCheckReading, AuditCheckRunView } from '../../../platform/audit/audit-checks';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { auditIntegrityState } from '../domain/audit-integrity';
import { requestAuditCheck, type AuditIntegrityDependencies } from './audit-integrity-flow';
import { RequestAuditCheck } from './use-cases/request-audit-check.use-case';
import { ViewAuditIntegrity } from './use-cases/view-audit-integrity.use-case';

// What an admin sees of the checks of the audit log, and "Check now" (platform-audit.md 8.1). The
// tables are in test/db/platform-audit-checks.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-31T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa1);
const REQUEST = id<'AuditCheckRequest'>(0xc1);

const run = (hoursAgo: number, extra: Partial<AuditCheckRunView> = {}): AuditCheckRunView => ({
  id: id(1),
  kind: 'full',
  trigger: 'schedule',
  requestedBy: null,
  startedAt: NOW.subtract({ hours: hoursAgo }),
  finishedAt: NOW.subtract({ hours: hoursAgo }),
  state: 'complete',
  sealsChecked: 10,
  findings: 0,
  anchors: 'not-set-up',
  ...extra,
});
const reading = (extra: Partial<AuditCheckReading> = {}): AuditCheckReading => ({
  last: run(1),
  lastEnded: run(1),
  lastComplete: run(1),
  lastCompleteFull: run(20),
  openRequest: null,
  lastRequestAt: null,
  openFindings: { s1: 0, s2: 0, s3: 0 },
  ...extra,
});

describe('the state of the audit check', () => {
  const failed = run(0, { state: 'failed' });
  it.each<[string, Partial<AuditCheckReading>, string]>([
    ['a clean check an hour ago', {}, 'nothing-found'],
    [
      'a check under way after a clean one',
      { last: run(0, { state: 'running' }) },
      'nothing-found',
    ],
    ['the last check failed', { last: failed, lastEnded: failed }, 'unfinished'],
    ['the last check was cut off', { lastEnded: run(0, { state: 'abandoned' }) }, 'unfinished'],
    [
      'a check under way after one that was cut off',
      { last: run(0, { state: 'running' }), lastEnded: run(1, { state: 'abandoned' }) },
      'unfinished',
    ],
    [
      'a check still running after an hour, the one before it clean',
      { last: run(1, { state: 'running' }), lastEnded: run(2) },
      'unfinished',
    ],
    ['no check yet', { last: null, lastComplete: null, lastCompleteFull: null }, 'never'],
    [
      'only a first check that failed',
      { last: failed, lastComplete: null, lastCompleteFull: null },
      'never',
    ],
    ['no completed check for over 3 hours', { last: run(4), lastComplete: run(4) }, 'overdue'],
    ['no full check for over 26 hours', { lastCompleteFull: run(27) }, 'overdue'],
    [
      'the smallest finding, whatever else',
      { last: failed, openFindings: { s1: 0, s2: 0, s3: 1 } },
      'findings',
    ],
  ])('%s: it is %j', (_case, extra, state) => {
    expect(auditIntegrityState(reading(extra), NOW)).toBe(state);
  });
});

describe.each([['AU'], ['ZZ']] as const)('the checks of the audit log in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ADMIN,
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'audit-integrity-spec',
  );
  let asked: string[];
  let now: AuditCheckReading;
  let inserted: boolean;
  let requests: unknown[];
  let written: { action: string; targetId: string }[];

  const gate = createUseCaseGate(markets, {
    check: (_context, declaration) => {
      if (declaration.rule.kind === 'permissions') asked.push(...declaration.rule.allOf);
      return Promise.resolve({ allowed: true });
    },
  });
  const checks: AuditIntegrityDependencies['checks'] = {
    read: (forMarket) => {
      expect(forMarket.marketId).toBe(code);
      return Promise.resolve(now);
    },
    request: (forMarket, request) => {
      expect(forMarket.marketId).toBe(code);
      requests.push(request);
      return Promise.resolve(inserted);
    },
  };
  const audit: AuditIntegrityDependencies['audit'] = {
    record: (_context, entry) => {
      written.push({ action: entry.action, targetId: entry.targetId });
      return Promise.resolve();
    },
  };
  const deps = {
    unitOfWork: new FakeUnitOfWork(),
    checks,
    audit,
    ids: { next: () => REQUEST },
    clock: new FixedClock(NOW),
  } as unknown as AuditIntegrityDependencies;
  const ask = () => new RequestAuditCheck(gate, deps).execute(context, undefined);
  const view = () => new ViewAuditIntegrity(gate, deps).execute(context, undefined);

  beforeEach(() => {
    [asked, requests, written] = [[], [], []];
    now = reading();
    inserted = true;
  });

  it('shows the last checks behind its own key, and when the next may be asked for', async () => {
    now = reading({ lastRequestAt: NOW.subtract({ minutes: 20 }) });
    await expect(view()).resolves.toMatchObject({
      ok: true,
      value: { state: 'nothing-found', nextRequestAt: NOW.add({ minutes: 40 }) },
    });
    expect(asked).toEqual(['security.audit-integrity.view']);
    now = reading({ lastRequestAt: NOW.subtract({ hours: 1 }) });
    await expect(view()).resolves.toMatchObject({ value: { nextRequestAt: null } });
  });

  it('asks for a check in the name of the admin, with one audit row', async () => {
    await expect(ask()).resolves.toEqual({ ok: true, value: { requestedAt: NOW } });
    expect(asked).toEqual(['security.audit-integrity.run']);
    expect(requests).toEqual([{ id: REQUEST, requestedBy: ADMIN, at: NOW }]);
    expect(written).toEqual([
      { action: 'security.audit-integrity.check-requested', targetId: REQUEST },
    ]);
  });

  it('refuses anybody who is not an admin acting as themselves', async () => {
    const seller = testAuthenticatedActor(market, {
      population: 'seller',
      accountId: ADMIN,
      sessionId: id<'Session'>(0x62),
      sellerId: id<'Seller'>(0x63),
    });
    await expect(
      requestAuditCheck(deps, testCallContext(market, seller, 'audit-integrity-spec')),
    ).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(requests).toEqual([]);
  });

  it('refuses a second request within the hour, while one is open, and in a race', async () => {
    now = reading({ lastRequestAt: NOW.subtract({ minutes: 59, seconds: 30 }) });
    await expect(ask()).resolves.toMatchObject({
      error: { code: 'request.throttled', retryAfterSeconds: 30 },
    });
    now = reading({ openRequest: { requestedBy: ADMIN, requestedAt: NOW.subtract({ hours: 2 }) } });
    await expect(ask()).resolves.toMatchObject({ error: { code: 'security.audit-check-open' } });
    expect(requests).toEqual([]);
    now = reading();
    inserted = false;
    await expect(ask()).resolves.toMatchObject({ error: { code: 'security.audit-check-open' } });
    expect(written).toEqual([]);
  });
});
