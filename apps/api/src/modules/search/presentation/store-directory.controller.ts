import { Controller, Get, Header, HttpException, Logger, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import { ACCESS_DENIED_STATUS } from '../../../platform/authz';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { RateLimit } from '../../../platform/rate-limit/rate-limit.decorator';
import {
  ListMyStoreDirectory,
  type MyStoreDirectoryRequest,
} from '../application/use-cases/my-store-directory.use-case';
import {
  ListStoreDirectory,
  type StoreDirectoryRequest,
} from '../application/use-cases/store-directory.use-case';
import {
  DIRECTORY_DEFAULT_SORT,
  DIRECTORY_DELIVERY_METHODS,
  DIRECTORY_SORTS,
} from '../domain/store-directory';
import {
  MyStoreDirectoryPageBody,
  StoreDirectoryPageBody,
  myStoreDirectoryBodyOf,
  storeDirectoryBodyOf,
} from './store-directory.dto';

const ALLOWED = [
  'q',
  'type',
  'cert',
  'delivery',
  'min',
  'new',
  'rating',
  'free',
  'offers',
  'open',
  'sort',
  'page',
  'pageSize',
] as const;
const PERSONAL = [...ALLOWED, 'following'] as const;
const WHOLE_NUMBER = /^[0-9]{1,6}$/u;

const fail = (status: number, code: string, details?: object): HttpException =>
  new HttpException({ statusCode: status, code, ...(details ? { details } : {}) }, status);

/** The query string as a request: known keys only, one string each, numbers as whole numbers. */
function requestOf(
  query: Record<string, unknown>,
  allowed: readonly string[],
): MyStoreDirectoryRequest {
  const fields = Object.keys(query)
    .filter((key) => !allowed.includes(key))
    .sort()
    .slice(0, 10)
    .map((key) => ({
      path: Array.from(key).slice(0, 64).join('').replace(/\p{C}/gu, '�'),
      code: 'unknown-field',
    }));
  const text = (name: (typeof PERSONAL)[number]): string | undefined => {
    const value = query[name];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.length > 2000) {
      fields.push({ path: name, code: 'type' });
      return undefined;
    }
    return value;
  };
  const whole = (name: 'page' | 'pageSize'): number | undefined => {
    const value = text(name);
    if (value === undefined) return undefined;
    if (!WHOLE_NUMBER.test(value)) {
      fields.push({ path: name, code: 'range' });
      return undefined;
    }
    return Number(value);
  };
  const request: MyStoreDirectoryRequest = {
    q: text('q'),
    type: text('type'),
    cert: text('cert'),
    delivery: text('delivery'),
    min: text('min'),
    new: text('new'),
    rating: text('rating'),
    free: text('free'),
    offers: text('offers'),
    open: text('open'),
    sort: text('sort'),
    page: whole('page'),
    pageSize: whole('pageSize'),
    ...(allowed.includes('following') ? { following: text('following') } : {}),
  };
  if (fields.length > 0) throw fail(400, 'validation.failed', { fields });
  return request;
}

/** The public route's request: no personal field (`following` is an unknown field there). */
export const storeDirectoryRequestOf = (query: Record<string, unknown>): StoreDirectoryRequest =>
  requestOf(query, ALLOWED);

/** A refusal as its HTTP answer; an unexpected one is logged by code only. */
function refusalOf(
  error: { readonly code: string; readonly fields?: readonly object[] },
  context: CallContext,
  logger: Logger,
  msg: string,
): HttpException {
  if (error.code === 'validation.failed') return fail(400, error.code, { fields: error.fields });
  const denied = ACCESS_DENIED_STATUS[error.code as keyof typeof ACCESS_DENIED_STATUS];
  if (denied !== undefined) return fail(denied, error.code);
  logger.warn({
    msg,
    code: error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return fail(503, 'search.unavailable');
}

/**
 * The buyer site's store directory (storefront sellers page filters, phases 1 and 3). No session is
 * read: the actor is the Market's anonymous actor and the Market is the request's. In the
 * `public-search` rate-limit class, like the store search. Not cacheable: whether a store may sell
 * is re-read within about 90 seconds (sellers' 30 s set under search's 60 s composition; 5 s when
 * a source other than sellers failed).
 */
@ApiTags('search')
@RoutePopulation('customer')
@RateLimit('public-search')
@Controller('search/stores')
export class StoreDirectoryController {
  readonly #logger = new Logger('StoreDirectoryController');

  constructor(private readonly directory: ListStoreDirectory) {}

  @Get('directory')
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'The public stores with filters and counts (public)',
    description:
      'No session needed. Every store that may sell now, filtered by business activity (`type`, any), ' +
      'certification type held now (`cert`, all), delivery method (`delivery`, any), minimum-order ' +
      'bucket (`min`, any), new stores (`new=1`, first approved in the last 60 days), buyer ' +
      'rating (`rating=4`, only while ratings are on), free delivery over an amount (`free=1`) and ' +
      'something on offer now (`offers=1`) and stores open now (`open=1`; without effect while ' +
      '`facets.openNow` is null). Comma lists, at most 20 values. Every option ' +
      "of every group is counted under the other groups' filters. `q` (2 to 100 characters) keeps " +
      'the stores whose name matches and narrows every count. `sort` `recommended` (default: ' +
      'the buyer rating and popularity in coarse steps, and a small lift for new stores), ' +
      '`popular` (orders of the last 30 days in coarse steps, never a number), `top-rated` ' +
      '(ratings on), `lowest-minimum`, `newest` or `name`; ties by name. `page` 1 to ' +
      '100, `pageSize` 1 to 48 (default 12).',
  })
  @ApiQuery({ name: 'q', required: false, description: 'Text of the store name.' })
  @ApiQuery({ name: 'type', required: false, description: 'Business activity codes.' })
  @ApiQuery({ name: 'cert', required: false, description: 'Certification type codes.' })
  @ApiQuery({
    name: 'delivery',
    required: false,
    description: `Any of ${DIRECTORY_DELIVERY_METHODS.join(', ')}.`,
  })
  @ApiQuery({
    name: 'min',
    required: false,
    description: '`none` or `le-<amount in minor units>`.',
  })
  @ApiQuery({ name: 'new', required: false, enum: ['1'] })
  @ApiQuery({ name: 'rating', required: false, enum: ['4'] })
  @ApiQuery({ name: 'free', required: false, enum: ['1'] })
  @ApiQuery({ name: 'offers', required: false, enum: ['1'] })
  @ApiQuery({ name: 'open', required: false, enum: ['1'] })
  @ApiQuery({
    name: 'sort',
    required: false,
    enum: DIRECTORY_SORTS,
    description: `Default ${DIRECTORY_DEFAULT_SORT}.`,
  })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'pageSize', required: false })
  @ApiOkResponse({ type: StoreDirectoryPageBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async stores(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<StoreDirectoryPageBody> {
    const result = await this.directory.execute(context, storeDirectoryRequestOf(query));
    if (result.ok) return storeDirectoryBodyOf(result.value);
    throw refusalOf(result.error, context, this.#logger, 'search.store-directory-refused');
  }
}

/**
 * The signed-in customer's store directory (storefront sellers page filters, phase 4): the public
 * directory plus how many of the stores they follow, and the "Stores I follow" filter. The
 * customer comes from the session, never from the request; without one it is 401. Personal, so
 * `private, no-store`, and on a route of its own: the public answer never carries it.
 */
@ApiTags('search')
@RoutePopulation('customer')
@ReadsSession()
@RateLimit('public-search')
@Controller('search/stores/directory/me')
export class MyStoreDirectoryController {
  readonly #logger = new Logger('MyStoreDirectoryController');

  constructor(private readonly directory: ListMyStoreDirectory) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @ApiOperation({
    summary: "The public stores with the customer's follows",
    description:
      'Needs a customer session. The query and answer of `GET search/stores/directory`, plus ' +
      '`following=1` (only the stores the customer follows) and `facets.following` (their count ' +
      "under the other filters; null when it can't be told now).",
  })
  @ApiQuery({ name: 'following', required: false, enum: ['1'] })
  @ApiOkResponse({ type: MyStoreDirectoryPageBody })
  @ApiBadRequestResponse({ description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ description: 'access.unauthenticated or session.invalid' })
  @ApiForbiddenResponse({ description: 'access.denied' })
  @ApiTooManyRequestsResponse({ description: 'request.throttled' })
  @ApiServiceUnavailableResponse({ description: 'search.unavailable' })
  async stores(
    @Call() context: CallContext,
    @Query() query: Record<string, unknown>,
  ): Promise<MyStoreDirectoryPageBody> {
    const result = await this.directory.execute(context, requestOf(query, PERSONAL));
    if (result.ok) return myStoreDirectoryBodyOf(result.value);
    throw refusalOf(result.error, context, this.#logger, 'search.my-store-directory-refused');
  }
}
