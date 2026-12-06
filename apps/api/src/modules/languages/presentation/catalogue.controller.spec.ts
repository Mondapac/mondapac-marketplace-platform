import { ok } from '@mondapac/shared-kernel';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { RATE_LIMIT_CLASS } from '../../../platform/rate-limit/rate-limit.decorator';
import type { ReadCatalogueVersion } from '../application/use-cases/read-catalogue-version.use-case';
import type { ReadMarketLanguages } from '../application/use-cases/read-market-languages.use-case';
import type { ReadTranslationCatalogue } from '../application/use-cases/read-translation-catalogue.use-case';
import { catalogueEtag, etagMatches, PublicCatalogueController } from './catalogue.controller';

const context = { market: { marketId: 'AU' }, correlationId: 'c' } as unknown as CallContext;

function fakeResponse() {
  const headers = new Map<string, string>();
  const state = { status: 200 };
  const response = {
    setHeader: (name: string, value: string) => headers.set(name.toLowerCase(), value),
    status: (code: number) => {
      state.status = code;
      return response;
    },
  } as unknown as Response;
  return { response, headers, state };
}

function build(version: number, languages: string[] = ['en', 'fa']) {
  const calls = { body: 0, version: 0 };
  const body = {
    execute: () => {
      calls.body += 1;
      return Promise.resolve(ok({ language: 'fa', version, messages: { a: 'b' } }));
    },
  } as unknown as ReadTranslationCatalogue;
  const head = {
    execute: () => {
      calls.version += 1;
      return Promise.resolve(ok({ language: 'fa', version }));
    },
  } as unknown as ReadCatalogueVersion;
  const list = { execute: () => Promise.resolve(ok(languages)) } as unknown as ReadMarketLanguages;
  return { controller: new PublicCatalogueController(body, head, list), calls };
}

describe('PublicCatalogueController (ADR-0057 decision 10)', () => {
  it('is in its own rate-limit class', () => {
    expect(Reflect.getMetadata(RATE_LIMIT_CLASS.KEY, PublicCatalogueController)).toBe(
      'public-catalogue',
    );
  });

  it('matches an If-None-Match header against the strong tag, in a list or as *', () => {
    const tag = catalogueEtag('fa', 7);
    expect(tag).toBe('"fa.7"');
    expect(etagMatches('"fa.7"', tag)).toBe(true);
    expect(etagMatches('"x", W/"fa.7"', tag)).toBe(true);
    expect(etagMatches('*', tag)).toBe(true);
    expect(etagMatches('"fa.6"', tag)).toBe(false);
    expect(etagMatches(undefined, tag)).toBe(false);
  });

  it('sends the body with its ETag and no-cache, varying by Market', async () => {
    const { controller, calls } = build(7);
    const { response, headers } = fakeResponse();
    const answer = await controller.catalogueOf(context, 'fa', undefined, response);
    expect(answer).toMatchObject({ version: 7 });
    expect(headers.get('etag')).toBe('"fa.7"');
    expect(headers.get('cache-control')).toBe('no-cache');
    expect(headers.get('vary')).toBe('X-Market-Id');
    expect(calls.body).toBe(1);
  });

  it('answers 304 from the version read, without loading the texts, when the tag is current', async () => {
    const { controller, calls } = build(7);
    const { response, state, headers } = fakeResponse();
    const answer = await controller.catalogueOf(context, 'fa', '"fa.7"', response);
    expect(answer).toBeUndefined();
    expect(state.status).toBe(304);
    expect(headers.get('etag')).toBe('"fa.7"');
    expect(calls.body).toBe(0);
  });

  it('sends the new body when the tag is stale', async () => {
    const { controller } = build(8);
    const { response, state } = fakeResponse();
    const answer = await controller.catalogueOf(context, 'fa', '"fa.7"', response);
    expect(answer).toMatchObject({ version: 8 });
    expect(state.status).toBe(200);
  });

  it('answers the version with the same tag and 304 for it', async () => {
    const { controller } = build(3);
    const plain = fakeResponse();
    await controller.versionOf(context, 'fa', undefined, plain.response);
    expect(plain.headers.get('etag')).toBe('"fa.3"');
    const again = fakeResponse();
    expect(await controller.versionOf(context, 'fa', '"fa.3"', again.response)).toBeUndefined();
    expect(again.state.status).toBe(304);
  });

  it('lists the languages the site may show, never cached', async () => {
    const { controller } = build(1, ['en', 'fa', 'ar']);
    const { response, headers } = fakeResponse();
    expect(await controller.languagesOf(context, response)).toEqual({
      languages: ['en', 'fa', 'ar'],
    });
    expect(headers.get('cache-control')).toBe('no-store');
  });
});
