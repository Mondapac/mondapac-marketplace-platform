import { PassThrough } from 'node:stream';
import { HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { ExportAuditChecks } from '../application/use-cases/export-audit-checks.use-case';
import type { QueryAuditChecks } from '../application/use-cases/query-audit-checks.use-case';
import type { ViewAuditCheck } from '../application/use-cases/view-audit-check.use-case';
import { AdminAuditChecksController } from './audit-checks.controller';

const context = testCallContext(testMarketContext('AU', 'default'), 'system');
const AT = Temporal.Instant.from('2026-12-31T10:00:00Z');
const TEXT = '2026-12-31T10:00:00Z';
const request = { is: () => 'application/json' } as unknown as Request;
const answers = (value: object) => ({ execute: jest.fn().mockResolvedValue({ ok: true, value }) });
const refused = (error: object) => ({ execute: jest.fn().mockResolvedValue({ ok: false, error }) });

function controllerWith(useCase: object) {
  const headers: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => (headers[name] = value),
  } as unknown as Response;
  const controller = new AdminAuditChecksController(
    useCase as QueryAuditChecks,
    useCase as ViewAuditCheck,
    useCase as ExportAuditChecks,
  );
  return { controller, headers, response };
}

async function failureOf(work: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  const error: unknown = await work.then(
    () => new Error('The route answered.'),
    (reason: unknown) => reason,
  );
  if (!(error instanceof HttpException)) throw error;
  return { status: error.getStatus(), body: error.getResponse() };
}

const item = {
  id: 'run',
  kind: 'full',
  trigger: 'request',
  requestedBy: 'admin',
  requestedByName: 'Sara',
  startedAt: AT,
  finishedAt: null,
  state: 'running',
  result: 'running',
  sealsChecked: null,
  findings: null,
  anchors: null,
};

describe('routes of the audit checks', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation());
  afterEach(() => jest.restoreAllMocks());

  it('answers a page with instants as text, asks with numbers and is never cached', async () => {
    const page = { total: 1, page: 2, pageSize: 25, paging: 'pages', hasNext: false };
    const list = answers({ items: [item], ...page });
    const { controller, headers, response } = controllerWith(list);
    expect(await controller.list(context, { page: '2', view: 'problems' }, response)).toEqual({
      ...page,
      items: [{ ...item, startedAt: TEXT }],
    });
    expect(list.execute).toHaveBeenCalledWith(context, { page: 2, view: 'problems' });
    expect(headers).toEqual({ 'Cache-Control': 'no-store' });
  });

  it('answers one check with its findings, the numbers of records as text', async () => {
    const finding = {
      id: 'finding',
      type: 'row-mismatch',
      severity: 's1',
      chainSeq: 9_007_199_254_740_993n,
      auditLogId: 'row',
      open: true,
      foundHere: false,
      firstSeenAt: AT,
      lastSeenAt: AT,
      alertId: null,
    };
    const { controller, headers, response } = controllerWith(
      answers({ ...item, fromSeq: 1n, pinnedHead: null, found: [finding], foundTotal: 1 }),
    );
    expect(await controller.one(context, 'run', response)).toEqual({
      ...item,
      startedAt: TEXT,
      fromSeq: '1',
      pinnedHead: null,
      found: [{ ...finding, chainSeq: '9007199254740993', firstSeenAt: TEXT, lastSeenAt: TEXT }],
      foundTotal: 1,
    });
    expect(headers).toEqual({ 'Cache-Control': 'no-store' });
  });

  it.each([
    [{ code: 'security.audit-check-not-found' }, 404],
    [{ code: 'access.denied' }, 403],
    [{ code: 'security.names-unavailable' }, 503],
  ])('answers %j with %i', async (error, status) => {
    const { controller, response } = controllerWith(refused(error));
    expect(await failureOf(controller.one(context, 'run', response))).toMatchObject({
      status,
      body: { code: error.code },
    });
    expect((await failureOf(controller.list(context, {}, response))).status).toBe(status);
  });

  it.each([
    [{ code: 'batch.too-large', max: 10_000 }, 413, { max: 10_000 }],
    [
      { code: 'second-factor.required', actionKey: 'security.audit-integrity.export' },
      403,
      { actionKey: 'security.audit-integrity.export' },
    ],
    [{ code: 'security.audit-check-not-found' }, 404, undefined],
  ])('answers %j of a file with %i, never cached', async (error, status, details) => {
    const { controller, headers, response } = controllerWith(refused(error));
    const failure = await failureOf(controller.download(context, request, response, {}));
    expect(failure.status).toBe(status);
    expect(failure.body).toMatchObject({ code: error.code, ...(details && { details }) });
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it('takes a closed body: another key never reaches the use case', async () => {
    const file = refused({ code: 'access.denied' });
    const { controller, response } = controllerWith(file);
    const failure = await failureOf(
      controller.download(context, request, response, { sellerId: 'x' }),
    );
    expect(failure.status).toBe(400);
    expect(file.execute).not.toHaveBeenCalled();
  });

  it.each([[false], [true]])('sends the file as an attachment (broken off: %s)', async (breaks) => {
    async function* chunks() {
      yield await Promise.resolve('Started\r\n');
      if (breaks) throw new Error('gone');
    }
    const { controller, headers } = controllerWith(
      answers({ filename: 'audit-checks.csv', contentType: 'text/csv', chunks: chunks() }),
    );
    const response = Object.assign(new PassThrough(), {
      setHeader: (name: string, text: string) => (headers[name] = text),
      status: jest.fn(),
    });
    let sent = '';
    response.on('data', (chunk: Buffer) => (sent += chunk.toString()));
    const closed = new Promise((resolve) => response.once('close', resolve));
    await controller.download(context, request, response as unknown as Response, {});
    await closed;
    expect(headers).toMatchObject({
      'Cache-Control': 'no-store',
      'Content-Type': 'text/csv',
      'Content-Disposition': 'attachment; filename="audit-checks.csv"',
      'X-Content-Type-Options': 'nosniff',
    });
    // A file that broke off never ends as if it were whole.
    expect(response.writableFinished).toBe(!breaks);
    if (!breaks) expect(sent).toBe('Started\r\n');
  });
});
