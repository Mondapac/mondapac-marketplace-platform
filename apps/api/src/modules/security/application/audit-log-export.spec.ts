import { auditField, defineAuditAction, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import ExcelJS from 'exceljs';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { AuditActionCatalogue } from '../../../platform/audit/audit-action-catalogue';
import { AUDIT_LOG_WORDS } from '../../../platform/audit/audit-action-words';
import type { AuditLogFilter, AuditLogRecord } from '../../../platform/audit/audit-log-reader';
import { AuditTargetNames } from '../../../platform/audit/audit-target-names';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { decimalOf, ExceljsSheetWriter } from '../../../platform/list-export';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { SECURITY_AUDIT_LOG_EXPORT_STEP_UP } from '../contracts/step-up';
import { AuditLogDirectory } from './audit-log-directory';
import type { AuditLogExportDependencies } from './audit-log-export-flow';
import { StaticAdminNames } from './testing/in-memory-security';
import { ExportAuditLog } from './use-cases/export-audit-log.use-case';

// The Activity list as a file, in memory on both Market fixtures: which rows, which values, what one
// cell may hold, and that no file leaves without its two-step code and its audit row. The SQL is in
// test/db/audit-log-reader.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-20T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa1);
const BUYER = id<'Account'>(0xb1);
const SELLER = id<'Seller'>(0x5e1);

const ACTIONS = [
  defineAuditAction({
    action: 'wallet.admin-credit.issued',
    targetType: 'wallet.credit',
    actors: ['authenticated'],
    before: { note: auditField.optional(auditField.integer()) },
    after: {
      amount: auditField.money(),
      reason: auditField.enumOf(['late', 'broken'] as const),
      stepUpSessionId: auditField.id(),
      stepUpVerifiedAt: auditField.instant(),
    },
  }),
];
const LIMITS = [
  defineAuditAction({
    action: 'wallet.limit.approved',
    targetType: 'wallet.limit-version',
    actors: ['authenticated'],
    before: { amount: auditField.integer() },
    after: {
      setting: auditField.enumOf(['balance-cap', 'request-expiry-days'] as const),
      amount: auditField.integer(),
      minimumMinor: auditField.integer(),
      marginKind: auditField.enumOf(['fixed', 'percent'] as const),
      marginValue: auditField.integer(),
    },
  }),
];
const LABELS = {
  'wallet.admin-credit.issued': { label: '=Store credit given', area: 'money', kind: 'change' },
};

const row = (n: number, extra: Partial<AuditLogRecord> = {}): AuditLogRecord => ({
  id: id(n),
  occurredAt: T0.subtract({ minutes: n }),
  actorType: 'USER',
  actorId: ADMIN,
  actingAsId: null,
  action: 'wallet.admin-credit.issued',
  targetType: 'sellers.seller',
  targetId: SELLER,
  correlationId: 'request-0001',
  fields: ['amount', 'reason', 'stepUpSessionId'],
  before: null,
  after: {
    amount: { amount: 500, currency: 'AUD' },
    reason: 'late',
    stepUpSessionId: id(0x51),
    stepUpVerifiedAt: '2026-12-20T09:59:00Z',
    surprise: 'not declared',
  },
  ...extra,
});

describe.each([['AU'], ['ZZ']] as const)('the audit log as a file in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let rows: AuditLogRecord[];
  let filters: AuditLogFilter[];
  let limits: number[];
  let reads: number;
  let written: { action: string; after: unknown }[];
  let writeFails: boolean;
  let heldKeys: string[];
  let keyChecks: number;
  let checkFails: boolean;
  let units: FakeUnitOfWork;
  let names: StaticAdminNames;
  let stepUp: FakeStepUp;
  let deps: AuditLogExportDependencies;
  let gateAllows: boolean;
  const gate = createUseCaseGate(markets, {
    check: (_context, declaration): Promise<AccessDecision> => {
      expect(declaration.rule).toEqual({
        kind: 'permissions',
        allOf: ['security.audit-log.view', 'security.audit-log.export'],
      });
      return Promise.resolve(
        gateAllows ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const run = (input: Record<string, unknown> = {}) =>
    new ExportAuditLog(gate, deps).execute(
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: ADMIN,
          sessionId: id<'Session'>(0x61),
          sellerId: null,
        }),
        'audit-log-export-spec',
      ),
      input,
    );
  const fileOf = async (input: Record<string, unknown> = {}) => {
    const result = await run(input);
    if (!result.ok) throw new Error(result.error.code);
    const parts: Buffer[] = [];
    for await (const chunk of result.value.chunks) parts.push(Buffer.from(chunk as Uint8Array));
    return { name: result.value.filename, bytes: Buffer.concat(parts) };
  };
  const failureOf = async (input: Record<string, unknown> = {}) => {
    const result = await run(input);
    return result.ok ? null : result.error;
  };

  beforeEach(() => {
    rows = [row(1)];
    [filters, limits, written, heldKeys] = [[], [], [], []];
    [reads, keyChecks, checkFails, writeFails, gateAllows] = [0, 0, false, false, true];
    units = new FakeUnitOfWork();
    names = new StaticAdminNames({ [ADMIN]: 'Ali Admin' });
    stepUp = new FakeStepUp();
    const catalogue = new AuditActionCatalogue();
    catalogue.register('wallet', [...ACTIONS, ...LIMITS]);
    catalogue.seal();
    const targets = new AuditTargetNames();
    targets.register('sellers', {
      targetTypes: ['sellers.seller'],
      namesOf: () => {
        // A name is another module's read: never inside a unit.
        expect(units.open).toBe(0);
        return Promise.resolve(new Map([[SELLER, '+Green Shop']]));
      },
      find: () => Promise.resolve(null),
    });
    const known = (ids: readonly string[]) =>
      ids.flatMap((wanted) => rows.find((one) => one.id === wanted) ?? []);
    const unused = () => Promise.reject(new Error('not used'));
    deps = {
      unitOfWork: units,
      log: {
        page: unused,
        count: unused,
        entry: unused,
        hasOwnAct: unused,
        ids: (_market, filter, direction, limit) => {
          filters.push(filter);
          limits.push(limit);
          const found = rows.map((one) => one.id);
          return Promise.resolve(direction === 'desc' ? found : found.reverse());
        },
        byIds: (_market, ids) => Promise.resolve(known(ids)),
        records: (_market, ids) => {
          reads += 1;
          expect(units.units.at(-1)!.options.readOnly).toBe(true);
          expect(ids.length).toBeLessThanOrEqual(500);
          return Promise.resolve(known(ids));
        },
      },
      catalogue,
      directory: new AuditLogDirectory(catalogue, LABELS),
      targets,
      names,
      authorisation: {
        check: (_context, declaration) => {
          keyChecks += 1;
          if (checkFails) return Promise.reject(new Error('identity is away'));
          const key = (declaration.rule as { allOf: readonly string[] }).allOf[0]!;
          return Promise.resolve(
            heldKeys.includes(key)
              ? { allowed: true }
              : { allowed: false, denial: { code: 'access.denied' } },
          );
        },
      },
      limit: { count: () => Promise.reject(new Error('a file is not an opened record')) },
      audit: {
        record: (_context, entry) => {
          if (writeFails) return Promise.reject(new Error('no write'));
          expect(units.units.at(-1)!.options.readOnly).not.toBe(true);
          written.push({ action: entry.action, after: entry.after });
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
      markets,
      stepUp,
      sheetWriter: new ExceljsSheetWriter(),
      words: AUDIT_LOG_WORDS,
    };
  });

  it('writes what the list shows, the values the role may see, and one audit row', async () => {
    heldKeys = ['wallet.credit.view'];
    const { name, bytes } = await fileOf({ columns: 'area,request' });
    expect(name).toBe('activity-2026-12-20.csv');
    const text = bytes.toString('utf8');
    expect(text.split('\r\n')[0]).toBe(
      '\uFEFFWhen (UTC),Who,Done by,Person ID,Action,On,Record type,Record ID,Area,Request ID,' +
        'Before,After,Two-step code,Action code,ID in the log',
    );
    expect(text).toContain('2026-12-20T09:59:00Z,Ali Admin,Staff,');
    expect(text).toContain('amount: 5.00 AUD\nreason: late');
    // The session of a two-step code and the value of a field its action does not declare never leave.
    expect(text).not.toContain(id(0x51));
    expect(text).toContain('surprise: (never shown)');
    expect(text).not.toContain('not declared');
    expect(text).toContain(',Yes,wallet.admin-credit.issued,');
    expect(written).toEqual([
      {
        action: 'security.audit-log.exported',
        after: {
          format: 'csv',
          rowCount: 1,
          selection: 'filter',
          stepUpSessionId: expect.any(String) as unknown,
          stepUpVerifiedAt: Temporal.Instant.from('2026-11-01T00:00:00Z'),
        },
      },
    ]);
    expect(stepUp.spent).toEqual([SECURITY_AUDIT_LOG_EXPORT_STEP_UP]);
  });

  it('withholds an amount without the key of its module, and asks once for a file', async () => {
    rows = [row(1), row(2), row(3)];
    const text = (await fileOf()).bytes.toString('utf8');
    expect(text.match(/amount: \(your role cannot see this value\)/g)).toHaveLength(3);
    expect(text).not.toContain('5.00');
    expect(keyChecks).toBe(1);
  });

  it('writes money that the log holds as a bare number with the currency of the Market', async () => {
    heldKeys = ['wallet.credit.view', 'wallet.settings.view'];
    const currency = markets.get(market.marketId).defaultCurrency;
    const limit = (n: number, after: Record<string, unknown>) =>
      row(n, { action: 'wallet.limit.approved', before: { amount: 4000 }, after });
    rows = [
      limit(1, { setting: 'balance-cap', amount: 5000, minimumMinor: 250 }),
      limit(2, { setting: 'request-expiry-days', amount: 14 }),
      limit(3, { marginKind: 'fixed', marginValue: 150 }),
      limit(4, { marginKind: 'percent', marginValue: 1250 }),
    ];
    const lines = (await fileOf()).bytes.toString('utf8').split('\r\n');
    const money = (minor: bigint) => `${decimalOf({ minor, currency })} ${currency}`;
    // The side from before has no setting of its own: it borrows the other one's.
    expect(lines[1]).toContain(`amount: ${money(4000n)}`);
    expect(lines[1]).toContain(`amount: ${money(5000n)}`);
    expect(lines[1]).toContain(`minimumMinor: ${money(250n)}`);
    expect(lines[2]).toMatch(/amount: 14\b(?! [A-Z])/);
    expect(lines[3]).toContain(`marginValue: ${money(150n)}`);
    expect(lines[4]).toMatch(/marginValue: 1250\b(?! [A-Z])/);
  });

  it('never names a buyer or a person of a shop', async () => {
    rows = [row(1, { actorId: BUYER })];
    const text = (await fileOf()).bytes.toString('utf8');
    expect(text).toContain('A customer or a seller’s team,Not named,');
  });

  it('lets no cell run as a formula, and no value pass for another field', async () => {
    rows = [
      row(1, {
        after: { reason: 'late\namount: 9.00 AUD', amount: { amount: 1, currency: 'AUD' } },
      }),
    ];
    const text = (await fileOf()).bytes.toString('utf8');
    expect(text).toContain("'=Store credit given,'+Green Shop,");
    expect(text).toContain('reason: ""late\\namount: 9.00 AUD""');

    const workbook = new ExcelJS.Workbook();
    const { name, bytes } = await fileOf({ format: 'xlsx' });
    expect(name).toBe('activity-2026-12-20.xlsx');
    await workbook.xlsx.load(bytes as unknown as ArrayBuffer);
    const cells = workbook.getWorksheet('Activity')!.getRow(2);
    expect(cells.getCell(5).value).toBe('=Store credit given');
    cells.eachCell((cell) => expect(typeof cell.value).toBe('string'));
  });

  it('takes the filter and the order of the list', async () => {
    rows = [row(1), row(2)];
    const text = (await fileOf({ view: 'people', seller: SELLER, direction: 'asc' })).bytes;
    expect(filters).toEqual([
      expect.objectContaining({ actorTypes: ['USER', 'ANONYMOUS'], sellerId: SELLER }),
    ]);
    expect(limits[0]).toBeGreaterThan(10_000);
    expect(text.indexOf(id(2))).toBeLessThan(text.indexOf(id(1)));
  });

  it('exports the chosen records once each, newest first, and says so in the audit', async () => {
    rows = [row(1), row(2), row(3)];
    const text = (await fileOf({ ids: [id(3), id(1), id(3).toUpperCase()] })).bytes.toString();
    expect(text.indexOf(id(1))).toBeLessThan(text.indexOf(id(3)));
    expect(text).not.toContain(id(2));
    expect(filters).toEqual([]);
    expect(written[0]!.after).toMatchObject({ rowCount: 2, selection: 'rows' });
  });

  it('reads a long file in parts of 500', async () => {
    rows = Array.from({ length: 1001 }, (_, n) => row(n + 1));
    const text = (await fileOf()).bytes.toString('utf8');
    expect(text.match(/,wallet\.admin-credit\.issued,/g)).toHaveLength(1001);
    expect(reads).toBe(3);
    expect(written[0]!.after).toMatchObject({ rowCount: 1001 });
  });

  it.each([
    [{ page: 1 }, 'page', 'unknown'],
    [{ format: 'pdf' }, 'format', null],
    [{ columns: 'who' }, 'columns', null],
    [{ ids: [] }, 'ids', 'type'],
    [{ ids: 'x' }, 'ids', 'type'],
    [{ ids: ['x'] }, 'ids', 'format'],
    [{ ids: [id(1)], q: 'refund' }, 'q', 'with-ids'],
    [{ direction: 'up' }, 'direction', null],
    [{ seller: 'x' }, 'seller', null],
  ])('refuses %j before it reads or spends anything', async (input, path, reason) => {
    expect(await failureOf(input)).toMatchObject({
      code: 'validation.failed',
      fields: [{ path, ...(reason === null ? {} : { code: reason }) }],
    });
    expect([units.units, stepUp.spent, written]).toEqual([[], [], []]);
  });

  it('keeps the code of an admin who gets no file', async () => {
    const kept = async (input: Record<string, unknown>, failure: object) => {
      expect(await failureOf(input)).toEqual(failure);
      expect([stepUp.spent, written]).toEqual([[], []]);
    };
    await kept(
      { ids: Array.from({ length: 201 }, (_, n) => id(n + 1)) },
      { code: 'batch.too-large', max: 200 },
    );
    // Another Market's record, or none.
    await kept({ ids: [id(1), id(9)] }, { code: 'security.audit-entry-not-found' });
    names.refusing = true;
    await kept({}, { code: 'security.names-unavailable' });
    names.refusing = false;
    // Nobody could say what this admin may see: not the same as "may not".
    checkFails = true;
    await kept({}, { code: 'security.names-unavailable' });
    checkFails = false;
    rows = [];
    await kept({}, { code: 'security.audit-entry-not-found' });
    rows = Array.from({ length: 10_001 }, (_, n) => row(n + 1));
    await kept({}, { code: 'batch.too-large', max: 10_000 });
    gateAllows = false;
    await kept({}, { code: 'access.denied' });
  });

  it('gives no file without a code, a second factor or the audit row', async () => {
    stepUp.proofs = 0;
    const actionKey = SECURITY_AUDIT_LOG_EXPORT_STEP_UP;
    expect(await failureOf()).toEqual({ code: 'second-factor.required', actionKey });
    stepUp.enrolled = false;
    expect(await failureOf()).toEqual({ code: 'second-factor.enrolment-required', actionKey });
    expect(written).toEqual([]);
    [stepUp.proofs, stepUp.enrolled, writeFails] = [1, true, true];
    await expect(run()).rejects.toThrow('no write');
  });

  it('breaks off, rather than call an admin a customer, when the names stop halfway', async () => {
    rows = Array.from({ length: 501 }, (_, n) => row(n + 1));
    const result = await run();
    names.refusing = true;
    await expect(
      (async () => {
        if (!result.ok) throw new Error('no file');
        for await (const chunk of result.value.chunks) void chunk;
      })(),
    ).rejects.toThrow('names unavailable');
  });
});
