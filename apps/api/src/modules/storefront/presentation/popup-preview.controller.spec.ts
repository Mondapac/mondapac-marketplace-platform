import type { HttpException } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { Request, Response } from 'express';
import {
  AdminPopupPreviewController,
  PublicPopupPreviewController,
} from './popup-preview.controller';

// The two popup preview routes (popup upgrade PR 2.3): the unsaved form and a saved version go to
// their own use case (each has its own permission) and never together; the site's read takes the
// token, the language and the popup, and never repeats what a refused body held.

const context = testCallContext(testMarketContext('ZZ', 'default'), 'anonymous');
const json = { is: () => 'application/json' } as unknown as Request;
const started = ok({
  url: 'https://shop.example/popup-preview?token=t',
  expiresAt: Temporal.Instant.from('2026-12-22T00:10:00Z'),
  offer: 'none',
  languages: ['fa'],
  translation: 'some',
});

function admin() {
  const version = { execute: jest.fn().mockResolvedValue(started) };
  const form = { execute: jest.fn().mockResolvedValue(started) };
  const headers = new Map<string, string>();
  const response = {
    setHeader: (name: string, value: string) => headers.set(name, value),
  } as unknown as Response;
  const controller = new AdminPopupPreviewController(version as never, form as never);
  const post = (body: unknown) => controller.create(context, json, response, body as never);
  return { version, form, headers, post };
}
const refusalOf = (work: Promise<unknown>) =>
  work.then(
    () => null,
    (error: unknown) => (error as HttpException).getResponse(),
  );

describe('popup preview routes', () => {
  it('sends the form and a saved version to their own use case, uncached', async () => {
    const { version, form, headers, post } = admin();
    expect(await post({ draft: { format: 'modal' }, page: { kind: 'home' } })).toEqual({
      url: 'https://shop.example/popup-preview?token=t',
      expiresAt: '2026-12-22T00:10:00Z',
      offer: 'none',
      languages: ['fa'],
      translation: 'some',
    });
    expect(form.execute).toHaveBeenCalledTimes(1);
    expect(version.execute).not.toHaveBeenCalled();
    await post({ popupId: 'p', versionId: 'v' });
    expect(version.execute).toHaveBeenCalledWith(context, { popupId: 'p', versionId: 'v' });
    expect(form.execute).toHaveBeenCalledTimes(1);
    // The unsaved form of a saved popup names it beside the draft, for its translations.
    await post({ draft: {}, popupId: 'p', language: 'fa' });
    expect(form.execute).toHaveBeenLastCalledWith(context, {
      draft: {},
      popupId: 'p',
      language: 'fa',
    });
    expect(version.execute).toHaveBeenCalledTimes(1);
    expect(headers.get('Cache-Control')).toBe('no-store');
  });

  it('refuses a body with both sources or an unknown key', async () => {
    const { version, form, post } = admin();
    for (const body of [{ draft: {}, popupId: 'p', versionId: 'v' }, { nope: 1 }, [], null]) {
      expect(await refusalOf(post(body))).toMatchObject({
        statusCode: 400,
        code: 'validation.failed',
      });
    }
    expect(version.execute).not.toHaveBeenCalled();
    expect(form.execute).not.toHaveBeenCalled();
  });

  it("answers the site's read, and a refused body without repeating it", async () => {
    const popup = { id: 'x', headline: 'Hi' };
    const redeem = { execute: jest.fn().mockResolvedValue(ok({ popup, offer: 'hidden' })) };
    const controller = new PublicPopupPreviewController(redeem as never);
    expect(await controller.read(context, json, { token: 't' })).toEqual({
      popup,
      offer: 'hidden',
    });
    await controller.read(context, json, { token: 't', language: 'fa', popupId: 'p' });
    expect(redeem.execute).toHaveBeenLastCalledWith(context, {
      token: 't',
      language: 'fa',
      popupId: 'p',
    });
    const refused = await refusalOf(controller.read(context, json, { mpu1_secret: 1 }));
    expect(refused).toMatchObject({ statusCode: 400, code: 'validation.failed' });
    expect(JSON.stringify(refused)).not.toContain('mpu1_secret');
    redeem.execute.mockResolvedValue({ ok: false, error: { code: 'storefront.preview-invalid' } });
    expect(await refusalOf(controller.read(context, json, { token: 't' }))).toMatchObject({
      statusCode: 404,
      code: 'storefront.preview-invalid',
    });
  });
});
