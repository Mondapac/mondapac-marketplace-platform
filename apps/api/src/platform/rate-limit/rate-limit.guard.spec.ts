import type { ExecutionContext } from '@nestjs/common';
import { HttpException, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Temporal } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { Request, Response } from 'express';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  testAppConfig,
} from '../../../test/support/test-config';
import { loadMarketConfigs } from '../market-config/market-config';
import { clientAddressResolver } from '../http/client-address';
import { MarketRegistry } from '../market-config/market-registry';
import { attachMarketContext } from '../market-context/attached-market-context';
import { MemoryRateLimitCounters } from '../../../test/support/memory-rate-limit-counters';
import { RateLimit } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';

class SomeController {
  handle(this: void): void {}
}

function contextFor(request: object): ExecutionContext {
  return {
    getType: () => 'http',
    getClass: () => SomeController,
    getHandler: () => SomeController.prototype.handle,
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as unknown as ExecutionContext;
}

/**
 * A request as the middleware of `configureApp` leaves it (ADR-0037, feature off): its client
 * address resolved from the socket. The guard reads only that resolved address.
 */
function resolvedRequest(remoteAddress: string | undefined, id?: string): object {
  const request = {
    headers: {},
    rawHeaders: [],
    socket: { remoteAddress },
    originalUrl: '/test',
    url: '/test',
    ...(id === undefined ? {} : { id }),
  };
  const clock = new FixedClock(Temporal.Instant.from('2026-10-08T00:00:00Z'));
  clientAddressResolver({ trust: null, clock })(
    request as unknown as Request,
    {} as Response,
    () => undefined,
  );
  return request;
}

async function refusalOf(guard: RateLimitGuard, request: object): Promise<unknown> {
  try {
    await guard.canActivate(contextFor(request));
  } catch (error) {
    if (error instanceof HttpException)
      return { status: error.getStatus(), body: error.getResponse() };
    throw error;
  }
  return null;
}

describe('RateLimitGuard fails closed (identity design 5.2 and 6.8)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const guard = new RateLimitGuard(
    new Reflector(),
    markets,
    new MemoryRateLimitCounters(),
    testAppConfig(),
  );
  const unavailable = { status: 503, body: { statusCode: 503, code: 'access.unavailable' } };

  it('refuses a request whose socket has no address', async () => {
    const request = resolvedRequest(undefined, 'test-correlation-0001');
    attachMarketContext(request, testMarketContext('AU', 'default'));

    expect(await refusalOf(guard, request)).toEqual(unavailable);
  });

  it('refuses a market-scoped request that reached it without a Market', async () => {
    expect(await refusalOf(guard, resolvedRequest('203.0.113.7'))).toEqual(unavailable);
  });

  it('refuses a request whose address the middleware never resolved (ADR-0037)', async () => {
    const request = { socket: { remoteAddress: '203.0.113.9' } };
    attachMarketContext(request, testMarketContext('AU', 'default'));

    expect(await refusalOf(guard, request)).toEqual(unavailable);
  });

  it('refuses when the counters cannot be read or written', async () => {
    const failing = new RateLimitGuard(
      new Reflector(),
      markets,
      { consume: () => Promise.reject(new Error('connection refused')) },
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.10', 'test-correlation-0002');
    attachMarketContext(request, testMarketContext('AU', 'default'));

    expect(await refusalOf(failing, request)).toEqual(unavailable);
  });

  describe('logs why it could not decide (rate-limit.unavailable)', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    const unavailableLine = (): Record<string, unknown> => {
      const lines = warn.mock.calls
        .map(([line]) => line as Record<string, unknown>)
        .filter((line) => line.msg === 'rate-limit.unavailable');
      expect(lines).toHaveLength(1);
      return lines[0]!;
    };

    it('names the counter step and hands the store error to the log serializer', async () => {
      // A lock wait cancelled by the role's lock_timeout, as the driver adapter reports it.
      const cancelled = Object.assign(new Error('canceling statement due to lock timeout'), {
        name: 'PrismaClientKnownRequestError',
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '55P03' } } },
      });
      const failing = new RateLimitGuard(
        new Reflector(),
        markets,
        { consume: () => Promise.reject(cancelled) },
        testAppConfig(),
      );
      const request = resolvedRequest('203.0.113.12', 'test-correlation-0003');
      attachMarketContext(request, testMarketContext('AU', 'default'));

      expect(await refusalOf(failing, request)).toEqual(unavailable);
      const line = unavailableLine();
      expect(line).toMatchObject({
        limitClass: 'default',
        stage: 'counter',
        correlationId: 'test-correlation-0003',
      });
      // The error itself goes under `err`, which only the redacting serializer writes out.
      expect(line.err).toBe(cancelled);
      expect(JSON.stringify(line)).not.toContain('203.0.113');
    });

    it('names the origin step for a request with no resolved address', async () => {
      const request = { socket: { remoteAddress: '203.0.113.13' }, id: 'test-correlation-0004' };
      attachMarketContext(request, testMarketContext('AU', 'default'));

      expect(await refusalOf(guard, request)).toEqual(unavailable);
      expect(unavailableLine()).toMatchObject({ stage: 'origin' });
      expect(JSON.stringify(unavailableLine())).not.toContain('203.0.113');
    });

    it('names the market step for a request without a Market', async () => {
      expect(await refusalOf(guard, resolvedRequest('203.0.113.14'))).toEqual(unavailable);
      expect(unavailableLine()).toMatchObject({ stage: 'market', correlationId: null });
    });
  });

  it('counts the keyed hash of the origin, never the address', async () => {
    const keys: string[] = [];
    const counters = new MemoryRateLimitCounters();
    const recording = new RateLimitGuard(
      new Reflector(),
      markets,
      {
        consume: (limitClass, key) => {
          keys.push(key);
          return counters.consume(limitClass, key);
        },
      },
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.11');
    attachMarketContext(request, testMarketContext('AU', 'default'));

    await expect(recording.canActivate(contextFor(request))).resolves.toBe(true);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f]{64}$/);
    expect(keys[0]).not.toContain('203.0.113');
  });

  it('admits a request under the limit', async () => {
    const request = resolvedRequest('203.0.113.8');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));

    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});

@RateLimit('public-media')
class MediaController {
  handle(this: void): void {}
}

describe('RateLimitGuard public-media class', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const limits = markets.get(testMarketContext('ZZ', 'default').marketId).requestLimits;
  const mediaContext = (request: object): ExecutionContext =>
    ({
      ...(contextFor(request) as unknown as object),
      getClass: () => MediaController,
      getHandler: () => MediaController.prototype.handle,
    }) as unknown as ExecutionContext;

  it('has its own, higher limit and its own counter, apart from the default class', async () => {
    expect(limits.publicMediaPerMinute).toBeGreaterThan(limits.defaultPerMinute);
    const guard = new RateLimitGuard(
      new Reflector(),
      markets,
      new MemoryRateLimitCounters(),
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.50');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));

    // More photo requests than the default limit allows are admitted ...
    for (let i = 0; i < limits.defaultPerMinute + 5; i += 1) {
      await expect(guard.canActivate(mediaContext(request))).resolves.toBe(true);
    }
    // ... and the default class of the same origin is untouched by them.
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });

  it('still refuses past its own limit with 429', async () => {
    const guard = new RateLimitGuard(
      new Reflector(),
      markets,
      new MemoryRateLimitCounters(),
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.51');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));
    for (let i = 0; i < limits.publicMediaPerMinute; i += 1) {
      await guard.canActivate(mediaContext(request));
    }

    const refused = await (async () => {
      try {
        await guard.canActivate(mediaContext(request));
        return null;
      } catch (error) {
        return error instanceof HttpException ? error.getStatus() : -1;
      }
    })();
    expect(refused).toBe(429);
  });
});

@RateLimit('public-search')
class SearchController {
  handle(this: void): void {}
}

describe('RateLimitGuard public-search class (Hassan L-3)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const limits = markets.get(testMarketContext('ZZ', 'default').marketId).requestLimits;
  const searchContext = (request: object): ExecutionContext =>
    ({
      ...(contextFor(request) as unknown as object),
      getClass: () => SearchController,
      getHandler: () => SearchController.prototype.handle,
    }) as unknown as ExecutionContext;
  const statusOf = async (activation: Promise<boolean>): Promise<number> => {
    try {
      await activation;
      return 200;
    } catch (error) {
      return error instanceof HttpException ? error.getStatus() : -1;
    }
  };

  it('has its own, lower limit and its own counter, apart from the default class', async () => {
    expect(limits.publicSearchPerMinute).toBeLessThan(limits.defaultPerMinute);
    const counters = new MemoryRateLimitCounters();
    const guard = new RateLimitGuard(new Reflector(), markets, counters, testAppConfig());
    const request = resolvedRequest('203.0.113.60');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));

    for (let i = 0; i < limits.publicSearchPerMinute; i += 1) {
      await expect(guard.canActivate(searchContext(request))).resolves.toBe(true);
    }
    // The search limit is reached: the next search is refused with 429 ...
    expect(await statusOf(guard.canActivate(searchContext(request)))).toBe(429);
    // ... while the default class of the same origin is untouched by the searches.
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});

@RateLimit('public-catalogue')
class CatalogueController {
  handle(this: void): void {}
}

describe('RateLimitGuard public-catalogue class (ADR-0057 decision 10)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const limits = markets.get(testMarketContext('ZZ', 'default').marketId).requestLimits;
  const catalogueContext = (request: object): ExecutionContext =>
    ({
      ...(contextFor(request) as unknown as object),
      getClass: () => CatalogueController,
      getHandler: () => CatalogueController.prototype.handle,
    }) as unknown as ExecutionContext;

  it('has its own limit and its own counter, apart from the default class', async () => {
    expect(limits.publicCataloguePerMinute).toBeLessThan(limits.defaultPerMinute);
    const guard = new RateLimitGuard(
      new Reflector(),
      markets,
      new MemoryRateLimitCounters(),
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.70');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));

    for (let i = 0; i < limits.publicCataloguePerMinute; i += 1) {
      await expect(guard.canActivate(catalogueContext(request))).resolves.toBe(true);
    }
    const refused = await guard.canActivate(catalogueContext(request)).then(
      () => 200,
      (error: unknown) => (error instanceof HttpException ? error.getStatus() : -1),
    );
    expect(refused).toBe(429);
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});

@RateLimit('public-showcases')
class ShowcasesController {
  handle(this: void): void {}
}

describe('RateLimitGuard public-showcases class (showcases design v5, section 8)', () => {
  const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
  const limits = markets.get(testMarketContext('ZZ', 'default').marketId).requestLimits;
  const showcasesContext = (request: object): ExecutionContext =>
    ({
      ...(contextFor(request) as unknown as object),
      getClass: () => ShowcasesController,
      getHandler: () => ShowcasesController.prototype.handle,
    }) as unknown as ExecutionContext;

  it('has its own limit and its own counter, apart from the default class', async () => {
    expect(limits.publicShowcasesPerMinute).toBeLessThan(limits.defaultPerMinute);
    const guard = new RateLimitGuard(
      new Reflector(),
      markets,
      new MemoryRateLimitCounters(),
      testAppConfig(),
    );
    const request = resolvedRequest('203.0.113.71');
    attachMarketContext(request, testMarketContext('ZZ', 'default'));

    for (let i = 0; i < limits.publicShowcasesPerMinute; i += 1) {
      await expect(guard.canActivate(showcasesContext(request))).resolves.toBe(true);
    }
    const refused = await guard.canActivate(showcasesContext(request)).then(
      () => 200,
      (error: unknown) => (error instanceof HttpException ? error.getStatus() : -1),
    );
    expect(refused).toBe(429);
    await expect(guard.canActivate(contextFor(request))).resolves.toBe(true);
  });
});
