import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import {
  BusinessDetailsViewed,
  AiAccessChanged,
  SELLERS_AUDIT_ACTIONS,
  ServiceAreaNamesChanged,
} from '../../src/modules/sellers/domain/audit';
import {
  SELLER_ACTIVITY_IGNORED_KEYS,
  SELLER_ACTIVITY_TARGET_TYPES,
} from '../../src/modules/sellers/domain/seller-activity';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import {
  SubjectActivityRefusedError,
  type SubjectActivityFilter,
  type SubjectActivityReader,
} from '../../src/platform/audit/subject-activity-reader';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';

// The subject activity reader (seller page v2, phase 9) over the real audit writer on PostgreSQL,
// as the application role, for both Market fixtures: one seller's rows only, the filters, both
// orders, the count, the ids and the Market boundary; field names, never values; the refusals.

const T0 = Temporal.Instant.from('2026-12-07T01:00:00Z');
const ACCOUNT = '01928a3c-0000-7000-8000-0000000000a1' as Id<'Account'>;

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
});
afterAll(() => jest.restoreAllMocks());

describe.each(TEST_MARKETS)('the subject activity reader in market %s', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const catalogue = new AuditActionCatalogue();
  catalogue.register('sellers', SELLERS_AUDIT_ACTIONS);
  catalogue.seal();
  const audit = PersistenceModule.auditWriterFor('sellers').useFactory(
    catalogue,
    ids,
    clock,
    NO_PERMISSION_KEYS,
  ) as AuditWriter;
  const reader = PersistenceModule.subjectActivityReaderFor('sellers').useFactory(
    catalogue,
  ) as SubjectActivityReader;
  // The catalogue holds the sellers actions only: the tab's other types are not declared here.
  const TYPES = ['sellers.seller'];
  let db: Persistence;

  beforeAll(() => {
    db = createPersistence();
  });
  afterAll(async () => {
    await db.close();
  });

  const admin = (m = market) =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId: ACCOUNT,
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  const write = async (entry: Parameters<AuditWriter['record']>[1], m = market, system = false) => {
    clock.advance(Temporal.Duration.from({ seconds: 1 }));
    const done = await db.unitOfWork.run(m, async () => {
      await audit.record(system ? testCallContext(m, 'system') : admin(m), entry);
      return ok(undefined);
    });
    if (!done.ok) throw new Error('unreachable');
  };
  const minimum = (sellerId: Id<'Seller'>, from: boolean, to: boolean) =>
    AiAccessChanged.entry(sellerId, { before: { enabled: from }, after: { enabled: to } });
  const viewed = (sellerId: Id<'Seller'>) =>
    BusinessDetailsViewed.entry(sellerId, {
      after: { readKind: 'review', revisionId: ids.next<'Revision'>(), previousRevisionId: null },
    });
  const filterOf = (sellerId: string, patch: Partial<SubjectActivityFilter> = {}) => ({
    targetTypes: TYPES,
    targetId: sellerId,
    ignoreKeys: SELLER_ACTIVITY_IGNORED_KEYS,
    onlyTargetTypes: null,
    actorTypes: null,
    actionText: null,
    from: null,
    to: null,
    ...patch,
  });
  const inUnit = <T>(work: () => Promise<T>, m = market) =>
    db.unitOfWork.run(m, async () => ok(await work()), { readOnly: true });

  it('reads one seller’s rows newest first with the names of the changed fields only', async () => {
    const seller = ids.next<'Seller'>();
    const another = ids.next<'Seller'>();
    await write(minimum(seller, false, true));
    await write(minimum(another, false, true));
    await write(viewed(seller));
    await write(minimum(seller, true, true));
    await write(minimum(seller, true, false), other);

    const read = await inUnit(() =>
      reader.page(market, filterOf(seller), { key: 'occurred', direction: 'desc' }, 0, 10),
    );
    const rows = read.ok ? read.value : [];
    expect(rows.map((row) => row.action)).toEqual([
      AiAccessChanged.action,
      BusinessDetailsViewed.action,
      AiAccessChanged.action,
    ]);
    // Unchanged value: no field. A creation side names its keys, without the ignored ids.
    expect(rows.map((row) => row.fields)).toEqual([[], ['readKind'], ['enabled']]);
    expect(rows.every((row) => row.actorId === ACCOUNT && row.actorType === 'USER')).toBe(true);
    // No value of a side leaves the reader.
    expect(JSON.stringify(rows)).not.toMatch(/true|false/);

    const count = await inUnit(() => reader.count(market, filterOf(seller)));
    expect(count.ok && count.value).toBe(3);
  });

  it('filters by actor type, action text and time, sorts by action, lists ids and reads by ids', async () => {
    const seller = ids.next<'Seller'>();
    await write(minimum(seller, true, false));
    const middle = clock.now();
    await write(viewed(seller));
    await write(
      ServiceAreaNamesChanged.entry(seller, { after: { namesSet: 1, namesRestored: 0 } }),
      market,
    );

    const text = await inUnit(() =>
      reader.count(market, filterOf(seller, { actionText: 'ai-access' })),
    );
    expect(text.ok && text.value).toBe(1);
    const system = await inUnit(() =>
      reader.count(market, filterOf(seller, { actorTypes: ['SYSTEM'] })),
    );
    expect(system.ok && system.value).toBe(0);
    const later = await inUnit(() =>
      reader.count(market, filterOf(seller, { from: middle.add({ milliseconds: 1 }) })),
    );
    // The service area row's type is not one of the scope's: it is never read.
    expect(later.ok && later.value).toBe(1);

    const byAction = await inUnit(() =>
      reader.ids(market, filterOf(seller), { key: 'action', direction: 'asc' }, 10),
    );
    const listed = byAction.ok ? byAction.value : [];
    expect(listed).toHaveLength(2);
    const rows = await inUnit(() =>
      reader.byIds(market, filterOf(seller), [...listed, ids.next<'Audit'>()]),
    );
    expect(rows.ok && rows.value.map((row) => row.action).sort()).toEqual([
      AiAccessChanged.action,
      BusinessDetailsViewed.action,
    ]);
    const elsewhere = await inUnit(() => reader.byIds(other, filterOf(seller), listed), other);
    expect(elsewhere.ok && elsewhere.value).toEqual([]);
  });

  it('refuses a scope it cannot trust', async () => {
    const seller = ids.next<'Seller'>();
    const refused = async (patch: Partial<SubjectActivityFilter>) => {
      try {
        await inUnit(() => reader.count(market, filterOf(seller, patch)));
      } catch (error) {
        return error instanceof SubjectActivityRefusedError ? error.reason : 'other';
      }
      return 'none';
    };
    expect(await refused({ targetTypes: ['sellers.nothing'] })).toBe(
      'target-type-not-in-catalogue',
    );
    expect(await refused({ targetTypes: [] })).toBe('target-types-invalid');
    expect(await refused({ onlyTargetTypes: ['identity.seller-access'] })).toBe(
      'target-types-invalid',
    );
    expect(await refused({ actionText: 'rate%' })).toBe('action-text-invalid');
    expect(() => PersistenceModule.subjectActivityReaderFor('catalog')).toThrow();
  });

  it('knows every target type of the tab once the whole catalogue is registered', () => {
    expect(SELLER_ACTIVITY_TARGET_TYPES.length).toBeLessThanOrEqual(16);
  });
});
