import { Body, Controller, Get, Header, HttpCode, Logger, Post, Query, Req } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request } from 'express';
import { ACCESS_DENIED_STATUS, type AccessDenied } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import type { ShelfFailure } from '../application/use-cases/list-bestsellers.use-case';
import { ListShowcases } from '../application/use-cases/list-showcases.use-case';
import { PreviewShowcase } from '../application/use-cases/preview-showcase.use-case';
import { fail } from './shelf-request';
import { ShowcasePreviewBody, ShowcasesPageBody, showcaseBody } from './showcase.dto';

const PREVIEW_FIELDS = ['content', 'config', 'chosen', 'pinned', 'excluded', 'category', 'product'];

const SHOWCASES_QUERY = ['ids', 'category', 'product', 'language'] as const;

/** The query string: `ids`, `category`, `product` and `language` only, each once, as text; else 400. */
function showcasesQueryOf(query: Record<string, unknown>): {
  ids?: string;
  category?: string;
  product?: string;
  language?: string;
} {
  const fields = Object.keys(query)
    .filter((key) => !(SHOWCASES_QUERY as readonly string[]).includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  for (const name of SHOWCASES_QUERY) {
    const value = query[name];
    if (value !== undefined && typeof value !== 'string') fields.push({ path: name, code: 'type' });
  }
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
  return {
    ...(typeof query['ids'] === 'string' ? { ids: query['ids'] } : {}),
    ...(typeof query['category'] === 'string' ? { category: query['category'] } : {}),
    ...(typeof query['product'] === 'string' ? { product: query['product'] } : {}),
    ...(typeof query['language'] === 'string' ? { language: query['language'] } : {}),
  };
}

/** A use case's answer, or the HTTP error of its refusal (a fault is 503 search.unavailable). */
function answerOf<T>(
  logger: Logger,
  context: CallContext,
  msg: string,
  result: Result<T, ShelfFailure | AccessDenied>,
): T {
  if (result.ok) return result.value;
  const { error } = result;
  if (error.code === 'validation.failed') throw fail(400, error.code, { fields: error.fields });
  const denied = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (denied !== undefined) throw fail(denied, error.code);
  logger.warn({
    msg,
    code: error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  throw fail(503, 'search.unavailable');
}

/**
 * The storefront showcases (design v5, section 8): the buyer read of every showcase of one page
 * in one request. The route reads no session (the
 * Market's anonymous actor) and is in its own rate-limit class (`public-showcases`); its answers
 * are `no-store` for browsers and CDNs: the 30-second cache is in this server's memory only, so a
 * pause acts at once.
 */
@ApiTags('search')
@RoutePopulation('customer')
@Controller('search')
export class ShowcaseController {
  readonly #logger = new Logger('ShowcaseController');

  constructor(private readonly list: ListShowcases) {}

  @Get('showcases')
  @RateLimit('public-showcases')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The showcases of a storefront page (public)',
    description:
      'No session needed. `ids`: the showcase ids of the page, comma-separated, 1 to 8, in the ' +
      "page's order (top first). `category`: the page's category id, for a showcase whose source " +
      'is "this page". `product`: the product page\'s own product id; it is left out of every ' +
      "showcase (an unknown or hidden product changes nothing). `language`: the buyer's language; the admin's own titles come in it only " +
      'where a translation is Reviewed, else in English. Nothing else is accepted (400). Each showcase is built from its live ' +
      'version: a draft, paused, archived, scheduled, ended or unknown showcase, and one with too ' +
      'few products, is absent, all alike. A product shown by an upper showcase is left out of a ' +
      'lower one (ranked and hand-picked showcases and pinned products are exempt). Brand and ' +
      'category showcases answer `tiles` (never a fallback). `now` and `timeZone`: the API clock ' +
      "and the Market's zone, for timers and end dates.",
  })
  @ApiQuery({ name: 'ids', required: true, description: '1 to 8 showcase ids, comma-separated.' })
  @ApiQuery({ name: 'category', required: false, description: "The page's category id." })
  @ApiQuery({
    name: 'product',
    required: false,
    description: "The product page's own product id, left out of every showcase.",
  })
  @ApiQuery({
    name: 'language',
    required: false,
    description: "The buyer's language code (fa, ar…); absent: English.",
  })
  @ApiOkResponse({ type: ShowcasesPageBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async showcases(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<ShowcasesPageBody> {
    const page = answerOf(
      this.#logger,
      context,
      'search.showcases-refused',
      await this.list.execute(context, showcasesQueryOf(query)),
    );
    return {
      now: page.now.toString(),
      timeZone: page.timeZone,
      showcases: page.showcases.map(showcaseBody),
    };
  }
}

/**
 * The admin Preview of an unsaved showcase draft (design v5, section 3): what buyers would see.
 * An admin route: the session, the Origin and Sec-Fetch-Site checks and the CSRF token apply.
 */
@ApiTags('search')
@RoutePopulation('admin')
@ReadsSession()
@Controller('search/admin')
export class AdminShowcasePreviewController {
  readonly #logger = new Logger('AdminShowcasePreviewController');

  constructor(private readonly preview: PreviewShowcase) {}

  @Post('showcase-preview')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Preview an unsaved showcase draft (admin)',
    description:
      'Needs storefront.showcase.edit. Body: `content`, `config`, `chosen`, `pinned`, `excluded` ' +
      "(the draft, checked like a save), optional `category` (a page's category, for the " +
      '"this page" source). Answers what buyers would see now: the same sources, checks, prices, ' +
      'fallback and ranks as the buyer read, never cached. `from: none` means buyers would see ' +
      'nothing. Brand and category content answer tiles and have no fallback. Optional `product`: ' +
      'the product to imagine open on a product page, for the sources related to it.',
  })
  @ApiHeader({ name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' })
  @ApiBody({ schema: { type: 'object' } })
  @ApiOkResponse({ type: ShowcasePreviewBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ description: 'access.denied or request.csrf' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async previewShowcase(
    @Call() context: CallContext,
    @Req() request: Request,
    @Body() body: unknown,
  ): Promise<ShowcasePreviewBody> {
    if (request.is('application/json') !== 'application/json') {
      throw fail(415, 'request.body-unsupported');
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      throw fail(400, 'validation.failed', { fields: [{ path: '', code: 'type' }] });
    }
    const unknown = Object.keys(body)
      .filter((key) => !PREVIEW_FIELDS.includes(key))
      .sort()
      .slice(0, 10)
      .map((key) => ({
        path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
        code: 'unknown-field',
      }));
    if (unknown.length > 0) throw fail(400, 'validation.failed', { fields: unknown });
    const preview = answerOf(
      this.#logger,
      context,
      'search.showcase-preview-refused',
      await this.preview.execute(context, body),
    );
    return {
      from: preview.from,
      showcase: preview.showcase === null ? null : showcaseBody(preview.showcase),
    };
  }
}
