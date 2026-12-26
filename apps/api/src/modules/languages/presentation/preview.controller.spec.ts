import { HttpException } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { RATE_LIMIT_CLASS } from '../../../platform/rate-limit/rate-limit.decorator';
import type { EndLanguagePreview } from '../application/use-cases/end-language-preview.use-case';
import type { ReadLanguagePreview } from '../application/use-cases/read-language-preview.use-case';
import type { RedeemLanguagePreview } from '../application/use-cases/redeem-language-preview.use-case';
import type { StartLanguagePreview } from '../application/use-cases/start-language-preview.use-case';
import {
  AdminLanguagePreviewController,
  AdminPanelLanguagePreviewController,
  PREVIEW_HEADER,
  PublicLanguagePreviewController,
  SellerLanguagePreviewController,
} from './preview.controller';

// The HTTP side of the staff preview (ADR-0057 decision 10): every answer is no-store with
// no-referrer, the public routes are in the public-catalogue rate-limit class, a refusal is 404
// languages.preview-invalid, and the cookie travels in a header, never a query.

const context = { market: { marketId: 'AU' }, correlationId: 'c' } as unknown as CallContext;
const EXPIRES = Temporal.Instant.from('2026-12-06T09:00:00Z');
const json = { is: () => 'application/json' } as unknown as Request;

function fakeResponse() {
  const headers = new Map<string, string>();
  const response = {
    setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
  } as unknown as Response;
  return { response, headers };
}

const fake = <T>(answer: unknown): T =>
  ({ execute: () => Promise.resolve(answer) }) as unknown as T;

describe('language preview routes', () => {
  it('puts the public routes in the public-catalogue rate-limit class', () => {
    for (const type of [
      PublicLanguagePreviewController,
      SellerLanguagePreviewController,
      AdminPanelLanguagePreviewController,
    ]) {
      expect(Reflect.getMetadata(RATE_LIMIT_CLASS.KEY, type)).toBe('public-catalogue');
    }
    expect(PREVIEW_HEADER).toBe('x-language-preview');
  });

  it('answers the started link with no-store and no-referrer', async () => {
    const controller = new AdminLanguagePreviewController(
      fake<StartLanguagePreview>(
        ok({ url: 'https://s.test/language-preview?token=x', expiresAt: EXPIRES }),
      ),
    );
    const { response, headers } = fakeResponse();
    const answer = await controller.startPreview(context, json, response, { language: 'fa' });
    expect(answer).toEqual({
      url: 'https://s.test/language-preview?token=x',
      expiresAt: '2026-12-06T09:00:00Z',
    });
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('refuses an unknown body field', async () => {
    const controller = new AdminLanguagePreviewController(fake<StartLanguagePreview>(ok({})));
    const { response } = fakeResponse();
    await expect(
      controller.startPreview(context, json, response, { language: 'fa', admin: 'x' }),
    ).rejects.toBeInstanceOf(HttpException);
  });

  it('maps a refused redeem and read to 404 languages.preview-invalid, still no-store', async () => {
    const invalid = err({ code: 'languages.preview-invalid' });
    const controller = new PublicLanguagePreviewController(
      fake<RedeemLanguagePreview>(invalid),
      fake<ReadLanguagePreview>(invalid),
      fake<EndLanguagePreview>(ok({ ended: false })),
    );
    const { response, headers } = fakeResponse();
    const redeem = controller.redeemPreview(context, json, response, { token: 'x' });
    await expect(redeem).rejects.toMatchObject({
      status: 404,
      response: { code: 'languages.preview-invalid' },
    });
    await expect(controller.readPreview(context, 'y', response)).rejects.toMatchObject({
      status: 404,
    });
    expect(headers.get('cache-control')).toBe('no-store');
    expect(headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('answers a read and an end', async () => {
    const controller = new PublicLanguagePreviewController(
      fake<RedeemLanguagePreview>(ok({ cookie: 'mlc1_x', language: 'fa', expiresAt: EXPIRES })),
      fake<ReadLanguagePreview>(
        ok({ language: 'fa', expiresAt: EXPIRES, messages: { a: 'ب' }, startedBy: 'admin-1' }),
      ),
      fake<EndLanguagePreview>(ok({ ended: true })),
    );
    const { response } = fakeResponse();
    expect(await controller.redeemPreview(context, json, response, { token: 't' })).toEqual({
      cookie: 'mlc1_x',
      language: 'fa',
      expiresAt: '2026-12-06T09:00:00Z',
    });
    expect(await controller.readPreview(context, 'mlc1_x', response)).toEqual({
      language: 'fa',
      expiresAt: '2026-12-06T09:00:00Z',
      messages: { a: 'ب' },
    });
    expect(await controller.endPreview(context, 'mlc1_x', response)).toEqual({ ended: true });
  });

  it.each([
    ['seller-panel', SellerLanguagePreviewController],
    ['admin-panel', AdminPanelLanguagePreviewController],
  ] as const)('tells the use cases the surface of the route: %s', async (surface, Controller) => {
    const inputs: unknown[] = [];
    const recording = <T>(answer: unknown): T =>
      ({
        execute: (_context: unknown, input: unknown) => {
          inputs.push(input);
          return Promise.resolve(answer);
        },
      }) as unknown as T;
    const panel = new Controller(
      recording(ok({ cookie: 'mlc1_x', language: 'fa', expiresAt: EXPIRES })),
      recording(ok({ language: 'fa', expiresAt: EXPIRES, messages: {}, startedBy: 'admin-1' })),
      recording(ok({ ended: true })),
    );
    const { response } = fakeResponse();
    await panel.redeemPreview(context, json, response, { token: 't' });
    const read = await panel.readPreview(context, 'c', response);
    // Only the admin panel can tell whether the reader is the admin who started it.
    expect(read.startedBy).toBe(surface === 'admin-panel' ? 'admin-1' : undefined);
    await panel.endPreview(context, 'c', response);
    expect(inputs).toEqual([
      { token: 't', surface },
      { cookie: 'c', surface },
      { cookie: 'c', surface },
    ]);
    await expect(
      panel.redeemPreview(context, json, response, { token: 't', surface: 'site' }),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
