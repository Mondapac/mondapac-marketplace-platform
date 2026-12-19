import { Controller, Get, Header, HttpException, Logger, Query, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { AdminBrandPick } from '../application/use-cases/admin-brand-pick.use-case';
import { OwnBrandPick } from '../application/use-cases/own-brand-pick.use-case';
import { BrandPickBody } from './brand.dto';
import { pageQuery, refusalWith, type Refusal } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/** The HTTP status of each refusal of the brand pickers. */
export const BRAND_PICK_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.unavailable': 503,
});

const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const DESCRIPTION =
  'Active brands only, best match first: the name equal to `search`, then names that start with ' +
  'it, names with a word that starts with it, then brands found by another spelling ' +
  '(`matchedAlias`). `match` is the brand the text would be linked to when the product is ' +
  'published; null when it names none (the text is still allowed and goes to Unlinked names). ' +
  '`search` is at most 120 characters; `limit` is 1 to 50 (default 20). Read-only, no CSRF token.';

function answer(
  logger: Logger,
  msg: string,
  context: CallContext,
  response: Response,
  result: Result<unknown, Refusal>,
): BrandPickBody {
  const outcome = result.ok
    ? (JSON.parse(JSON.stringify(result.value)) as BrandPickBody)
    : refusalWith(BRAND_PICK_STATUS, result.error, response, context, `${msg}-unmapped-refusal`);
  const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
  logger[failed ? 'warn' : 'log']({
    msg,
    outcome:
      outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (outcome instanceof HttpException) throw outcome;
  return outcome;
}

/**
 * The Brand field of the seller's product form (brands v2 phase 4): a thin adapter over one use
 * case (key `catalog.own-product.edit`).
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@Controller('catalog/seller/brand-picker')
export class OwnBrandPickerController {
  readonly #logger = new Logger('OwnBrandPickerController');

  constructor(private readonly pick: OwnBrandPick) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Find brands for the product form',
    description: `Needs catalog.own-product.edit. ${DESCRIPTION}`,
  })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BrandPickBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BrandPickBody> {
    const result = await this.pick.execute(context, pageQuery(query));
    return answer(this.#logger, 'catalog.own-brand-pick', context, response, result);
  }
}

/**
 * The Brand field of the admin platform product form (brands v2 phase 4): a thin adapter over one
 * use case (key `catalog.platform-product.edit`).
 */
@ApiTags('catalog')
@RoutePopulation('admin')
@Controller('catalog/admin/brand-picker')
export class AdminBrandPickerController {
  readonly #logger = new Logger('AdminBrandPickerController');

  constructor(private readonly pick: AdminBrandPick) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ReadsSession()
  @ApiOperation({
    summary: 'Find brands for the platform product form',
    description: `Needs catalog.platform-product.edit. ${DESCRIPTION}`,
  })
  @ApiQuery({ name: 'search', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ type: BrandPickBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiServiceUnavailableResponse({ type: ApiErrorBody, description: 'access.unavailable' })
  async list(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Query() query: Record<string, unknown>,
  ): Promise<BrandPickBody> {
    const result = await this.pick.execute(context, pageQuery(query));
    return answer(this.#logger, 'catalog.admin-brand-pick', context, response, result);
  }
}
