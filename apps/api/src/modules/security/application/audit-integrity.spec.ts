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
import { LAG_ALERT_AFTER } from '../../../platform/audit/audit-chain-policy';
import type { AuditCheckReading, AuditCheckRunView } from '../../../platform/audit/audit-checks';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  auditIntegrityState,
  auditOutsideCopyState,
  auditSealingState,
  SEALING_LATE_AFTER,
} from '../domain/audit-integrity';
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
  foundByCheck: false,
  openCodes: [],
  sealing: { lastSealedAt: NOW, waiting: 0, oldestWaitingAt: null },
  outsideCopy: { state: 'not-set-up', lastComparedAt: null },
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
    [
      'a check that found something which is over by now',
      { lastEnded: run(1, { findings: 1 }) },
      'cleared',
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

describe('the sealing beside it, read from the rows themselves', () => {
  it('is late as soon as the sealer says so', () => {
    expect(SEALING_LATE_AFTER.toString()).toBe(LAG_ALERT_AFTER.toString());
  });

  const sealing = (waitingMinutes: number | null, sealed = true) => ({
    lastSealedAt: sealed ? NOW : null,
    waiting: waitingMinutes === null ? 0 : 3,
    oldestWaitingAt: waitingMinutes === null ? null : NOW.subtract({ minutes: waitingMinutes }),
  });
  it.each<[string, ReturnType<typeof sealing>, string[], string]>([
    ['nothing waits', sealing(null), [], 'up-to-date'],
    ['records wait for 15 minutes', sealing(15), [], 'up-to-date'],
    ['a record waits for longer, whatever a check said', sealing(16), [], 'behind'],
    ['nothing was ever sealed and a record waits', sealing(16, false), [], 'behind'],
    ['nothing was sealed yet', sealing(null, false), [], 'never'],
    ['a check or the sealer said it was behind', sealing(null), ['audit.seal.lagging'], 'behind'],
    ['the sealer does not go on', sealing(16), ['audit.seal.stalled'], 'stopped'],
    ['the chain it continues is broken', sealing(null), ['audit.chain.broken'], 'stopped'],
    ['another problem is open', sealing(null), ['audit.row.mismatch'], 'up-to-date'],
  ])('%s: it is %j', (_case, given, codes, state) => {
    expect(auditSealingState(given, codes, NOW)).toBe(state);
  });
});

describe('the copy outside the database', () => {
  const read = { state: 'recent' as const, lastComparedAt: NOW.subtract({ hours: 1 }) };
  it.each<[string, Parameters<typeof auditOutsideCopyState>[0], string[], string]>([
    ['no check yet', { state: null, lastComparedAt: null }, [], 'unknown'],
    ['none', { state: 'not-set-up', lastComparedAt: null }, [], 'not-set-up'],
    ['compared an hour ago', read, [], 'matches'],
    [
      'compared too long ago',
      { ...read, lastComparedAt: NOW.subtract({ hours: 4 }) },
      [],
      'overdue',
    ],
    ['the last check could not read it', { ...read, state: 'unreadable' }, [], 'unreadable'],
    ['it could not be read and that is open', read, ['audit.anchor.unreadable'], 'unreadable'],
    ['the sealer cannot send', read, ['audit.anchor.failed'], 'not-sent'],
    [
      'it differs, also when it was taken away',
      { ...read, state: 'not-set-up' },
      ['audit.anchor.mismatch'],
      'mismatch',
    ],
  ])('%s: it is %j', (_case, copy, codes, state) => {
    expect(auditOutsideCopyState(copy, codes, NOW)).toBe(state);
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
  const checks: Pick<AuditIntegrityDependencies['checks'], 'read' | 'request'> = {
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
      value: {
        state: 'nothing-found',
        overdue: false,
        nextRequestAt: NOW.add({ minutes: 40 }),
        sealing: { state: 'up-to-date', waiting: 0 },
        outsideCopy: { state: 'not-set-up', lastComparedAt: null },
      },
    });
    expect(asked).toEqual(['security.audit-integrity.view']);
    now = reading({ lastRequestAt: NOW.subtract({ hours: 1 }) });
    await expect(view()).resolves.toMatchObject({ value: { nextRequestAt: null } });
    // An open finding does not hide that the checks stopped.
    now = reading({
      lastComplete: run(4),
      openFindings: { s1: 1, s2: 0, s3: 0 },
      foundByCheck: true,
    });
    await expect(view()).resolves.toMatchObject({
      value: { state: 'findings', overdue: true, foundByCheck: true },
    });
  });

  it('asks for a check in the name of the admin, with one audit row', async () => {
    await expect(ask()).resolves.toEqual({ ok: true, value: { requestedAt: NOW } });
    expect(asked).toEqual(['security.audit-integrity.run']);
    expect(requests).toEqual([{ id: REQUEST, requestedBy: ADMIN, at: NOW }]);
    expect(written).toEqual([
      { action: 'security.audit-integrity.check-requested', targetId: REQUEST },
    ]);
  });

  it('refuses a session that does not belong to an admin', async () => {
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
