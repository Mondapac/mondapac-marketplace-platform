import { Logger } from '@nestjs/common';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { AuditTargetNames, type AuditTargetNamer } from './audit-target-names';

const A = '01990000-0000-7000-8000-0000000000a1';
const B = '01990000-0000-7000-8000-0000000000b2';
const market = testMarketContext('AU', 'default');
const context = testCallContext(market, 'system');
const namer = (extra: Partial<AuditTargetNamer> = {}): AuditTargetNamer => ({
  targetTypes: ['sellers.seller'],
  namesOf: () => Promise.resolve(new Map([[A, 'Green Shop']])),
  ...extra,
});

describe('the names of audit targets', () => {
  let warn: jest.SpyInstance;
  beforeEach(() => {
    warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  it('names what the module names, and leaves the rest unnamed alike', async () => {
    const names = new AuditTargetNames();
    names.register('sellers', namer());
    const found = await names.namesOf(context, [
      { targetType: 'sellers.seller', targetId: A },
      { targetType: 'sellers.seller', targetId: B },
      { targetType: 'wallet.credit', targetId: A },
      { targetType: 'sellers.seller', targetId: 'market' },
    ]);
    expect([...found]).toEqual([[`sellers.seller ${A}`, 'Green Shop']]);
  });

  it('asks each id once, in batches of 100, with the context of the caller', async () => {
    const asked: number[] = [];
    const names = new AuditTargetNames();
    names.register(
      'sellers',
      namer({
        namesOf: (given, _type, ids) => {
          expect(given).toBe(context);
          asked.push(ids.length);
          return Promise.resolve(new Map());
        },
      }),
    );
    const targets = Array.from({ length: 150 }, (_, n) => ({
      targetType: 'sellers.seller',
      targetId: `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`,
    }));
    await names.namesOf(context, [...targets, ...targets]);
    expect(asked).toEqual([100, 50]);
  });

  it('opens the page when a module fails or is slow, and logs no id or name', async () => {
    const names = new AuditTargetNames();
    names.register('sellers', namer({ namesOf: () => Promise.reject(new Error(`no ${A}`)) }));
    names.register(
      'ordering',
      namer({ targetTypes: ['ordering.order'], namesOf: () => new Promise(() => undefined) }),
    );
    const found = await names.namesOf(
      context,
      [
        { targetType: 'sellers.seller', targetId: A },
        { targetType: 'ordering.order', targetId: B },
      ],
      20,
    );
    expect(found.size).toBe(0);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(A);
  });

  it('finds a record by its number, and answers null for a failure or something that is no id', async () => {
    const names = new AuditTargetNames();
    names.register('sellers', namer({ find: () => Promise.reject(new Error('down')) }));
    names.register(
      'ordering',
      namer({
        targetTypes: ['ordering.order'],
        find: (_context, text) => Promise.resolve(text === 'MP-1' ? B : 'not an id'),
      }),
    );
    expect(await names.find(context, 'MP-1')).toBe(B);
    expect(await names.find(context, 'MP-2')).toBeNull();
  });

  it('stops waiting for a module that does not answer', async () => {
    const names = new AuditTargetNames();
    names.register('sellers', namer({ find: () => new Promise(() => undefined) }));
    expect(await names.find(context, 'MP-1', 5)).toBeNull();
  });

  it('refuses a type of another module, a type named twice, and a late registration', () => {
    const names = new AuditTargetNames();
    expect(() => names.register('wallet', namer())).toThrow('starts with its owner');
    names.register('sellers', namer());
    expect(() => names.register('sellers', namer())).toThrow('named twice');
    names.onApplicationBootstrap();
    expect(() => names.register('sellers', namer())).toThrow('sealed');
  });
});
