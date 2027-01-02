import { ok } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CarrierGateway } from '../application/ports/carrier-gateway';
import { SwitchedCarrier } from './switched-carrier';

// A courier behind the admin's switch (Connections PR 6b).

describe.each(['AU', 'ZZ'])('SwitchedCarrier in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const inner = {
    fleet: 'zoom2u',
    capabilities: jest.fn(() => ({ fleet: 'zoom2u' })),
    reachable: jest.fn(() => true),
    dedupes: jest.fn(() => true),
    quote: jest.fn(() => Promise.resolve(ok('quoted'))),
    book: jest.fn(() => Promise.resolve(ok('booked'))),
    cancel: jest.fn(() => Promise.resolve(ok('cancelled'))),
    status: jest.fn(() => Promise.resolve(ok('read'))),
  };
  let on: boolean;
  const carrier = new SwitchedCarrier(inner as unknown as CarrierGateway, () => on);
  const request = {} as never;
  beforeEach(() => jest.clearAllMocks());

  it('is the courier itself while it is on', async () => {
    on = true;
    expect(carrier.fleet).toBe('zoom2u');
    expect(carrier.capabilities(market)).toEqual({ fleet: 'zoom2u' });
    expect(await carrier.quote(market, request)).toEqual(ok('quoted'));
    expect(await carrier.book(market, request)).toEqual(ok('booked'));
  });

  it('gets no new order while it is off, and its deliveries are still followed', async () => {
    on = false;
    const off = { ok: false, error: { code: 'carrier.not-configured' } };
    expect(carrier.capabilities(market)).toBeNull();
    expect(await carrier.quote(market, request)).toEqual(off);
    expect(await carrier.book(market, request)).toEqual(off);
    expect(inner.quote).not.toHaveBeenCalled();
    expect(inner.book).not.toHaveBeenCalled();
    expect(carrier.reachable(market)).toBe(true);
    expect(carrier.dedupes(market)).toBe(true);
    expect(await carrier.cancel(market, 'ref')).toEqual(ok('cancelled'));
    expect(await carrier.status(market, 'ref')).toEqual(ok('read'));
  });

  it('has the ready signal only when its courier has it, also while it is off', async () => {
    on = false;
    expect(carrier.ready).toBeUndefined();
    const ready = jest.fn(() => Promise.resolve(ok('recorded')));
    const signals = new SwitchedCarrier({ ...inner, ready } as unknown as CarrierGateway, () => on);
    expect(await signals.ready?.(market, 'ref')).toEqual(ok('recorded'));
  });

  it('tells the charges only of a courier that has them, also while it is off', async () => {
    on = false;
    expect(carrier.charges).toBeUndefined();
    const charges = jest.fn(() => Promise.resolve(ok('page')));
    const told = new SwitchedCarrier({ ...inner, charges } as unknown as CarrierGateway, () => on);
    const from = { recordedFrom: null, after: 'x' };
    expect(await told.charges?.(market, from)).toEqual(ok('page'));
    expect(charges).toHaveBeenCalledWith(market, from);
  });
});
