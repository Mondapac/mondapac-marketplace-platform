import { auditField, defineAuditAction, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { AuditActionCatalogue } from '../../../platform/audit/audit-action-catalogue';
import type {
  AuditLogEntry,
  AuditLogFilter,
  AuditLogOwnAct,
  AuditLogWindow,
} from '../../../platform/audit/audit-log-reader';
import { AuditTargetNames } from '../../../platform/audit/audit-target-names';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { AuditLogDirectory } from './audit-log-directory';
import type { AuditLogDependencies } from './audit-log-flow';
import { AUDIT_ENTRIES_PER_HOUR } from './ports/audit-entry-limit';
import { StaticAdminNames } from './testing/in-memory-security';
import { ListAuditLogChoices } from './use-cases/list-audit-log-choices.use-case';
import { ListAuditLog } from './use-cases/list-audit-log.use-case';
import { ViewAuditLogEntry } from './use-cases/view-audit-log-entry.use-case';

// The admin Activity list and one record, in memory on both Market fixtures: what the filter asks
// of the reader, the names, the values a record may show, and the audit of the reading itself. The
// SQL is in test/db/audit-log-reader.db-spec.ts.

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
const ORDER = id<'Order'>(0x0d1);

const ACTIONS = {
  wallet: [
    defineAuditAction({
      action: 'wallet.admin-credit.issued',
      targetType: 'wallet.credit',
      actors: ['authenticated'],
      after: {
        amount: auditField.money(),
        reason: auditField.enumOf(['late', 'broken'] as const),
        note: auditField.optional(auditField.integer()),
        stepUpSessionId: auditField.id(),
        stepUpVerifiedAt: auditField.instant(),
        sessionId: auditField.id(),
      },
    }),
  ],
  sellers: [
    defineAuditAction({
      action: 'sellers.seller.approved',
      targetType: 'sellers.seller',
      actors: ['authenticated'],
    }),
    defineAuditAction({
      action: 'sellers.seller-file.exported',
      targetType: 'sellers.seller-file',
      actors: ['authenticated'],
    }),
  ],
};
const TEXTS = {
  'wallet.admin-credit.issued': { label: 'Store credit given', area: 'money', kind: 'change' },
  'sellers.seller.approved': { label: 'Shop approved', area: 'sellers', kind: 'change' },
};

const entry = (extra: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: id(1),
  occurredAt: T0,
  actorType: 'USER',
  actorId: ADMIN,
  actingAsId: null,
  action: 'wallet.admin-credit.issued',
  targetType: 'wallet.credit',
  targetId: id(0xc1),
  correlationId: 'request-0001',
  fields: ['amount', 'reason', 'stepUpSessionId', 'stepUpVerifiedAt'],
  before: null,
  after: {
    amount: { amount: 500, currency: 'AUD' },
    reason: 'late',
    note: null,
    stepUpSessionId: id(0x51),
    stepUpVerifiedAt: '2026-12-20T09:59:00Z',
    sessionId: id(0x52),
    surprise: 'not declared',
  },
  seal: { epoch: 1, chainSeq: 7, sealedAt: T0 },
  ...extra,
});

describe.each([['AU'], ['ZZ']] as const)('the audit log in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  let rows: AuditLogEntry[];
  let asked: { filter: AuditLogFilter; window: AuditLogWindow }[];
  let ownActs: AuditLogOwnAct[];
  let seen: boolean;
  let matching: number;
  let written: { action: string; targetId: string }[];
  let writeFails: boolean;
  let opened: number;
  let heldKeys: string[];
  let units: FakeUnitOfWork;
  let names: StaticAdminNames;
  let deps: AuditLogDependencies;
  let gateAllows: boolean;
  const gate = createUseCaseGate(markets, {
    check: (_context, declaration): Promise<AccessDecision> => {
      expect(declaration.rule).toEqual({
        kind: 'permissions',
        allOf: ['security.audit-log.view'],
      });
      return Promise.resolve(
        gateAllows ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
      );
    },
  });
  const contextOf = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      'audit-log-spec',
    );
  const list = (input: Record<string, unknown> = {}, context = contextOf()) =>
    new ListAuditLog(gate, deps).execute(context, input);
  const view = (entryId: unknown = id(1)) =>
    new ViewAuditLogEntry(gate, deps).execute(contextOf(), { entryId });
  const failure = async (input: Record<string, unknown>) => {
    const result = await list(input);
    return result.ok ? null : result.error;
  };

  beforeEach(() => {
    rows = [entry()];
    [asked, ownActs, written, heldKeys] = [[], [], [], []];
    [seen, writeFails, opened, matching, gateAllows] = [false, false, 1, 1, true];
    units = new FakeUnitOfWork();
    names = new StaticAdminNames({ [ADMIN]: 'Ali Admin' });
    const catalogue = new AuditActionCatalogue();
    catalogue.register('wallet', ACTIONS.wallet);
    catalogue.register('sellers', ACTIONS.sellers);
    catalogue.seal();
    const targets = new AuditTargetNames();
    targets.register('sellers', {
      targetTypes: ['sellers.seller'],
      namesOf: () => {
        // A name is another module's read: never inside a unit.
        expect(units.open).toBe(0);
        return Promise.resolve(new Map([[SELLER, 'Green Shop']]));
      },
      find: (_context, text) => Promise.resolve(text === 'MP-7K3D-9QXA' ? ORDER : null),
    });
    deps = {
      unitOfWork: units,
      log: {
        page: (_market, filter, window) => {
          asked.push({ filter, window });
          return Promise.resolve(rows.slice(0, window.limit));
        },
        count: () => Promise.resolve(matching),
        ids: () => Promise.reject(new Error('not used')),
        byIds: () => Promise.reject(new Error('not used')),
        records: () => Promise.reject(new Error('not used')),
        entry: (_market, wanted) => Promise.resolve(rows.find((row) => row.id === wanted) ?? null),
        hasOwnAct: (_market, act) => {
          ownActs.push(act);
          return Promise.resolve(seen);
        },
      },
      catalogue,
      directory: new AuditLogDirectory(catalogue, TEXTS),
      targets,
      names,
      authorisation: {
        check: (_context, declaration) => {
          const key = (declaration.rule as { allOf: readonly string[] }).allOf[0]!;
          return Promise.resolve(
            heldKeys.includes(key)
              ? { allowed: true }
              : { allowed: false, denial: { code: 'access.denied' } },
          );
        },
      },
      limit: { count: () => Promise.resolve({ count: opened, retryAfterSeconds: 90 }) },
      audit: {
        record: (_context, row) => {
          if (writeFails) return Promise.reject(new Error('no write'));
          expect(units.units.at(-1)!.options.readOnly).not.toBe(true);
          written.push({ action: row.action, targetId: row.targetId });
          return Promise.resolve();
        },
      },
      clock: new FixedClock(T0),
      markets,
    };
  });

  it('offers the modules, areas, record types and actions it accepts, and records no view', async () => {
    const result = await new ListAuditLogChoices(gate, deps).execute(contextOf(), undefined);
    expect(result).toEqual({
      ok: true,
      value: {
        modules: ['sellers', 'wallet'],
        areas: ['money', 'sellers'],
        targetTypes: ['sellers.seller', 'sellers.seller-file', 'wallet.credit'],
        actions: expect.arrayContaining([
          {
            action: 'wallet.admin-credit.issued',
            label: 'Store credit given',
            module: 'wallet',
            area: 'money',
            kind: 'change',
          },
          expect.objectContaining({ action: 'sellers.seller-file.exported', area: null }),
        ]) as unknown,
      },
    });
    expect(written).toEqual([]);
    gateAllows = false;
    expect((await new ListAuditLogChoices(gate, deps).execute(contextOf(), undefined)).ok).toBe(
      false,
    );
  });

  it('gives the currency of the Market with a record', async () => {
    const result = await view();
    expect(result.ok && result.value.currency).toBe(markets.get(market.marketId).defaultCurrency);
  });

  describe('the list', () => {
    it('names the admin, the shop and the action, and gives field names without a value', async () => {
      rows = [
        entry(),
        entry({
          id: id(2),
          actorId: BUYER,
          action: 'sellers.seller.approved',
          targetType: 'sellers.seller',
          targetId: SELLER,
        }),
        entry({
          id: id(3),
          actorType: 'SYSTEM',
          actorId: null,
          action: 'gone.old-thing.was-changed',
        }),
      ];
      const result = await list();
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const [first, second, third] = result.value.items;
      expect(first).toMatchObject({
        label: 'Store credit given',
        area: 'money',
        module: 'wallet',
        actor: { kind: 'staff', name: 'Ali Admin' },
        target: { name: null },
        fields: ['amount', 'reason'],
      });
      expect(second).toMatchObject({
        actor: { kind: 'account', id: BUYER, name: null },
        target: { name: 'Green Shop' },
      });
      expect(third).toMatchObject({
        label: 'Gone: old thing was changed',
        area: null,
        actor: { kind: 'system', id: null },
      });
      expect(JSON.stringify(result.value)).not.toContain('500');
    });

    it('turns views, areas, modules and words into actions, and never passes the text on', async () => {
      const actionsFor = async (input: Record<string, unknown>) => {
        await list(input);
        return asked.at(-1)!.filter.actions;
      };
      expect(await actionsFor({})).toBeNull();
      expect(await actionsFor({ view: 'money' })).toEqual(['wallet.admin-credit.issued']);
      expect(await actionsFor({ view: 'views-exports' })).toEqual(['sellers.seller-file.exported']);
      expect(await actionsFor({ area: 'sellers' })).toEqual(['sellers.seller.approved']);
      expect(await actionsFor({ module: 'sellers', q: 'APPROVED shop' })).toEqual([
        'sellers.seller.approved',
      ]);
      expect(await actionsFor({ q: 'nothing like it' })).toEqual([]);
      expect(await actionsFor({ view: 'money', area: 'sellers' })).toEqual([]);
    });

    it('sends a pasted id and an order number to the rows about them', async () => {
      await list({ q: ` ${ORDER.toUpperCase()} ` });
      expect(asked.at(-1)!.filter).toMatchObject({ aboutId: ORDER, actions: null });
      await list({ q: 'MP-7K3D-9QXA', seller: SELLER });
      expect(asked.at(-1)!.filter).toMatchObject({ aboutId: ORDER, sellerId: SELLER });
    });

    it('keeps the view and the actor chip together', async () => {
      await list({ view: 'people' });
      expect(asked.at(-1)!.filter.actorTypes).toEqual(['USER', 'ANONYMOUS']);
      await list({ view: 'system', actorType: 'account' });
      expect(asked.at(-1)!.filter.actorTypes).toEqual([]);
    });

    it('pages by number and by cursor, and says when more than 10,000 rows match', async () => {
      rows = [entry(), entry({ id: id(2) }), entry({ id: id(3) })];
      matching = 10_001;
      const first = await list({ pageSize: 2, page: 3 });
      expect(asked.at(-1)!.window).toEqual({
        direction: 'desc',
        after: null,
        offset: 4,
        limit: 3,
      });
      expect(first.ok && first.value).toMatchObject({
        total: 10_000,
        totalCapped: true,
        hasNext: true,
        next: `${T0.epochMilliseconds}_${id(2)}`,
      });
      const next = first.ok ? first.value.next : null;
      const second = await list({
        pageSize: 5,
        paging: 'prev-next',
        after: next,
        direction: 'asc',
      });
      expect(asked.at(-1)!.window).toMatchObject({
        direction: 'asc',
        offset: 0,
        after: { id: id(2) },
      });
      expect(second.ok && second.value).toMatchObject({ total: null, hasNext: false, next: null });
    });

    it('refuses what it does not know, with the field', async () => {
      const field = async (input: Record<string, unknown>) =>
        ((await failure(input)) as { fields: readonly { path: string }[] }).fields.map(
          (one) => one.path,
        );
      expect(await field({ colour: 'red' })).toEqual(['colour']);
      // Moments no row can have, which PostgreSQL would refuse.
      expect(await field({ after: `999999999999999_${id(1)}` })).toEqual(['after']);
      expect(await field({ from: '1999-12-31T00:00:00Z' })).toEqual(['from']);
      expect(await field({ to: '+020000-01-01T00:00:00Z' })).toEqual(['to']);
      expect(await field({ view: 'x', area: 'x', module: 'x', action: 'x', actor: 'x' })).toEqual([
        'view',
        'module',
        'area',
        'action',
        'actor',
      ]);
      expect(await field({ q: 'x'.repeat(81) })).toEqual(['q']);
      expect(await field({ after: 'x' })).toEqual(['after']);
      expect(await field({ sort: 'action' })).toEqual(['sort']);
      expect(await field({ from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' })).toEqual([
        'to',
      ]);
      expect(asked).toEqual([]);
      expect(written).toEqual([]);
    });

    it('audits the reading once an hour, and shows nothing when it cannot', async () => {
      await list();
      expect(written).toEqual([{ action: 'security.audit-log.viewed', targetId: 'market' }]);
      expect(ownActs).toEqual([
        {
          actorId: ADMIN,
          action: 'security.audit-log.viewed',
          targetId: 'market',
          since: T0.subtract({ hours: 1 }),
        },
      ]);
      seen = true;
      await list();
      expect(written).toHaveLength(1);
      seen = false;
      writeFails = true;
      await expect(list()).rejects.toThrow('no write');
    });

    it('is closed to a seller and to an admin without the key', async () => {
      expect(await list({}, contextOf('seller'))).toEqual(err({ code: 'access.denied' }));
      gateAllows = false;
      expect((await list()).ok).toBe(false);
      expect(asked).toEqual([]);
    });
  });

  describe('one record', () => {
    const fieldsOf = async () => {
      const result = await view();
      if (!result.ok) throw new Error('refused');
      return new Map(result.value.fields.map((field) => [field.name, field]));
    };

    it('withholds an amount until the admin holds the key of the module', async () => {
      expect((await fieldsOf()).get('amount')).toMatchObject({
        kind: 'money',
        after: { state: 'withheld' },
      });
      heldKeys = ['wallet.credit.view'];
      expect((await fieldsOf()).get('amount')!.after).toEqual({
        state: 'value',
        value: { amount: 500, currency: 'AUD' },
      });
    });

    it('shows a declared value, tells a recorded null from a missing side, and hides the rest', async () => {
      const fields = await fieldsOf();
      expect(fields.get('reason')).toEqual({
        name: 'reason',
        kind: 'enumOf(late|broken)',
        changed: true,
        before: { state: 'absent' },
        after: { state: 'value', value: 'late' },
      });
      expect(fields.get('note')!.after).toEqual({ state: 'value', value: null });
      expect(fields.get('surprise')).toMatchObject({ kind: null, after: { state: 'hidden' } });
      expect(fields.get('sessionId')!.after).toEqual({ state: 'hidden' });
      expect([...fields.keys()]).not.toContain('stepUpSessionId');
    });

    it('says that a two-step code was given, and gives the seal and the size of the request', async () => {
      matching = 4;
      const result = await view();
      expect(result).toEqual(
        ok(
          expect.objectContaining({
            twoStep: true,
            sameRequest: 4,
            seal: { epoch: 1, chainSeq: 7, sealedAt: T0 },
          }),
        ),
      );
    });

    it('shows no value of an action that is no longer registered', async () => {
      rows = [entry({ action: 'wallet.old.thing' })];
      heldKeys = ['wallet.credit.view'];
      const fields = [...(await fieldsOf()).values()];
      expect(new Set(fields.map((field) => field.after.state))).toEqual(new Set(['hidden']));
    });

    it('audits each opened record, and answers a missing one without a row', async () => {
      await view();
      expect(written).toEqual([{ action: 'security.audit-log.entry-viewed', targetId: id(1) }]);
      expect(ownActs).toEqual([
        {
          actorId: ADMIN,
          action: 'security.audit-log.entry-viewed',
          targetId: id(1),
          since: T0.subtract({ hours: 1 }),
        },
      ]);
      seen = true;
      expect((await view()).ok).toBe(true);
      expect(written).toHaveLength(1);
      seen = false;
      const missing = err({ code: 'security.audit-entry-not-found' });
      expect(await view(id(9))).toEqual(missing);
      expect(await view('not-an-id')).toEqual(missing);
      expect(written).toHaveLength(1);
      writeFails = true;
      await expect(view()).rejects.toThrow('no write');
    });

    it('stops after the hourly limit, before it reads', async () => {
      opened = AUDIT_ENTRIES_PER_HOUR + 1;
      expect(await view()).toEqual(err({ code: 'request.throttled', retryAfterSeconds: 90 }));
      expect(units.units).toEqual([]);
    });
  });
});
