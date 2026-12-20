import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  Logger,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { CallContext } from '@mondapac/shared-kernel';
import type { Request, Response } from 'express';
import { Call } from '../../../platform/call-context/call-context.decorator';
import { CSRF_HEADER } from '../../../platform/call-context/csrf';
import {
  ReadsSession,
  RoutePopulation,
} from '../../../platform/call-context/route-population.decorator';
import {
  OwnFoodBarcodeLookup,
  type FoodBarcodeResult,
} from '../application/use-cases/own-food-barcode-lookup.use-case';
import {
  OwnFoodBarcodeStatus,
  type FoodBarcodeStatus,
} from '../application/use-cases/own-food-barcode-status.use-case';
import { FoodLabelReadBody } from './food-label-read.controller';
import { closedBody, refusalWith } from './http-answers';
import { ApiErrorBody } from './platform-product.dto';

/** The HTTP status of each refusal of the barcode lookup's routes. */
export const FOOD_BARCODE_STATUS: Readonly<Record<string, number>> = Object.freeze({
  'validation.failed': 400,
  'access.denied': 403,
  'access.acting-as-refused': 403,
  'food-barcode.not-found': 404,
  'food-barcode.off': 409,
  'food-barcode.limit-reached': 429,
  'request.throttled': 429,
  'access.unavailable': 503,
  'food-barcode.failed': 503,
});

const CSRF = { name: CSRF_HEADER, required: true, description: 'The CSRF token of the session' };
const UNAUTHORIZED = 'session.invalid (the cookie is cleared) or access.unauthenticated';

export class FoodBarcodeRequest {
  @ApiProperty({
    description:
      'The GTIN printed under the barcode: 8, 12, 13 or 14 digits with a valid check digit.',
    example: '9300633603205',
  })
  gtin!: string;
}

export class FoodBarcodeSourceBody {
  @ApiProperty({ enum: ['Open Food Facts'] }) name!: string;
  @ApiProperty({ enum: ['ODbL-1.0'] }) licence!: string;
  @ApiProperty({ description: "The record's public page; show it as the source of the draft." })
  url!: string;
}

export class FoodBarcodeBody extends FoodLabelReadBody {
  @ApiProperty({
    description:
      "Allergen tags of the record that name no single allergen of the Market's list (such as " +
      '"nuts"): the seller must choose those by hand.',
  })
  unmatchedAllergens!: number;
  @ApiProperty({ type: FoodBarcodeSourceBody }) source!: FoodBarcodeSourceBody;
}

export class FoodBarcodeStatusBody {
  @ApiProperty({ description: 'False: hide "Look up barcode"; the seller enters by hand.' })
  available!: boolean;
  @ApiProperty({ description: "The Market's IANA zone; the daily lookups reset at its midnight." })
  resetZone!: string;
}

/**
 * The barcode lookup of the seller's Food facts card (diet and allergen plan 8b, DA2 part 5). Seller
 * session of the request's Market; `catalog.own-product.edit`; refused in an acting-as session. Off
 * until the data licence of the database is cleared.
 */
@ApiTags('catalog')
@RoutePopulation('seller')
@ReadsSession()
@Controller('catalog/seller/food-facts/barcode')
export class FoodBarcodeController {
  readonly #logger = new Logger('FoodBarcodeController');

  constructor(
    private readonly status: OwnFoodBarcodeStatus,
    private readonly lookup: OwnFoodBarcodeLookup,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Whether "Look up barcode" is offered to this seller now',
    description:
      "Needs catalog.own-product.edit. True only when the Market's barcode lookup setting is on " +
      '(it cannot be switched on before the data licence is cleared) and this stack can ask the ' +
      'database; false in an acting-as session.',
  })
  @ApiOkResponse({ type: FoodBarcodeStatusBody })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({ type: ApiErrorBody, description: 'access.denied' })
  async get(
    @Call() context: CallContext,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FoodBarcodeStatus> {
    const result = await this.status.execute(context, {});
    if (result.ok) return result.value;
    throw refusalWith(FOOD_BARCODE_STATUS, result.error, response, context);
  }

  @Post()
  @HttpCode(200)
  @ApiOperation({
    summary: 'Look up a GTIN in the open product database into a draft of the Food facts card',
    description:
      'Needs catalog.own-product.edit; refused in an acting-as session. Only the GTIN is sent to ' +
      'Open Food Facts (data under the Open Database Licence). The answer is a draft to check: ' +
      'put each value into the form marked as from the barcode database and show the source, ' +
      'never saved until the seller saves the form (the usual checks apply). No diet and no ' +
      '"statement complete" is ever read. Nothing is stored or logged. food-barcode.off (409): ' +
      'enter by hand. food-barcode.not-found (404): the database has no food record of the GTIN. ' +
      'food-barcode.limit-reached (429, details.resetZone): lookups are used up until midnight ' +
      'in that zone. food-barcode.failed (503): try again or enter by hand.',
  })
  @ApiHeader(CSRF)
  @ApiBody({ type: FoodBarcodeRequest })
  @ApiOkResponse({ type: FoodBarcodeBody })
  @ApiBadRequestResponse({ type: ApiErrorBody, description: 'validation.failed (details.fields)' })
  @ApiUnauthorizedResponse({ type: ApiErrorBody, description: UNAUTHORIZED })
  @ApiForbiddenResponse({
    type: ApiErrorBody,
    description: 'request.csrf, access.denied or access.acting-as-refused',
  })
  @ApiNotFoundResponse({ type: ApiErrorBody, description: 'food-barcode.not-found' })
  @ApiConflictResponse({ type: ApiErrorBody, description: 'food-barcode.off' })
  @ApiTooManyRequestsResponse({
    type: ApiErrorBody,
    description: 'food-barcode.limit-reached or request.throttled (Retry-After)',
  })
  @ApiServiceUnavailableResponse({
    type: ApiErrorBody,
    description: 'access.unavailable or food-barcode.failed',
  })
  async look(
    @Call() context: CallContext,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
    @Body() body: unknown,
  ): Promise<FoodBarcodeResult> {
    response.setHeader('Cache-Control', 'no-store');
    const input = closedBody(request, body, ['gtin']);
    let outcome: FoodBarcodeResult | HttpException;
    if (input instanceof HttpException) outcome = input;
    else {
      const result = await this.lookup.execute(context, { gtin: input.gtin });
      outcome = result.ok
        ? result.value
        : refusalWith(FOOD_BARCODE_STATUS, result.error, response, context);
    }
    const failed = outcome instanceof HttpException && outcome.getStatus() >= 500;
    this.#logger[failed ? 'warn' : 'log']({
      msg: 'catalog.own-food-barcode-lookup-route',
      outcome:
        outcome instanceof HttpException ? (outcome.getResponse() as { code: string }).code : 'ok',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    if (outcome instanceof HttpException) throw outcome;
    return outcome;
  }
}
