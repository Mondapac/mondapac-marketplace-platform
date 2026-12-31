import { PassThrough } from 'node:stream';
import { HttpException, Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { ExportAuditLog } from '../application/use-cases/export-audit-log.use-case';
import type { ListAuditLogChoices } from '../application/use-cases/list-audit-log-choices.use-case';
import type { ListAuditLog } from '../application/use-cases/list-audit-log.use-case';
import type { ViewAuditLogEntry } from '../application/use-cases/view-audit-log-entry.use-case';
import { AdminAuditLogController } from './audit-log.controller';

const market = testMarketContext('AU', 'default');
const context = testCallContext(market, 'system');
const refused = (error: object) => ({ execute: jest.fn().mockResolvedValue({ ok: false, error }) });

function controllerWith(answers: {
  list?: object;
  view?: object;
  choices?: object;
  file?: object;
}) {
  const headers: Record<string, string> = {};
  const response = {
    setHeader: (name: string, value: string) => (headers[name] = value),
  } as unknown as Response;
  const controller = new AdminAuditLogController(
    answers.list as ListAuditLog,
    answers.view as ViewAuditLogEntry,
    answers.choices as ListAuditLogChoices,
    answers.file as ExportAuditLog,
  );
  return { controller, headers, response };
}

async function failureOf(work: Promise<unknown>): Promise<{ status: number; body: unknown }> {
  try {
    await work;
  } catch (error) {
    if (error instanceof HttpException) {
      return { status: error.getStatus(), body: error.getResponse() };
    }
    throw error;
  }
  throw new Error('The route answered.');
}

describe('audit log routes', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => {
    logged = jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  it('gives the paging as numbers, refuses a bad query and is never cached', async () => {
    const list = refused({ code: 'validation.failed', fields: [{ path: 'page', code: 'range' }] });
    const { controller, headers, response } = controllerWith({ list });

    const failure = await failureOf(
      controller.getList(context, { page: '2', pageSize: 'all', q: 'refund' }, response),
    );

    expect(list.execute).toHaveBeenCalledWith(context, { page: 2, pageSize: -1, q: 'refund' });
    expect(failure).toEqual({
      status: 400,
      body: {
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'page', code: 'range' }] },
      },
    });
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it('answers the choices of the filters, never cached, and refuses without the key', async () => {
    const value = {
      modules: ['sellers'],
      areas: ['sellers'],
      actions: [
        {
          action: 'sellers.seller.approved',
          label: 'Approved a seller',
          module: 'sellers',
          area: 'sellers',
          kind: 'change',
        },
      ],
      targetTypes: ['sellers.seller'],
    };
    const choices = { execute: jest.fn().mockResolvedValue({ ok: true, value }) };
    const { controller, headers, response } = controllerWith({ choices });
    expect(await controller.getFilters(context, response)).toEqual(value);
    expect(headers['Cache-Control']).toBe('no-store');

    const denied = controllerWith({ choices: refused({ code: 'access.denied' }) });
    expect((await failureOf(denied.controller.getFilters(context, denied.response))).status).toBe(
      403,
    );
  });

  it.each([
    ['security.audit-entry-not-found', 404],
    ['access.denied', 403],
  ])('answers %s of a record with %i', async (code, status) => {
    const { controller, headers, response } = controllerWith({ view: refused({ code }) });

    expect(await failureOf(controller.getEntry(context, 'x', response))).toEqual({
      status,
      body: { statusCode: status, code },
    });
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it('says when an admin who opened too many records may go on', async () => {
    const view = refused({ code: 'request.throttled', retryAfterSeconds: 90 });
    const { controller, headers, response } = controllerWith({ view });

    const failure = await failureOf(controller.getEntry(context, 'x', response));

    expect(failure.status).toBe(429);
    expect(failure.body).toMatchObject({ code: 'request.throttled' });
    expect(headers['Retry-After']).toBe('90');
  });

  const request = { is: () => 'application/json' } as unknown as Request;

  it.each([
    [{ code: 'batch.too-large', max: 10_000 }, 413, { max: 10_000 }],
    [
      { code: 'second-factor.required', actionKey: 'security.audit-log.export' },
      403,
      { actionKey: 'security.audit-log.export' },
    ],
    [{ code: 'security.names-unavailable' }, 503, undefined],
    [{ code: 'security.audit-entry-not-found' }, 404, undefined],
  ])('answers %j of a file with %i, never cached', async (error, status, details) => {
    const { controller, headers, response } = controllerWith({ file: refused(error) });
    const failure = await failureOf(controller.download(context, request, response, {}));
    expect(failure.status).toBe(status);
    expect(failure.body).toMatchObject({ code: error.code, ...(details && { details }) });
    expect(headers['Cache-Control']).toBe('no-store');
  });

  it.each([[false], [true]])('sends the file as an attachment (broken off: %s)', async (breaks) => {
    async function* chunks() {
      yield await Promise.resolve('When\r\n');
      if (breaks) throw new Error('names unavailable');
    }
    const value = {
      filename: 'activity-2026-12-20.csv',
      contentType: 'text/csv',
      chunks: chunks(),
    };
    const { controller, headers } = controllerWith({
      file: { execute: jest.fn().mockResolvedValue({ ok: true, value }) },
    });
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
      'Content-Disposition': 'attachment; filename="activity-2026-12-20.csv"',
      'X-Content-Type-Options': 'nosniff',
    });
    // A file that broke off never ends as if it were whole.
    expect(response.writableFinished).toBe(!breaks);
    if (!breaks) expect(sent).toBe('When\r\n');
  });

  it('takes a closed body: another key never reaches the use case', async () => {
    const file = refused({ code: 'access.denied' });
    const { controller, response } = controllerWith({ file });
    const failure = await failureOf(
      controller.download(context, request, response, { sellerId: 'x' }),
    );
    expect(failure.status).toBe(400);
    expect(file.execute).not.toHaveBeenCalled();
  });

  it('logs the outcome, never what was searched', async () => {
    const { controller, response } = controllerWith({ list: refused({ code: 'access.denied' }) });

    await failureOf(controller.getList(context, { q: 'secret words' }, response));

    expect(JSON.stringify(logged.mock.calls)).not.toContain('secret');
  });
});
