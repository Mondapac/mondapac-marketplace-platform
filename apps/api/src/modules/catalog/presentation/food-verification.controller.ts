import { Body, Controller, Get, HttpCode, Logger, Param, Post, Req, Res } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import { OwnFoodFactsConfirm } from '../application/use-cases/own-food-facts-confirm.use-case';
import { OwnFoodVerification } from '../application/use-cases/own-food-verification.use-case';
import { PlatformFoodFactsConfirm } from '../application/use-cases/platform-food-facts-confirm.use-case';
import { PlatformFoodVerification } from '../application/use-cases/platform-food-verification.use-case';
import { FOOD_VERIFICATION_SOURCES } from '../domain/food-verification';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/**
 * The HTTP status of each refusal: an unknown product (another owner's, not published, without
 * food facts) 404; facts changed since the page was read 409, like a lost race.
 */
export const FOOD_VERIFICATION_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'catalog.product-not-found': 404,
  'catalog.food-facts-changed': 409,
  'conflict.retry': 409,
});

export class FoodVerificationDto {
  @ApiProperty({ description: 'The fingerprint of the facts shown now; a confirmation names it.' })
  factsHash!: string;
  @ApiProperty({ type: String, nullable: true, description: 'ISO 8601; null: none recorded yet.' })
  verifiedAt!: string | null;
  @ApiPropertyOptional({ enum: FOOD_VERIFICATION_SOURCES, nullable: true })
  source!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'One year after verifiedAt.' })
  dueAt!: string | null;
  @ApiProperty({ description: 'The yearly confirmation is due (or none is recorded).' })
  due!: boolean;
}

export class FoodFactsConfirmRequest {
  @ApiProperty({ description: 'The factsHash of the facts the confirming person saw.' })
  factsHash!: string;
}

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';
const PRODUCT = { name: 'productId', description: 'The product (uuid).' };
const READ =
  'When the food facts the product shows now were last verified (a publish of changed facts or a ' +
  'confirmation), when the yearly "Still correct?" confirmation is due, and the facts fingerprint ' +
  'a confirmation names. Codes and dates only.';
const CONFIRM =
  'Confirms that the food facts the product shows now are still correct: the date becomes now ' +
  'and the year starts again. `factsHash` must be the one the read answered: changed facts are ' +
  'catalog.food-facts-changed (409). JSON, closed body.';

async function settle(
  logger: Logger,
  msg: string,
  context: CallContext,
  response: Response,
  pending: Promise<Result<FoodVerificationDto, { readonly code: string }>>,
): Promise<FoodVerificationDto> {
  response.setHeader('Cache-Control', 'no-store');
  const result = await pending;
  logger.log({
    msg,
    outcome: result.ok ? 'ok' : result.error.code,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  if (!result.ok) throw refusalWith(FOOD_VERIFICATION_STATUS, result.error, response, context);
  return result.value;
}

function confirmBody(request: Request, body: unknown, productId: string): Record<string, unknown> {
  const closed = closedBody(request, body, ['factsHash']);
  if (closed instanceof Error) throw closed;
  return { ...closed, productId };
}

/** The seller's own products (diet and allergen DA2 part 4): thin adapters over one use case each. */
@ApiTags('catalog')
@RoutePopulation('seller')
@ReadsSession()
@Controller('catalog/seller/products/:productId/food-verification')
export class OwnFoodVerificationController {
  readonly #logger = new Logger('OwnFoodVerificationController');

  constructor(
    private readonly read: OwnFoodVerification,
    private readonly confirmFacts: OwnFoodFactsConfirm,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The last verified date of an own product's food facts",
    description: `Needs catalog.own-product.view. ${READ}`,
  })
  @ApiParam(PRODUCT)
  @ApiOkResponse({ type: FoodVerificationDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'catalog.product-not-found' })
  view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
  ): Promise<FoodVerificationDto> {
    return settle(
      this.#logger,
      'catalog.own-food-verification',
      context,
      response,
      this.read.execute(context, { productId }),
    );
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: "Confirm an own product's food facts are still correct",
    description: `Needs catalog.own-product.edit; never in an acting-as session. ${CONFIRM}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(PRODUCT)
  @ApiBody({ type: FoodFactsConfirmRequest })
  @ApiOkResponse({ type: FoodVerificationDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'catalog.product-not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'catalog.food-facts-changed or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'request.body-unsupported' })
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<FoodVerificationDto> {
    return settle(
      this.#logger,
      'catalog.own-food-facts-confirm',
      context,
      response,
      this.confirmFacts.execute(context, confirmBody(request, body, productId)),
    );
  }
}

/** PLATFORM products (admin, diet and allergen DA2 part 4). */
@ApiTags('catalog')
@RoutePopulation('admin')
@ReadsSession()
@Controller('catalog/admin/platform-products/:productId/food-verification')
export class PlatformFoodVerificationController {
  readonly #logger = new Logger('PlatformFoodVerificationController');

  constructor(
    private readonly read: PlatformFoodVerification,
    private readonly confirmFacts: PlatformFoodFactsConfirm,
  ) {}

  @Get()
  @ApiOperation({
    summary: "The last verified date of a PLATFORM product's food facts",
    description: `Needs catalog.product.view. ${READ}`,
  })
  @ApiParam(PRODUCT)
  @ApiOkResponse({ type: FoodVerificationDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'catalog.product-not-found' })
  view(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
  ): Promise<FoodVerificationDto> {
    return settle(
      this.#logger,
      'catalog.platform-food-verification',
      context,
      response,
      this.read.execute(context, { productId }),
    );
  }

  @Post('confirm')
  @HttpCode(200)
  @ApiOperation({
    summary: "Confirm a PLATFORM product's food facts are still correct",
    description: `Needs catalog.platform-product.edit; never in an acting-as session. ${CONFIRM}`,
  })
  @ApiHeader(CSRF)
  @ApiParam(PRODUCT)
  @ApiBody({ type: FoodFactsConfirmRequest })
  @ApiOkResponse({ type: FoodVerificationDto })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied or request.csrf' })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'catalog.product-not-found' })
  @ApiConflictResponse({
    type: ApiErrorBody,
    description: 'catalog.food-facts-changed or conflict.retry',
  })
  @ApiUnsupportedMediaTypeResponse({ type: ApiErrorBody, description: 'request.body-unsupported' })
  confirm(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Param('productId') productId: string,
    @Body() body: unknown,
  ): Promise<FoodVerificationDto> {
    return settle(
      this.#logger,
      'catalog.platform-food-facts-confirm',
      context,
      response,
      this.confirmFacts.execute(context, confirmBody(request, body, productId)),
    );
  }
}
