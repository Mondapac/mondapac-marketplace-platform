import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type {
  AuditCheckFilter,
  AuditCheckFindingView,
  AuditCheckRunDetail,
  AuditChecks,
} from '../../../platform/audit/audit-checks';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP } from '../contracts/step-up';
import { SECURITY_RULES } from '../domain/rules';
import { SECURITY_AUDIT_CHECK_LISTS } from './audit-check-saved-filter-list';
import type { AuditCheckListDependencies } from './audit-check-list-flow';
import { StaticAdminNames } from './testing/in-memory-security';
import { ExportAuditChecks } from './use-cases/export-audit-checks.use-case';
import { QueryAuditChecks } from './use-cases/query-audit-checks.use-case';
import { ViewAuditCheck } from './use-cases/view-audit-check.use-case';

// The list of the checks of the audit log, one check, and the file, in memory on both Market
// fixtures. The SQL is in test/db/platform-audit-checks.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const NOW = Temporal.Instant.from('2026-12-31T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa1);
const EVENT = id<'SecurityEvent'>(0xe1);
const ALERT = id<'SecurityAlert'>(0xf1);
const RECORD = id<'AuditLog'>(0xb1);

const run = (n: number, extra: Partial<AuditCheckRunDetail> = {}): AuditCheckRunDetail => ({
  id: id(n),
  kind: 'full',
  trigger: 'schedule',
  requestedBy: null,
  startedAt: NOW.subtract({ hours: n }),
  finishedAt: NOW.subtract({ hours: n }).add({ seconds: 5 }),
  state: 'complete',
  sealsChecked: 10,
  findings: 0,
  anchors: 'not-set-up',
  fromSeq: 1n,
  pinnedHead: 10n,
  ...extra,
});
const finding = (extra: Partial<AuditCheckFindingView> = {}): AuditCheckFindingView => ({
  id: id(0xc1),
  code: 'audit.row.mismatch',
  severity: 's1',
  chainSeq: 4n,
  auditLogId: RECORD,
  open: true,
  firstSeenAt: NOW,
  lastSeenAt: NOW,
  firstRunId: id(1),
  alertEventId: EVENT,
  ...extra,
});

describe.each([['AU'], ['ZZ']] as const)('the list of checks in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const actor = (population: 'admin' | 'seller') =>
    testAuthenticatedActor(market, {
      population,
      accountId: ADMIN,
      sessionId: id<'Session'>(0x61),
      sellerId: population === 'seller' ? id<'Seller'>(0x62) : null,
    });
  const context = testCallContext(market, actor('admin'), 'audit-checks-spec');

  let asked: string[];
  let rows: AuditCheckRunDetail[];
  let found: AuditCheckFindingView[];
  let wide: boolean;
  let questions: { filter: AuditCheckFilter; page: unknown }[];
  let written: { action: string; targetId: string; after?: unknown }[];
  let writeFails: boolean;
  let stepUp: FakeStepUp;
  let names: StaticAdminNames;

  const gate = createUseCaseGate(markets, {
    check: (_context, declaration) => {
      if (declaration.rule.kind === 'permissions') asked.push(...declaration.rule.allOf);
      return Promise.resolve({ allowed: true });
    },
  });
  const checks: Partial<AuditChecks> = {
    list: (forMarket, filter, page) => {
      expect(forMarket.marketId).toBe(code);
      questions.push({ filter, page });
      return Promise.resolve(
        wide ? 'too-wide' : { rows, total: page.counted ? rows.length : null },
      );
    },
    byIds: (forMarket, ids) => {
      expect(forMarket.marketId).toBe(code);
      return Promise.resolve(rows.filter((row) => ids.includes(row.id)));
    },
    findingsDuring: () => Promise.resolve({ findings: found, total: 140 }),
  };
  const deps = (): AuditCheckListDependencies =>
    ({
      unitOfWork: new FakeUnitOfWork(),
      checks,
      alerts: {
        idsByEvent: (_market: unknown, _rules: unknown, events: readonly string[]) =>
          Promise.resolve(new Map(events.map((event) => [event, ALERT]))),
      },
      names,
      audit: {
        record: (_context: unknown, entry: (typeof written)[number]) => {
          if (writeFails) return Promise.reject(new Error('audit refused'));
          written.push(entry);
          return Promise.resolve();
        },
      },
      stepUp,
      sheetWriter: new ExceljsSheetWriter(),
      ids: { next: () => id(9) },
      clock: new FixedClock(NOW),
    }) as unknown as AuditCheckListDependencies;
  const list = (input: Record<string, unknown> = {}) =>
    new QueryAuditChecks(gate, deps()).execute(context, { paging: 'pages', ...input });
  const open = (check: string) => new ViewAuditCheck(gate, deps()).execute(context, check);
  const file = (input: Record<string, unknown>, by = context) =>
    new ExportAuditChecks(gate, deps()).execute(by, input);
  async function linesOf(input: Record<string, unknown>): Promise<string[]> {
    const result = await file(input);
    if (!result.ok) throw new Error(result.error.code);
    let text = '';
    for await (const chunk of result.value.chunks) text += Buffer.from(chunk).toString('utf8');
    return text.trim().split('\r\n');
  }

  beforeEach(() => {
    [asked, found, wide, questions, written, writeFails] = [[], [], false, [], [], false];
    rows = [run(1)];
    stepUp = new FakeStepUp();
    names = new StaticAdminNames({ [ADMIN]: 'Sara Ahmadi' });
  });

  it('says how each check ended: a problem wins, and a dead one never reads as running', async () => {
    rows = [
      run(1),
      run(2, { findings: 2 }),
      run(3, { state: 'incomplete', findings: 2 }),
      run(4, { state: 'incomplete' }),
      run(5, { state: 'failed', findings: null, sealsChecked: null }),
      run(6, { state: 'abandoned', findings: null }),
      run(7, { state: 'running', findings: null, startedAt: NOW.subtract({ minutes: 15 }) }),
      run(8, { state: 'running', findings: null, startedAt: NOW.subtract({ minutes: 16 }) }),
      run(9, { trigger: 'request', requestedBy: ADMIN }),
    ];
    const result = await list();
    if (!result.ok) throw new Error(result.error.code);
    expect(result.value.items.map((item) => item.result)).toEqual([
      'nothing-found',
      'problem-found',
      'problem-found',
      'not-finished',
      'not-finished',
      'not-finished',
      'running',
      'not-finished',
      'nothing-found',
    ]);
    expect(result.value.items.map((item) => item.requestedByName).at(-1)).toBe('Sara Ahmadi');
    expect(result.value.total).toBe(9);
    expect(asked).toEqual(['security.audit-integrity.view']);
  });

  it('asks for the newest first, and each filter becomes its condition', async () => {
    await list();
    expect(questions.pop()).toEqual({
      filter: {
        from: null,
        to: null,
        kind: null,
        trigger: null,
        copy: null,
        found: null,
        states: null,
        deadBefore: NOW.subtract({ minutes: 15 }),
        codes: null,
        about: null,
      },
      page: { sort: 'started', direction: 'desc', offset: 0, limit: 25, counted: true },
    });
    const unfinished = ['incomplete', 'failed', 'abandoned'];
    const cases: [Record<string, unknown>, Partial<AuditCheckFilter>][] = [
      [{ view: 'problems' }, { found: true, states: null }],
      [{ view: 'unfinished' }, { found: null, states: unfinished as never }],
      [{ view: 'by-staff' }, { trigger: 'request' }],
      [{ result: 'nothing-found' }, { found: false, states: ['complete'] }],
      [{ result: 'problem-found' }, { found: true, states: null }],
      [{ result: 'not-finished' }, { found: false, states: unfinished as never }],
      [
        { view: 'unfinished', result: 'problem-found' },
        { found: true, states: unfinished as never },
      ],
      [{ result: 'running' }, { found: false, states: ['running'] }],
      [{ startedBy: 'schedule' }, { trigger: 'schedule' }],
      [
        { kind: 'incremental', copy: 'unreadable' },
        { kind: 'incremental', copy: 'unreadable' },
      ],
      [{ finding: 'chain-gap' }, { codes: ['audit.chain.gap'] }],
      [{ severity: 's3' }, { codes: ['audit.seal.late-row', 'audit.row.noncanonical'] }],
      [{ q: ` ${RECORD.toUpperCase()} ` }, { about: { id: RECORD } }],
      [{ q: '#12,418' }, { about: { chainSeq: 12418n } }],
    ];
    for (const [input, filter] of cases) {
      await list(input);
      expect(questions.pop()!.filter).toMatchObject(filter);
    }
  });

  it('answers conditions that exclude each other with no rows', async () => {
    for (const input of [
      { finding: 'chain-gap', severity: 's3' },
      { view: 'by-staff', startedBy: 'schedule' },
      { view: 'problems', result: 'nothing-found' },
      { view: 'unfinished', result: 'running' },
    ]) {
      await expect(list(input)).resolves.toMatchObject({ value: { items: [], total: 0 } });
    }
    expect(questions).toEqual([]);
  });

  it('refuses what it does not know, and a question over too many findings', async () => {
    for (const [input, path] of [
      [{ view: 'other' }, 'view'],
      [{ q: 'refund' }, 'q'],
      [{ q: '0' }, 'q'],
      [{ finding: 'audit.chain.gap' }, 'finding'],
      [{ severity: 's4' }, 'severity'],
      [{ sort: 'kind' }, 'sort'],
      [{ marketId: 'AU' }, 'marketId'],
    ] as const) {
      await expect(list(input)).resolves.toMatchObject({
        error: { code: 'validation.failed', fields: [{ path }] },
      });
    }
    wide = true;
    await expect(list({ finding: 'seal-late-row' })).resolves.toMatchObject({
      error: { fields: [{ path: 'from', code: 'too-wide' }] },
    });
  });

  it('opens one check with its findings, their record and their alert', async () => {
    found = [
      finding(),
      finding({ code: 'audit.new.code', firstRunId: null, alertEventId: null, open: false }),
    ];
    const result = await open(id(1).toUpperCase());
    expect(result).toMatchObject({
      value: {
        id: id(1),
        pinnedHead: 10n,
        foundTotal: 140,
        found: [
          { type: 'row-mismatch', foundHere: true, alertId: ALERT, auditLogId: RECORD, open: true },
          { type: 'unknown', foundHere: false, alertId: null, open: false },
        ],
      },
    });
    for (const missing of [id(2), 'x', "'; --"]) {
      await expect(open(missing)).resolves.toMatchObject({
        error: { code: 'security.audit-check-not-found' },
      });
    }
  });

  describe('the file', () => {
    beforeEach(() => {
      rows = [
        run(1, { trigger: 'request', requestedBy: ADMIN }),
        run(2, { kind: 'incremental', findings: 2, anchors: 'recent' }),
      ];
    });

    it('holds the columns asked for, spends one code and leaves one audit row', async () => {
      await expect(
        linesOf({ columns: 'started-by,findings,copy', view: 'all', sort: 'records' }),
      ).resolves.toEqual(
        [
          'Started (UTC),Type,Result,Started by,Findings,Outside copy,Check ID',
          `2026-12-31T09:00:00Z,Full,No problem found,Sara Ahmadi,0,Not set up,${id(1)}`,
          `2026-12-31T08:00:00Z,Quick,Problem found,Schedule,2,Last days compared,${id(2)}`,
        ].map((line) => expect.stringContaining(line) as unknown),
      );
      expect(stepUp.spent).toEqual([SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP]);
      expect(written).toEqual([
        expect.objectContaining({
          action: 'security.audit-integrity.exported',
          targetId: 'market',
          after: {
            format: 'csv',
            rowCount: 2,
            selection: 'filter',
            stepUpSessionId: expect.any(String) as unknown,
            stepUpVerifiedAt: expect.anything() as unknown,
          },
        }),
      ]);
      expect(questions[0]!.page).toMatchObject({ sort: 'records', limit: 10_001 });
    });

    it('takes chosen checks by time, whole or not at all', async () => {
      const lines = await linesOf({ ids: [id(1), id(2)], direction: 'asc' });
      expect(lines.slice(1).map((line) => line.split(',').at(-1))).toEqual([id(2), id(1)]);
      expect(written[0]!.after).toMatchObject({ rowCount: 2, selection: 'rows' });
    });

    it('keeps the code of an admin who gets no file', async () => {
      const refused = async (input: Record<string, unknown>, error: object) => {
        await expect(file(input)).resolves.toMatchObject({ ok: false, error });
      };
      await refused({ ids: [id(1), id(7)] }, { code: 'security.audit-check-not-found' });
      await refused({ ids: [id(1)], view: 'all' }, { fields: [{ path: 'view' }] });
      await refused({ ids: Array.from({ length: 201 }, (_, n) => id(n + 1)) }, { max: 200 });
      await refused({ columns: 'state' }, { code: 'validation.failed' });
      await refused({ page: 1 }, { fields: [{ path: 'page' }] });
      await refused(
        { view: 'by-staff', startedBy: 'schedule' },
        {
          code: 'security.audit-check-not-found',
        },
      );
      jest.spyOn(names, 'namesIfAnswered').mockResolvedValue(null);
      await refused({}, { code: 'security.names-unavailable' });
      rows = Array.from({ length: 10_001 }, () => run(1));
      await refused({}, { code: 'batch.too-large', max: 10_000 });
      expect(stepUp.spent).toEqual([]);
      expect(written).toEqual([]);
    });

    it('starts no file without the code, the audit row, or an admin', async () => {
      const seller = testCallContext(market, actor('seller'), 'audit-checks-spec');
      await expect(file({}, seller)).resolves.toMatchObject({ error: { code: 'access.denied' } });
      stepUp.proofs = 0;
      await expect(file({})).resolves.toMatchObject({
        error: {
          code: 'second-factor.required',
          actionKey: SECURITY_AUDIT_INTEGRITY_EXPORT_STEP_UP,
        },
      });
      expect(written).toEqual([]);
      stepUp = new FakeStepUp();
      writeFails = true;
      await expect(file({})).rejects.toThrow('audit refused');
    });
  });
});

it('looks for the alerts of findings among rules that exist and open one per event', () => {
  const rules = SECURITY_RULES.filter(({ code }) => code.startsWith('audit-'));
  expect(rules.map(({ code, kind }) => [code, kind])).toEqual([
    ['audit-chain-tampering', 'each'],
    ['audit-sealing-stopped', 'each'],
    ['audit-record-unusual', 'each'],
  ]);
});

describe('the saved filters of the list of checks', () => {
  const [definition] = SECURITY_AUDIT_CHECK_LISTS;
  const parse = (filters: unknown, extra: object = {}) =>
    definition!.parsePayload({
      ...{ v: 1, view: 'problems', filters, sort: 'findings', direction: 'desc' },
      ...extra,
    });

  it('hold codes and days behind the view key, never the search text', () => {
    expect(definition).toMatchObject({
      listKey: 'admin.security.audit-integrity',
      viewKey: 'security.audit-integrity.view',
      shareKey: 'security.audit-integrity-saved-filter.share',
    });
    const filters = {
      ...{ when: 'last-30-days', kind: 'full', result: 'problem-found', copy: 'read' },
      ...{ finding: 'row-mismatch', severity: 's1', startedBy: 'person' },
    };
    expect(parse(filters)).toMatchObject({ ok: true, value: { filters } });
    expect(parse({ when: '2026-12-01..2026-12-31' }).ok).toBe(true);
    for (const wrong of [
      { when: 'soon' },
      { result: 'intact' },
      { finding: 'audit.row.mismatch' },
      { q: RECORD },
    ]) {
      expect(parse(wrong).ok).toBe(false);
    }
  });
});
