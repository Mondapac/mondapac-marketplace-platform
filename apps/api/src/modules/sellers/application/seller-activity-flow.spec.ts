import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { AuthorisationCheck } from '../../../platform/authz';
import type { ChangeActorSource } from '../../../platform/audit/change-trail';
import { RARE_SELLER_FIELDS } from '../../../platform/audit/audit-log-reader';
import {
  changedFieldNames,
  type SubjectActivityFilter,
  type SubjectActivityReader,
  type SubjectActivityRow,
  type SubjectActivityScope,
  type SubjectActivitySort,
} from '../../../platform/audit/subject-activity-reader';
import type { SheetWriter } from '../../../platform/list-export';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  SELLER_ACTIVITY_AREAS,
  SELLER_ACTIVITY_NAMED_IN,
  SELLER_ACTIVITY_SIDE_TYPES,
  SELLER_ACTIVITY_TARGET_TYPES,
} from '../domain/seller-activity';
import type { SellerFileRepository } from './ports/seller-file.repository';
import {
  exportSellerActivity,
  listSellerActivity,
  type SellerActivityDependencies,
} from './seller-activity-flow';

const SELLER = '01928a3c-0000-7000-8000-00000000c001' as Id<'Seller'>;
const ADMIN = '01928a3c-0000-7000-8000-0000000000a1';
const MEMBER = '01928a3c-0000-7000-8000-0000000000b1';
const T0 = Temporal.Instant.from('2026-12-07T01:00:00Z');

const row = (n: number, patch: Partial<SubjectActivityRow> = {}): SubjectActivityRow => ({
  id: `01928a3c-0000-7000-8000-${String(n).padStart(12, '0')}`,
  occurredAt: T0.add({ minutes: n }),
  actorType: 'USER',
  actorId: ADMIN,
  actingAsId: null,
  action: 'commission-payouts.commission-rate.set',
  targetType: 'commission-payouts.seller-commission-rate',
  fields: ['rateBps'],
  ...patch,
});

/** A reader over an array, applying the filter the way the SQL does. */
class FakeReader implements SubjectActivityReader {
  readonly filters: SubjectActivityFilter[] = [];
  constructor(readonly rows: SubjectActivityRow[]) {}
  #match(filter: SubjectActivityFilter) {
    const types = filter.onlyTargetTypes ?? [...filter.targetTypes, ...filter.sideTargetTypes];
    return this.rows.filter(
      (entry) =>
        filter.targetId === SELLER &&
        types.includes(entry.targetType) &&
        (filter.actorTypes === null || filter.actorTypes.includes(entry.actorType)) &&
        (filter.actionText === null || entry.action.includes(filter.actionText)),
    );
  }
  #sorted(rows: SubjectActivityRow[], sort: SubjectActivitySort) {
    const sign = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) =>
      sort.key === 'action'
        ? sign * a.action.localeCompare(b.action)
        : sign * Temporal.Instant.compare(a.occurredAt, b.occurredAt),
    );
  }
  page(_m: MarketContext, f: SubjectActivityFilter, s: SubjectActivitySort, o: number, l: number) {
    this.filters.push(f);
    return Promise.resolve(this.#sorted(this.#match(f), s).slice(o, o + l));
  }
  count(_m: MarketContext, f: SubjectActivityFilter) {
    return Promise.resolve(this.#match(f).length);
  }
  ids(_m: MarketContext, f: SubjectActivityFilter, s: SubjectActivitySort, max: number) {
    return Promise.resolve(
      this.#sorted(this.#match(f), s)
        .slice(0, max)
        .map((entry) => entry.id),
    );
  }
  byIds(_m: MarketContext, scope: SubjectActivityScope, ids: readonly string[]) {
    const types = [...scope.targetTypes, ...scope.sideTargetTypes];
    return Promise.resolve(
      this.rows.filter((entry) => ids.includes(entry.id) && types.includes(entry.targetType)),
    );
  }
}

describe.each(['AU', 'ZZ'])('the seller Activity list in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const admin: CallContext = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ADMIN as Id<'Account'>,
      sessionId: '01928a3c-0000-7000-8000-0000000000e1' as Id<'Session'>,
      sellerId: null,
    }),
  );
  const recorded: AuditEntry[] = [];
  const depsOf = (
    rows: SubjectActivityRow[],
    actors?: ChangeActorSource,
    /** The caller also holds `security.audit-log.view`; an error is a check that fails. */
    auditLog: boolean | Error = false,
  ): SellerActivityDependencies & { activity: FakeReader } => ({
    unitOfWork: {
      run: (_m: MarketContext, work: () => unknown) => Promise.resolve(work()),
    } as unknown as UnitOfWork,
    files: {
      existingIds: (_m: MarketContext, ids: readonly Id<'Seller'>[]) =>
        Promise.resolve(new Set(ids.filter((id) => id === SELLER))),
    } as unknown as SellerFileRepository,
    activity: new FakeReader(rows),
    actors: actors ?? {
      labelsOf: () =>
        Promise.resolve(new Map([[ADMIN, { kind: 'member' as const, displayName: 'Dana Admin' }]])),
    },
    authorisation: {
      check: (_c, access) => {
        expect(access.rule).toEqual({ kind: 'permissions', allOf: ['security.audit-log.view'] });
        if (auditLog instanceof Error) return Promise.reject(auditLog);
        return Promise.resolve(
          (auditLog
            ? { allowed: true }
            : { allowed: false, reason: 'permission-missing' }) as Awaited<
            ReturnType<AuthorisationCheck['check']>
          >,
        );
      },
    },
    audit: {
      record: (_c: CallContext, entry: AuditEntry) => {
        recorded.push(entry);
        return Promise.resolve();
      },
    },
    sheetWriter: {} as SheetWriter,
    clock: { now: () => T0 },
  });

  it('lists newest first with a total, names admins only and counts each view', async () => {
    const deps = depsOf([
      row(1),
      row(2, {
        actorId: MEMBER,
        action: 'sellers.minimum-order.changed',
        targetType: 'sellers.seller',
      }),
      row(3, {
        actorType: 'SYSTEM',
        actorId: null,
        action: 'identity.seller-access.suspended',
        targetType: 'identity.seller-access',
      }),
      row(4, { actingAsId: SELLER }),
    ]);
    const result = await listSellerActivity(deps, admin, { sellerId: SELLER, paging: 'pages' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const page = result.value;
    expect(page.total).toBe(4);
    expect(page.items.map((item) => item.id)).toEqual([row(4).id, row(3).id, row(2).id, row(1).id]);
    expect(page.items[0]).toMatchObject({
      actor: { kind: 'staff', name: 'Dana Admin' },
      actingAs: true,
      area: 'money',
      fields: ['rateBps'],
    });
    expect(page.items[1]!.actor).toEqual({ kind: 'system', name: null });
    expect(page.items[2]!.actor).toEqual({ kind: 'person', name: null });
    expect(page.counts).toEqual({ all: 4, people: 3, system: 1 });
    // The reader is always asked for this seller's target types, never another's.
    expect(deps.activity.filters[0]!.targetTypes).toEqual(SELLER_ACTIVITY_TARGET_TYPES);
  });

  it('shows the rows that only name the seller to an admin who may see the audit log', async () => {
    const hold = row(2, {
      action: 'commission-payouts.payout-hold.place',
      targetType: 'commission-payouts.payout-hold',
    });
    const promotion = row(3, {
      action: 'promotions.promotion.created',
      targetType: 'promotions.promotion',
    });
    const rows = [row(1), hold, promotion];
    const input = { sellerId: SELLER, paging: 'pages' };

    const wide = depsOf(rows, undefined, true);
    const all = await listSellerActivity(wide, admin, input);
    expect(all.ok && all.value.items.map(({ id, area }) => [id, area])).toEqual([
      [promotion.id, 'marketing'],
      [hold.id, 'money'],
      [row(1).id, 'money'],
    ]);
    expect(all.ok && all.value.counts.all).toBe(3);
    expect(wide.activity.filters[0]!.sideTargetTypes).toEqual(SELLER_ACTIVITY_SIDE_TYPES);
    const money = await listSellerActivity(wide, admin, { ...input, area: 'money' });
    expect(money.ok && money.value.total).toBe(2);
    expect(wide.activity.filters.at(-1)!.onlyTargetTypes).toEqual([
      ...SELLER_ACTIVITY_AREAS.money,
      ...SELLER_ACTIVITY_NAMED_IN.money,
    ]);

    // Without the key, and when the check fails: only the seller's own rows, in the file too.
    for (const denied of [false, new Error('identity is away')]) {
      const deps = depsOf(rows, undefined, denied);
      const own = await listSellerActivity(deps, admin, input);
      expect(own.ok && [own.value.total, own.value.counts.all]).toEqual([1, 1]);
      expect(deps.activity.filters[0]!.sideTargetTypes).toEqual([]);
      expect(await listSellerActivity(deps, admin, { ...input, area: 'marketing' })).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'area', code: 'value' }] },
      });
      expect(
        await exportSellerActivity(deps, admin, { sellerId: SELLER, format: 'csv', ids: hold.id }),
      ).toMatchObject({ error: { code: 'sellers.activity-row-not-found' } });
    }
  });

  it('narrows by view, area and the search text, and pages with Previous and next', async () => {
    const rows = [1, 2, 3].map((n) => row(n));
    rows.push(
      row(9, {
        action: 'shipping.seller-delivery-methods.set',
        targetType: 'shipping.seller-delivery-methods',
      }),
    );
    const deps = depsOf(rows);
    const area = await listSellerActivity(deps, admin, { sellerId: SELLER, area: 'delivery' });
    expect(area.ok && area.value.items.map((item) => item.area)).toEqual(['delivery']);
    expect(deps.activity.filters.at(-1)!.onlyTargetTypes).toEqual(SELLER_ACTIVITY_AREAS.delivery);
    const search = await listSellerActivity(deps, admin, {
      sellerId: SELLER,
      q: 'Commission Rate',
    });
    expect(deps.activity.filters.at(-1)!.actionText).toBe('commission-rate');
    expect(search.ok && search.value.items).toHaveLength(3);
    const people = await listSellerActivity(deps, admin, {
      sellerId: SELLER,
      view: 'system',
    });
    expect(people.ok && people.value.items).toHaveLength(0);
    const paged = await listSellerActivity(deps, admin, {
      sellerId: SELLER,
      paging: 'prev-next',
      pageSize: 2,
    });
    expect(paged.ok && paged.value).toMatchObject({ total: null, hasNext: true });
    expect(paged.ok && paged.value.items).toHaveLength(2);
  });

  it('opens with nobody named when identity cannot answer', async () => {
    const deps = depsOf([row(1)], {
      labelsOf: () => Promise.reject(new Error('down')),
    });
    const result = await listSellerActivity(deps, admin, { sellerId: SELLER });
    expect(result.ok && result.value.items[0]!.actor).toEqual({ kind: 'person', name: null });
  });

  it('refuses an unknown key, a bad view, a search with other characters and a non-admin', async () => {
    const deps = depsOf([]);
    for (const input of [
      { sellerId: SELLER, other: 'x' },
      { sellerId: SELLER, view: 'mine' },
      { sellerId: SELLER, q: 'rate%' },
      { sellerId: SELLER, sort: 'who' },
      { sellerId: SELLER, from: '2026-12-02T00:00:00Z', to: '2026-12-01T00:00:00Z' },
      { sellerId: SELLER, from: '0000-06-01T00:00:00Z' },
      { sellerId: SELLER, to: '9999-12-31T23:59:59-10:00' },
    ]) {
      const result = await listSellerActivity(deps, admin, input);
      expect(!result.ok && result.error.code).toBe('validation.failed');
    }
    const missing = await listSellerActivity(deps, admin, {
      sellerId: '01928a3c-0000-7000-8000-00000000c999',
    });
    expect(!missing.ok && missing.error.code).toBe('file.not-found');
    const system = await listSellerActivity(deps, testCallContext(market, 'system'), {
      sellerId: SELLER,
    });
    expect(!system.ok && system.error.code).toBe('access.denied');
  });

  it('exports chosen rows only when every one is the seller’s, and audits the download', async () => {
    const deps = { ...depsOf([row(1), row(2)]), sheetWriter: undefined as unknown as SheetWriter };
    const foreign = await exportSellerActivity(deps, admin, {
      sellerId: SELLER,
      ids: `${row(1).id},01928a3c-0000-7000-8000-00000000ffff`,
    });
    expect(!foreign.ok && foreign.error.code).toBe('sellers.activity-row-not-found');
    recorded.length = 0;
    const file = await exportSellerActivity(deps, admin, {
      sellerId: SELLER,
      ids: row(1).id,
      columns: 'area,row-id',
    });
    expect(file.ok).toBe(true);
    if (!file.ok) return;
    expect(file.value.filename).toMatch(/^seller-activity-2026-12-07\.csv$/);
    const lines: string[] = [];
    for await (const chunk of file.value.chunks) lines.push(String(chunk));
    const text = lines.join('');
    expect(text).toContain('When,Who,Action,Fields changed,Area,Row ID');
    expect(text).toContain("Dana Admin,Changed a seller's commission,rateBps,Money");
    expect(recorded).toHaveLength(1);
    expect(recorded[0]).toMatchObject({ after: { format: 'csv', selection: 'ids', rowCount: 1 } });
  });

  it('names changed fields only, never a value', () => {
    const ignore = new Set(['version']);
    expect(
      changedFieldNames({ rateBps: 800, version: 1 }, { rateBps: 900, version: 2 }, ignore),
    ).toEqual(['rateBps']);
    expect(changedFieldNames(null, { plan: 'basic', note: 'x' }, ignore)).toEqual(['note', 'plan']);
    expect(changedFieldNames({ on: true }, { on: true, extra: 1 }, ignore)).toEqual(['extra']);
    expect(changedFieldNames({ list: [1, 2] }, { list: [1, 2] }, ignore)).toEqual([]);
  });
});

describe('the target types of the Activity tab', () => {
  it('are each declared by an action of the audit catalogue snapshot, keyed by an id', () => {
    const snapshot = JSON.parse(
      readFileSync(
        join(__dirname, '../../../../test/contracts/audit-action-catalogue.snapshot.json'),
        'utf8',
      ),
    ) as {
      targetType: string;
      targetId: string;
      before: object | null;
      after: object | null;
    }[];
    for (const type of SELLER_ACTIVITY_TARGET_TYPES) {
      const actions = snapshot.filter((entry) => entry.targetType === type);
      expect({ type, declared: actions.length > 0 }).toEqual({ type, declared: true });
      expect(actions.every((entry) => entry.targetId === 'id')).toBe(true);
    }
    // A type with a row that names a seller in a side is on one of the two lists, and none is on both.
    const naming = snapshot
      .filter(({ before, after }) =>
        ['sellerId', ...RARE_SELLER_FIELDS].some(
          (name) => name in (before ?? {}) || name in (after ?? {}),
        ),
      )
      .map((entry) => entry.targetType);
    expect([...SELLER_ACTIVITY_SIDE_TYPES].sort()).toEqual(
      [...new Set(naming)].filter((type) => !SELLER_ACTIVITY_TARGET_TYPES.includes(type)).sort(),
    );
  });
});
