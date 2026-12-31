import { HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { RequestAuditCheck } from '../application/use-cases/request-audit-check.use-case';
import type { ViewAuditIntegrity } from '../application/use-cases/view-audit-integrity.use-case';
import { AdminAuditIntegrityController } from './audit-integrity.controller';

const context = testCallContext(testMarketContext('AU', 'default'), 'system');
const AT = Temporal.Instant.from('2026-12-31T10:00:00Z');

function controllerWith(answer: object) {
  const headers: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => (headers[name] = value),
  } as unknown as Response;
  const useCase = { execute: jest.fn().mockResolvedValue(answer) };
  const controller = new AdminAuditIntegrityController(
    useCase as unknown as ViewAuditIntegrity,
    useCase as unknown as RequestAuditCheck,
  );
  return { controller, headers, response };
}

describe('audit integrity routes', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('answers the state with instants as text and is never cached', async () => {
    const last = { id: 'run', startedAt: AT, finishedAt: null, state: 'running' };
    const value = {
      state: 'never',
      last,
      lastComplete: null,
      lastCompleteFull: null,
      openRequest: { requestedBy: 'admin', requestedAt: AT },
      nextRequestAt: AT,
      openFindings: { s1: 0, s2: 0, s3: 0 },
      foundByCheck: false,
      overdue: true,
      sealing: { state: 'behind', lastSealedAt: null, waiting: 2, oldestWaitingAt: AT },
      outsideCopy: { state: 'matches', lastComparedAt: AT },
    };
    const { controller, headers, response } = controllerWith({ ok: true, value });
    const text = '2026-12-31T10:00:00Z';
    expect(await controller.get(context, response)).toEqual({
      ...value,
      last: { ...last, startedAt: text },
      openRequest: { requestedBy: 'admin', requestedAt: text },
      nextRequestAt: text,
      sealing: { ...value.sealing, oldestWaitingAt: text },
      outsideCopy: { state: 'matches', lastComparedAt: text },
    });
    expect(headers).toEqual({ 'Cache-Control': 'no-store' });
  });

  it.each([
    [{ code: 'access.denied' }, 403, undefined],
    [{ code: 'security.audit-check-open' }, 409, undefined],
    [{ code: 'request.throttled', retryAfterSeconds: 90 }, 429, '90'],
  ])('answers %j of a request with %i', async (error, status, retryAfter) => {
    const { controller, headers, response } = controllerWith({ ok: false, error });
    const failure: unknown = await controller.request(context, response).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(HttpException);
    expect((failure as HttpException).getStatus()).toBe(status);
    expect((failure as HttpException).getResponse()).toMatchObject({ code: error.code });
    expect(headers['Retry-After']).toBe(retryAfter);
  });
});
